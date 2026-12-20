'use client';

import { useEffect, useCallback } from 'react';
import { useSession } from 'next-auth/react';
import { useRouter } from 'next/navigation';
import { useTheme } from '@/providers/ThemeProvider';
import { useToast } from '@/hooks/useToast';
import {
    attachLocalNotificationTapListener,
    attachNotificationTapListener,
    dispatchOpenSession,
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

    const handleDeepLink = useCallback(
        (
            rawUrl: string,
            explicitSessionId?: string,
            type?: string,
            explicitHighlightUserId?: string,
            explicitNotice?: string
        ) => {
            try {
                const parsed = new URL(rawUrl, window.location.origin);
                const sessionId = explicitSessionId || parsed.searchParams.get('session') || undefined;
                const tabParam = parsed.searchParams.get('tab');
                const tab: 'details' | 'chat' =
                    tabParam === 'chat' || type === 'session_chat' ? 'chat' : 'details';
                const subTabParam = parsed.searchParams.get('subTab');
                const subTab: 'players' | 'recordings' | 'photos' | undefined =
                    subTabParam === 'recordings' || subTabParam === 'photos' || subTabParam === 'players'
                        ? subTabParam
                        : type === 'recording'
                          ? 'recordings'
                          : type === 'photo'
                            ? 'photos'
                            : undefined;
                const highlightUserId =
                    explicitHighlightUserId || parsed.searchParams.get('rsvpUser') || undefined;
                const notice = explicitNotice || parsed.searchParams.get('notice') || undefined;

                if (sessionId) {
                    dispatchOpenSession(sessionId, tab, { subTab, highlightUserId, notice });
                    const query = new URLSearchParams({ session: sessionId, tab });
                    if (subTab) query.set('subTab', subTab);
                    if (highlightUserId) query.set('rsvpUser', highlightUserId);
                    if (notice) query.set('notice', notice);
                    router.push(`/dashboard?${query.toString()}`);
                    return;
                }

                const dest = `${parsed.pathname}${parsed.search}`;
                router.push(dest || '/dashboard');
            } catch {
                router.push(rawUrl || '/dashboard');
            }
        },
        [router]
    );

    // Attach notification tap & deep-link listeners IMMEDIATELY on mount (before session resolves)
    // so cold-start taps from a killed app state are never dropped.
    useEffect(() => {
        if (!isNativeApp()) return;

        let cleanupTap: (() => void) | undefined;
        let cleanupLocalTap: (() => void) | undefined;
        let removeUrlListener: (() => void) | undefined;
        let cancelled = false;

        void (async () => {
            cleanupTap = await attachNotificationTapListener(
                ({ url, sessionId, type, highlightUserId, notice }) => {
                    handleDeepLink(url, sessionId, type, highlightUserId, notice);
                }
            );

            cleanupLocalTap = await attachLocalNotificationTapListener(({ url, sessionId }) => {
                handleDeepLink(url, sessionId, 'reminder');
            });

            try {
                const { App } = await import('@capacitor/app');
                const urlListener = await App.addListener('appUrlOpen', ({ url }) => {
                    handleDeepLink(url);
                });
                if (cancelled) {
                    void urlListener.remove();
                } else {
                    removeUrlListener = () => {
                        void urlListener.remove();
                    };
                }
            } catch {
                // Ignore
            }
        })();

        return () => {
            cancelled = true;
            cleanupTap?.();
            cleanupLocalTap?.();
            removeUrlListener?.();
        };
    }, [handleDeepLink]);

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

    // Register native push token and foreground resume badge refresh when authenticated
    useEffect(() => {
        if (!userId || !isNativeApp()) return;

        let cleanupPush: (() => void) | undefined;
        let removeStateListener: (() => void) | undefined;
        let cancelled = false;

        void (async () => {
            cleanupPush = await registerNativePush({
                onForegroundNotification: ({ title, subtitle, body }) => {
                    const header = [title, subtitle].filter(Boolean).join(' • ');
                    const text = header && body ? `${header}: ${body}` : header || body || 'New notification';
                    toast.info(text);
                },
            });

            try {
                const { App } = await import('@capacitor/app');
                const stateListener = await App.addListener('appStateChange', ({ isActive }) => {
                    if (isActive) {
                        void refreshBadge();
                    }
                });

                if (cancelled) {
                    void stateListener.remove();
                } else {
                    removeStateListener = () => {
                        void stateListener.remove();
                    };
                }
            } catch {
                // Ignore
            }
        })();

        return () => {
            cancelled = true;
            cleanupPush?.();
            removeStateListener?.();
        };
    }, [userId, refreshBadge, toast]);

    return null;
}
