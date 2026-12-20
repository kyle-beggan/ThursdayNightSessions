'use client';

import { Capacitor } from '@capacitor/core';

const PUSH_TOKEN_STORAGE_KEY = 'tns_native_push_token';
export const UNREAD_CHANGED_EVENT = 'tns:unread-changed';
export const OPEN_SESSION_EVENT = 'tns:open-session';
export const PENDING_SESSION_STORAGE_KEY = 'tns_pending_open_session';

export interface PendingSessionOpen {
    sessionId: string;
    tab: 'details' | 'chat';
    subTab?: 'players' | 'recordings' | 'photos';
    highlightUserId?: string;
    notice?: string;
}

export function dispatchOpenSession(
    sessionId: string,
    tab: 'details' | 'chat' = 'chat',
    meta?: {
        subTab?: 'players' | 'recordings' | 'photos';
        highlightUserId?: string;
        notice?: string;
    }
) {
    if (typeof window === 'undefined') return;
    const payload: PendingSessionOpen = {
        sessionId,
        tab,
        ...(meta?.subTab ? { subTab: meta.subTab } : {}),
        ...(meta?.highlightUserId ? { highlightUserId: meta.highlightUserId } : {}),
        ...(meta?.notice ? { notice: meta.notice } : {}),
    };
    try {
        sessionStorage.setItem(PENDING_SESSION_STORAGE_KEY, JSON.stringify(payload));
    } catch {
        // Ignore storage errors
    }
    window.dispatchEvent(new CustomEvent(OPEN_SESSION_EVENT, { detail: payload }));
}

export function consumePendingSession(): PendingSessionOpen | null {
    if (typeof window === 'undefined') return null;
    try {
        const raw = sessionStorage.getItem(PENDING_SESSION_STORAGE_KEY);
        if (!raw) return null;
        sessionStorage.removeItem(PENDING_SESSION_STORAGE_KEY);
        const parsed = JSON.parse(raw) as Partial<PendingSessionOpen>;
        if (parsed?.sessionId) {
            return {
                sessionId: parsed.sessionId,
                tab: parsed.tab === 'chat' ? 'chat' : 'details',
                ...(parsed.subTab ? { subTab: parsed.subTab } : {}),
                ...(parsed.highlightUserId ? { highlightUserId: parsed.highlightUserId } : {}),
                ...(parsed.notice ? { notice: parsed.notice } : {}),
            };
        }
    } catch {
        // Ignore
    }
    return null;
}

export function isNativeApp(): boolean {
    return typeof window !== 'undefined' && Capacitor.isNativePlatform();
}

export function getNativePlatform(): 'ios' | 'android' | 'web' {
    if (typeof window === 'undefined') return 'web';
    const platform = Capacitor.getPlatform();
    if (platform === 'ios' || platform === 'android') return platform;
    return 'web';
}

export function notifyUnreadChanged(totalCount?: number) {
    if (typeof window === 'undefined') return;
    window.dispatchEvent(new CustomEvent(UNREAD_CHANGED_EVENT, { detail: { totalCount } }));
}

export async function syncAppBadge(count: number): Promise<void> {
    if (typeof window === 'undefined') return;
    const safeCount = Math.max(0, Math.floor(count));

    if (isNativeApp()) {
        try {
            const { Badge } = await import('@capawesome/capacitor-badge');
            if (safeCount === 0) {
                await Badge.clear();
            } else {
                await Badge.set({ count: safeCount });
            }
        } catch (err) {
            console.warn('[Native] Failed to sync app icon badge:', err);
        }
        return;
    }

    // Progressive enhancement for installed web PWAs
    try {
        const nav = navigator as Navigator & {
            setAppBadge?: (n?: number) => Promise<void>;
            clearAppBadge?: () => Promise<void>;
        };
        if (safeCount === 0) {
            await nav.clearAppBadge?.();
        } else {
            await nav.setAppBadge?.(safeCount);
        }
    } catch {
        // Unsupported browser
    }
}

