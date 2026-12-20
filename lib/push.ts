import { cert, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getMessaging } from 'firebase-admin/messaging';
import { supabaseAdmin } from '@/lib/supabase/admin';

let firebaseApp: App | null | undefined;

function getFirebaseApp(): App | null {
    if (firebaseApp !== undefined) return firebaseApp;

    const existing = getApps();
    if (existing.length > 0) {
        firebaseApp = existing[0];
        return firebaseApp;
    }

    try {
        const rawServiceAccount = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
        if (rawServiceAccount) {
            const decoded = rawServiceAccount.trim().startsWith('{')
                ? rawServiceAccount
                : Buffer.from(rawServiceAccount, 'base64').toString('utf8');
            const parsed = JSON.parse(decoded);
            firebaseApp = initializeApp({ credential: cert(parsed) });
            return firebaseApp;
        }

        const projectId = process.env.FIREBASE_PROJECT_ID;
        const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
        const privateKey = process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n');

        if (projectId && clientEmail && privateKey) {
            firebaseApp = initializeApp({
                credential: cert({ projectId, clientEmail, privateKey }),
            });
            return firebaseApp;
        }
    } catch (err) {
        console.error('[Push] Failed to initialize Firebase Admin SDK:', err);
    }

    firebaseApp = null;
    return null;
}

export function isPushConfigured(): boolean {
    return getFirebaseApp() !== null;
}

export interface UnreadSummary {
    globalCount: number;
    sessionCount: number;
    totalCount: number;
}

/**
 * Computes global + session unread chat counts for one or more users in 2 batch queries.
 */
export async function getUsersUnreadSummaries(
    userIds: string[]
): Promise<Record<string, UnreadSummary>> {
    const result: Record<string, UnreadSummary> = {};
    const uniqueIds = [...new Set(userIds.filter(Boolean))];
    if (uniqueIds.length === 0) return result;

    for (const uid of uniqueIds) {
        result[uid] = { globalCount: 0, sessionCount: 0, totalCount: 0 };
    }

    const [{ data: usersData }, { data: receiptsData }] = await Promise.all([
        supabaseAdmin
            .from('users')
            .select('id, last_sign_in_at')
            .in('id', uniqueIds),
        supabaseAdmin
            .from('chat_read_receipts')
            .select('user_id, session_id, last_read_at')
            .in('user_id', uniqueIds),
    ]);

    const signInMsByUser: Record<string, number> = {};
    let earliestMs = Infinity;

    for (const u of (usersData || []) as { id: string; last_sign_in_at: string | null }[]) {
        const ms = u.last_sign_in_at ? new Date(u.last_sign_in_at).getTime() : 0;
        signInMsByUser[u.id] = ms;
        if (ms > 0 && ms < earliestMs) earliestMs = ms;
    }

    const globalReceiptMsByUser: Record<string, number> = {};
    const sessionReceiptMsByUser: Record<string, Record<string, number>> = {};

    for (const r of (receiptsData || []) as {
        user_id: string;
        session_id: string | null;
        last_read_at: string;
    }[]) {
        const ms = new Date(r.last_read_at).getTime();
        if (ms > 0 && ms < earliestMs) earliestMs = ms;
        if (r.session_id === null) {
            globalReceiptMsByUser[r.user_id] = Math.max(globalReceiptMsByUser[r.user_id] || 0, ms);
        } else {
            if (!sessionReceiptMsByUser[r.user_id]) sessionReceiptMsByUser[r.user_id] = {};
            sessionReceiptMsByUser[r.user_id][r.session_id] = Math.max(
                sessionReceiptMsByUser[r.user_id][r.session_id] || 0,
                ms
            );
        }
    }

    if (!Number.isFinite(earliestMs)) {
        return result;
    }

    const { data: messages } = await supabaseAdmin
        .from('chat_messages')
        .select('session_id, user_id, created_at')
        .gt('created_at', new Date(earliestMs).toISOString());

    if (!messages || messages.length === 0) return result;

    for (const msg of messages as { session_id: string | null; user_id: string; created_at: string }[]) {
        const msgMs = new Date(msg.created_at).getTime();
        for (const uid of uniqueIds) {
            // Don't count a user's own sent messages as unread
            if (msg.user_id === uid) continue;
            const signInMs = signInMsByUser[uid] || 0;
            if (msg.session_id === null) {
                const threshold = Math.max(signInMs, globalReceiptMsByUser[uid] || 0);
                if (threshold > 0 && msgMs > threshold) {
                    result[uid].globalCount++;
                    result[uid].totalCount++;
                }
            } else {
                const sessionReceipt = sessionReceiptMsByUser[uid]?.[msg.session_id] || 0;
                const threshold = Math.max(signInMs, sessionReceipt);
                if (threshold > 0 && msgMs > threshold) {
                    result[uid].sessionCount++;
                    result[uid].totalCount++;
                }
            }
        }
    }

    return result;
}

export interface PushPayload {
    title: string;
    subtitle?: string;
    body: string;
    url?: string;
    type?:
        | 'chat'
        | 'session_chat'
        | 'rsvp'
        | 'recording'
        | 'photo'
        | 'setlist'
        | 'comment'
        | 'reaction'
        | 'reminder'
        | 'broadcast'
        | 'cancellation';
    sessionId?: string | null;
    highlightUserId?: string | null;
    notice?: string | null;
}

/**
 * Resolves eligible push recipients for a session (respecting public vs. private visibility)
 * along with its formatted display date.
 */
