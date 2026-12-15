'use client';

import { useEffect, useCallback } from 'react';
import { useSession } from 'next-auth/react';
import { useRouter } from 'next/navigation';
import { useTheme } from '@/providers/ThemeProvider';
import { useToast } from '@/hooks/useToast';
import {
    hideNativeSplashScreen,
    isNativeApp,
    registerNativePush,
    syncAppBadge,
    syncNativeStatusBar,
    UNREAD_CHANGED_EVENT,
} from '@/lib/native';

export default function NativeBridge() {
    const { data: session, status } = useSession();
    const { theme } = useTheme();
    const toast = useToast();
    const router = useRouter();
    const userId = session?.user?.id;

    // Hide splash screen once hydrated
    useEffect(() => {
        void hideNativeSplashScreen();
    }, []);

    // Keep native status bar in sync with light/dark theme
    useEffect(() => {
        void syncNativeStatusBar(theme);
    }, [theme]);

    const refreshBadge = useCallback(async () => {
        if (!userId) {
            await syncAppBadge(0);
            return;
        }
        try {
            const res = await fetch('/api/chat/unread');
            if (res.ok) {
                const data = (await res.json()) as { count?: number; totalCount?: number };
                const total = data.totalCount ?? data.count ?? 0;
                await syncAppBadge(total);
            }
        } catch {
            // Ignore transient offline errors
        }
    }, [userId]);

    // Sync badge on auth changes & unread update events
    useEffect(() => {
        if (status === 'loading') return;
        void refreshBadge();

        const handleUnreadEvent = (e: Event) => {
            const detail = (e as CustomEvent<{ totalCount?: number }>).detail;
            if (typeof detail?.totalCount === 'number') {
                void syncAppBadge(detail.totalCount);
            } else {
                void refreshBadge();
            }
        };

        window.addEventListener(UNREAD_CHANGED_EVENT, handleUnreadEvent);
        return () => window.removeEventListener(UNREAD_CHANGED_EVENT, handleUnreadEvent);
    }, [status, refreshBadge]);

    // Register native push notifications, deep links, and foreground resume badge refresh
    useEffect(() => {
        if (!userId || !isNativeApp()) return;

        let cleanupPush: (() => void) | undefined;
        let removeAppListeners: (() => void) | undefined;
        let cancelled = false;

        void (async () => {
            cleanupPush = await registerNativePush({
                onForegroundNotification: ({ title, body }) => {
                    const text = title && body ? `${title}: ${body}` : title || body || 'New notification';
                    toast.info(text);
                },
                onNotificationTap: (url) => {
                    router.push(url);
                },
            });

            try {
                const { App } = await import('@capacitor/app');
                const stateListener = await App.addListener('appStateChange', ({ isActive }) => {
                    if (isActive) {
                        void refreshBadge();
                    }
                });
                const urlListener = await App.addListener('appUrlOpen', ({ url }) => {
                    try {
                        const parsed = new URL(url);
                        if (parsed.pathname) {
                            router.push(`${parsed.pathname}${parsed.search}`);
                        }
                    } catch {
                        // Ignore malformed deep links
                    }
                });

                if (cancelled) {
                    void stateListener.remove();
                    void urlListener.remove();
                } else {
                    removeAppListeners = () => {
                        void stateListener.remove();
                        void urlListener.remove();
                    };
                }
            } catch {
                // Ignore
            }
        })();

        return () => {
            cancelled = true;
            cleanupPush?.();
            removeAppListeners?.();
        };
    }, [userId, refreshBadge, router, toast]);

    return null;
}