export async function syncNativeStatusBar(theme: 'light' | 'dark'): Promise<void> {
    if (!isNativeApp()) return;
    try {
        const { StatusBar, Style } = await import('@capacitor/status-bar');
        await StatusBar.setStyle({
            style: theme === 'dark' ? Style.Dark : Style.Light,
        });
        if (getNativePlatform() === 'android') {
            await StatusBar.setBackgroundColor({
                color: theme === 'dark' ? '#0a0a0a' : '#ffffff',
            });
        }
    } catch {
        // Ignore on unsupported platforms
    }
}

export async function hideNativeSplashScreen(): Promise<void> {
    if (!isNativeApp()) return;
    try {
        const { SplashScreen } = await import('@capacitor/splash-screen');
        await SplashScreen.hide();
    } catch {
        // Ignore
    }
}

export async function triggerHaptic(type: 'light' | 'medium' | 'success' = 'light'): Promise<void> {
    if (!isNativeApp()) return;
    try {
        const { Haptics, ImpactStyle, NotificationType } = await import('@capacitor/haptics');
        if (type === 'success') {
            await Haptics.notification({ type: NotificationType.Success });
        } else {
            await Haptics.impact({
                style: type === 'medium' ? ImpactStyle.Medium : ImpactStyle.Light,
            });
        }
    } catch {
        // Ignore
    }
}

export async function attachNotificationTapListener(
    onNotificationTap: (payload: {
        url: string;
        sessionId?: string;
        type?: string;
        highlightUserId?: string;
        notice?: string;
    }) => void
): Promise<() => void> {
    if (!isNativeApp()) return () => {};
    try {
        const { PushNotifications } = await import('@capacitor/push-notifications');
        const tapListener = await PushNotifications.addListener(
            'pushNotificationActionPerformed',
            (action) => {
                const data = (action.notification.data || {}) as Record<string, string | undefined>;
                const sessionId = data.sessionId || undefined;
                const type = data.type || undefined;
                const highlightUserId = data.highlightUserId || undefined;
                const fallbackNotice =
                    type === 'rsvp'
                        ? [data.subtitle, action.notification.body].filter(Boolean).join(' — ') || undefined
                        : undefined;
                const notice = data.notice || fallbackNotice;
                const targetUrl =
                    data.url ||
                    (sessionId
                        ? `/dashboard?session=${sessionId}&tab=${type === 'session_chat' ? 'chat' : 'details'}`
                        : type === 'chat'
                          ? '/chat'
                          : '/dashboard');
                onNotificationTap({ url: targetUrl, sessionId, type, highlightUserId, notice });
            }
        );
        return () => {
            void tapListener.remove();
        };
    } catch {
        return () => {};
    }
}

export async function registerNativePush(handlers: {
    onForegroundNotification?: (data: {
        title?: string;
        subtitle?: string;
        body?: string;
        url?: string;
        badge?: number;
    }) => void;
}): Promise<() => void> {
    if (!isNativeApp()) return () => {};

    try {
        const { PushNotifications } = await import('@capacitor/push-notifications');

        if (getNativePlatform() === 'android') {
            await PushNotifications.createChannel({
                id: 'tns_messages',
                name: 'Messages & Session Alerts',
                description: 'Chat messages, session reminders, and studio announcements',
                importance: 5,
                visibility: 1,
                sound: 'default',
                vibration: true,
            });
        }

        const permStatus = await PushNotifications.checkPermissions();
        let receive = permStatus.receive;
        if (receive === 'prompt' || receive === 'prompt-with-rationale') {
            const req = await PushNotifications.requestPermissions();
            receive = req.receive;
        }

        if (receive !== 'granted') {
            return () => {};
        }

        const regListener = await PushNotifications.addListener('registration', async (token) => {
            try {
                localStorage.setItem(PUSH_TOKEN_STORAGE_KEY, token.value);
                await fetch('/api/devices', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        token: token.value,
                        platform: getNativePlatform(),
                    }),
                });
            } catch (err) {
                console.error('[Native] Failed to register push token with backend:', err);
            }
        });

        const errListener = await PushNotifications.addListener('registrationError', (err) => {
            console.error('[Native] Push registration error:', err);
        });

        const recvListener = await PushNotifications.addListener(
            'pushNotificationReceived',
            (notification) => {
                const data = (notification.data || {}) as Record<string, string | undefined>;
                const badgeNum = data.badge ? Number(data.badge) : undefined;
                if (badgeNum !== undefined && !Number.isNaN(badgeNum)) {
                    void syncAppBadge(badgeNum);
                }
                notifyUnreadChanged(badgeNum);
                void triggerHaptic('light');
                handlers.onForegroundNotification?.({
                    title: data.title || notification.title,
                    subtitle: data.subtitle,
                    body: notification.body,
                    url: data.url,
                    badge: badgeNum,
                });
            }
        );

        await PushNotifications.register();

        return () => {
            void regListener.remove();
            void errListener.remove();
            void recvListener.remove();
        };
    } catch (err) {
        console.warn('[Native] Push notifications unavailable:', err);
        return () => {};
    }
}