export async function getSessionEligibleRecipients(
    sessionId: string,
    excludeUserId?: string
): Promise<{
    recipientIds: string[];
    formattedDate: string | null;
    sessionDate: string | null;
}> {
    const [
        { data: sessionMeta },
        { data: approvedUsers },
        { data: visibilityRows },
        { data: commitments },
    ] = await Promise.all([
        supabaseAdmin
            .from('sessions')
            .select('date, is_public')
            .eq('id', sessionId)
            .maybeSingle(),
        supabaseAdmin
            .from('users')
            .select('id, user_type')
            .eq('status', 'approved'),
        supabaseAdmin
            .from('session_visibility')
            .select('user_id')
            .eq('session_id', sessionId),
        supabaseAdmin
            .from('session_commitments')
            .select('user_id')
            .eq('session_id', sessionId),
    ]);

    const sessionDate = (sessionMeta?.date as string | undefined) || null;
    const formattedDate = sessionDate
        ? new Date(`${sessionDate}T00:00:00`).toLocaleDateString('en-US', {
              weekday: 'short',
              month: 'short',
              day: 'numeric',
          })
        : null;

    const allowedSet = new Set<string>();
    if (sessionMeta?.is_public === false) {
        for (const v of visibilityRows || []) allowedSet.add(v.user_id as string);
        for (const c of commitments || []) allowedSet.add(c.user_id as string);
        for (const u of approvedUsers || []) {
            if (u.user_type === 'admin') allowedSet.add(u.id as string);
        }
    } else {
        for (const u of approvedUsers || []) allowedSet.add(u.id as string);
        for (const c of commitments || []) allowedSet.add(c.user_id as string);
    }

    if (excludeUserId) {
        allowedSet.delete(excludeUserId);
    }

    return {
        recipientIds: [...allowedSet],
        formattedDate,
        sessionDate,
    };
}

const INVALID_TOKEN_CODES = new Set([
    'messaging/registration-token-not-registered',
    'messaging/invalid-registration-token',
]);

/**
 * Sends native push notifications (iOS APNs + Android FCM) to all registered devices for userIds,
 * attaching each user's live unread badge count and cleaning up stale tokens automatically.
 */
export async function sendPushToUsers(
    userIds: string[],
    payload: PushPayload
): Promise<{ sentCount: number; failCount: number }> {
    const app = getFirebaseApp();
    const uniqueUserIds = [...new Set(userIds.filter(Boolean))];
    if (!app || uniqueUserIds.length === 0) {
        return { sentCount: 0, failCount: 0 };
    }

    const { data: tokenRows, error } = await supabaseAdmin
        .from('user_device_tokens')
        .select('user_id, token, platform')
        .in('user_id', uniqueUserIds);

    if (error || !tokenRows || tokenRows.length === 0) {
        return { sentCount: 0, failCount: 0 };
    }

    const activeUserIds = [...new Set(tokenRows.map((r) => r.user_id as string))];
    const unreadSummaries = await getUsersUnreadSummaries(activeUserIds);

    const messaging = getMessaging(app);
    const staleTokens: string[] = [];
    let sentCount = 0;
    let failCount = 0;

    const isChatPush = !payload.type || payload.type === 'chat' || payload.type === 'session_chat';

    const messages = tokenRows.map((row) => {
        const trueUnread = unreadSummaries[row.user_id]?.totalCount || 0;
        const badgeCount = isChatPush ? Math.max(1, trueUnread) : trueUnread;
        const androidTitle = payload.subtitle
            ? `${payload.title} — ${payload.subtitle}`
            : payload.title;
        return {
            token: row.token as string,
            notification: {
                title: androidTitle,
                body: payload.body,
            },
            data: {
                url: payload.url || '/dashboard',
                type: payload.type || 'chat',
                sessionId: payload.sessionId || '',
                title: payload.title,
                subtitle: payload.subtitle || '',
                badge: String(badgeCount),
                highlightUserId: payload.highlightUserId || '',
                notice: payload.notice || '',
            },
            apns: {
                headers: {
                    'apns-priority': '10',
                    'apns-push-type': 'alert',
                },
                payload: {
                    aps: {
                        alert: {
                            title: payload.title,
                            ...(payload.subtitle ? { subtitle: payload.subtitle } : {}),
                            body: payload.body,
                        },
                        ...(isChatPush || badgeCount > 0 ? { badge: badgeCount } : {}),
                        sound: 'default',
                        'mutable-content': 1,
                        category: payload.type || 'chat',
                        'thread-id': payload.sessionId ? `session-${payload.sessionId}` : (payload.type || 'chat'),
                    },
                },
            },
            android: {
                priority: 'high' as const,
                notification: {
                    title: androidTitle,
                    channelId: 'tns_messages',
                    sound: 'default',
                    ...(isChatPush || badgeCount > 0 ? { notificationCount: badgeCount } : {}),
                },
            },
        };
    });

    // Firebase sendEach supports up to 500 messages per batch
    for (let i = 0; i < messages.length; i += 500) {
        const batch = messages.slice(i, i + 500);
        try {
            const response = await messaging.sendEach(batch);
            response.responses.forEach((res, idx) => {
                if (res.success) {
                    sentCount++;
                } else {
                    failCount++;
                    const code = res.error?.code;
                    if (code && INVALID_TOKEN_CODES.has(code)) {
                        staleTokens.push(batch[idx].token);
                    }
                }
            });
        } catch (err) {
            console.error('[Push] Batch send error:', err);
            failCount += batch.length;
        }
    }

    if (staleTokens.length > 0) {
        await supabaseAdmin
            .from('user_device_tokens')
            .delete()
            .in('token', staleTokens);
    }

    return { sentCount, failCount };
}
