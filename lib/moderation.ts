import { supabaseAdmin } from '@/lib/supabase/admin';
import { isPushConfigured, sendPushToUsers } from '@/lib/push';

/**
 * Returns the set of user IDs blocked by `userId`.
 * Gracefully returns an empty set if the table has not been migrated yet.
 */
export async function getBlockedUserIds(userId?: string | null): Promise<Set<string>> {
    if (!userId) return new Set();
    try {
        const { data, error } = await supabaseAdmin
            .from('user_blocks')
            .select('blocked_id')
            .eq('blocker_id', userId);

        if (error || !data) return new Set();
        return new Set(data.map((row) => row.blocked_id as string));
    } catch {
        return new Set();
    }
}

/**
 * Alerts all admin organizers via push notification when a content report or user block occurs.
 */
export async function notifyAdminsOfModeration(title: string, body: string): Promise<void> {
    if (!isPushConfigured()) return;
    try {
        const { data: admins } = await supabaseAdmin
            .from('users')
            .select('id')
            .eq('user_type', 'admin')
            .eq('status', 'approved');

        const adminIds = (admins || []).map((a) => a.id as string).filter(Boolean);
        if (adminIds.length > 0) {
            await sendPushToUsers(adminIds, {
                title,
                body,
                url: '/admin',
                type: 'broadcast',
            });
        }
    } catch (err) {
        console.error('[Moderation] Failed to notify admins:', err);
    }
}