export async function unregisterNativePush(): Promise<void> {
    if (typeof window === 'undefined') return;
    const savedToken = localStorage.getItem(PUSH_TOKEN_STORAGE_KEY);
    if (savedToken) {
        try {
            await fetch('/api/devices', {
                method: 'DELETE',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ token: savedToken }),
            });
        } catch {
            // Best effort during logout/delete
        }
        localStorage.removeItem(PUSH_TOKEN_STORAGE_KEY);
    }
    await syncAppBadge(0);
}

export async function nativeSocialLogin(
    provider: 'google' | 'apple'
): Promise<{ idToken: string; name?: string }> {
    const { SocialLogin } = await import('@capgo/capacitor-social-login');

    let googleWebClientId = process.env.NEXT_PUBLIC_GOOGLE_WEB_CLIENT_ID || '';
    let googleIosClientId =
        process.env.NEXT_PUBLIC_GOOGLE_IOS_CLIENT_ID ||
        '1081484036232-7icfb3auuat1vu4mre7va883h74bgap9.apps.googleusercontent.com';
    let appleClientId = process.env.NEXT_PUBLIC_APPLE_CLIENT_ID || 'com.sleepyhollows.tns';

    try {
        const cfgRes = await fetch('/api/auth/mobile-config', { cache: 'no-store' });
        if (cfgRes.ok) {
            const cfg = (await cfgRes.json()) as {
                googleWebClientId?: string;
                googleIosClientId?: string;
                appleClientId?: string;
            };
            if (cfg.googleWebClientId) googleWebClientId = cfg.googleWebClientId;
            if (cfg.googleIosClientId) googleIosClientId = cfg.googleIosClientId;
            if (cfg.appleClientId) appleClientId = cfg.appleClientId;
        }
    } catch {
        // Fall back to default/build-time values if offline
    }

    const platform = getNativePlatform();

    if (provider === 'google') {
        if (platform === 'ios' && !googleIosClientId) {
            throw new Error('Google Sign-In is not configured for iOS yet.');
        }
        if (platform === 'android' && !googleWebClientId) {
            throw new Error('Google Sign-In is not configured for Android yet.');
        }
    }

    await SocialLogin.initialize({
        google: {
            webClientId: googleWebClientId || undefined,
            iOSClientId: googleIosClientId,
            iOSServerClientId: googleWebClientId || undefined,
        },
        ...(platform === 'ios'
            ? {
                  apple: {
                      clientId: appleClientId,
                  },
              }
            : {}),
    });

    if (provider === 'google') {
        const res = await SocialLogin.login({
            provider: 'google',
            options: platform === 'ios' ? { scopes: ['email', 'profile'] } : {},
        });
        const result = res.result as { idToken?: string | null; profile?: { name?: string | null } };
        if (!result?.idToken) {
            throw new Error('Google Sign-In did not return an ID token');
        }
        return { idToken: result.idToken, name: result.profile?.name || undefined };
    }

    const res = await SocialLogin.login({
        provider: 'apple',
        options: {
            scopes: ['email', 'name'],
        },
    });
    const result = res.result as {
        idToken?: string | null;
        profile?: { givenName?: string | null; familyName?: string | null };
    };
    if (!result?.idToken) {
        throw new Error('Apple Sign-In did not return an identity token');
    }
    const fullName = [result.profile?.givenName, result.profile?.familyName]
        .filter(Boolean)
        .join(' ')
        .trim();
    return { idToken: result.idToken, name: fullName || undefined };
}

function getSessionReminderNotificationId(sessionId: string): number {
    let hash = 0;
    for (let i = 0; i < sessionId.length; i++) {
        hash = (hash * 31 + sessionId.charCodeAt(i)) | 0;
    }
    return Math.abs(hash % 2147483000) + 1;
}

export async function attachLocalNotificationTapListener(
    onNotificationTap: (payload: { url: string; sessionId?: string }) => void
): Promise<() => void> {
    if (!isNativeApp()) return () => {};
    try {
        const { LocalNotifications } = await import('@capacitor/local-notifications');
        const listener = await LocalNotifications.addListener(
            'localNotificationActionPerformed',
            (action) => {
                const extra = (action.notification.extra || {}) as Record<string, string | undefined>;
                const sessionId = extra.sessionId || undefined;
                const targetUrl =
                    extra.url ||
                    (sessionId ? `/dashboard?session=${sessionId}&tab=details` : '/dashboard');
                onNotificationTap({ url: targetUrl, sessionId });
            }
        );
        return () => {
            void listener.remove();
        };
    } catch {
        return () => {};
    }
}

export async function scheduleLocalSessionReminder(session: {
    id: string;
    date: string;
    start_time: string;
    hoursBefore?: number;
}): Promise<boolean> {
    if (!isNativeApp()) return false;
    try {
        const { LocalNotifications } = await import('@capacitor/local-notifications');
        const check = await LocalNotifications.checkPermissions();
        let display = check.display;
        if (display === 'prompt' || display === 'prompt-with-rationale') {
            const perm = await LocalNotifications.requestPermissions();
            display = perm.display;
        }
        if (display !== 'granted') return false;

        const startDate = new Date(`${session.date}T${session.start_time}`);
        if (Number.isNaN(startDate.getTime())) return false;

        const hoursBefore = session.hoursBefore ?? 2;
        const triggerAt = new Date(startDate.getTime() - hoursBefore * 60 * 60 * 1000);
        if (triggerAt.getTime() <= Date.now()) return false;

        const notificationId = getSessionReminderNotificationId(session.id);

        // Replace any previously scheduled alarm for this session
        await LocalNotifications.cancel({ notifications: [{ id: notificationId }] }).catch(() => {});

        const formattedTime = startDate.toLocaleTimeString('en-US', {
            hour: 'numeric',
            minute: '2-digit',
        });

        await LocalNotifications.schedule({
            notifications: [
                {
                    id: notificationId,
                    title: 'Thursday Night Session Starting Soon 🎸',
                    body: `Your session at Sleepy Hollows starts in ${hoursBefore} hours (${formattedTime})!`,
                    schedule: { at: triggerAt, allowWhileIdle: true },
                    channelId: 'tns_messages',
                    extra: {
                        url: `/dashboard?session=${session.id}&tab=details`,
                        sessionId: session.id,
                    },
                },
            ],
        });
        return true;
    } catch (err) {
        console.warn('[Native] Failed to schedule local reminder:', err);
        return false;
    }
}

export async function cancelLocalSessionReminder(sessionId: string): Promise<void> {
    if (!isNativeApp()) return;
    try {
        const { LocalNotifications } = await import('@capacitor/local-notifications');
        const notificationId = getSessionReminderNotificationId(sessionId);
        await LocalNotifications.cancel({ notifications: [{ id: notificationId }] });
    } catch (err) {
        console.warn('[Native] Failed to cancel local reminder:', err);
    }
}
