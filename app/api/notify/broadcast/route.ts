import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { hasValidPhone, isTwilioConfigured, sendBulkSMS } from '@/lib/twilio';
import { isPushConfigured, sendPushToUsers } from '@/lib/push';

export async function POST(request: Request) {
    try {
        // 1. Auth Check (Admin Only)
        const session = await getServerSession(authOptions);
        if (!session?.user || session.user.userType !== 'admin') {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
        }

        // 2. Validate SMS or Push Config
        const smsEnabled = isTwilioConfigured();
        const pushEnabled = isPushConfigured();
        if (!smsEnabled && !pushEnabled) {
            console.error('Neither Twilio SMS nor Firebase Push is configured');
            return NextResponse.json(
                {
                    error: 'Notification service not configured',
                    details: 'Missing TWILIO and FIREBASE credentials',
                },
                { status: 503 }
            );
        }

        const body = await request.json();
        const { message } = body;

        if (!message || !message.trim()) {
            return NextResponse.json({ error: 'Message content is required' }, { status: 400 });
        }

        const messageBody = message.trim();

        // 3. Fetch All Approved Users
        const { data: users, error: usersError } = await supabaseAdmin
            .from('users')
            .select('id, name, phone')
            .eq('status', 'approved');

        if (usersError || !users) {
            console.error('Error fetching approved users:', usersError);
            return NextResponse.json({ error: 'Failed to retrieve recipients' }, { status: 500 });
        }

        // 4. Filter Users with Valid Phones & Collect User IDs for Push
        const allUserIds = users.map((u: { id: string }) => u.id).filter(Boolean);
        const recipients = users.filter(
            (u: { name: string; phone: string | null }): u is { name: string; phone: string } =>
                hasValidPhone(u.phone)
        );

        if (recipients.length === 0 && (!pushEnabled || allUserIds.length === 0)) {
            return NextResponse.json({
                message: 'No approved users with valid phone numbers found',
                sentCount: 0,
            });
        }

        // 5. Send SMS & Native Push Notifications in Parallel
        const [smsResult, pushResult] = await Promise.all([
            smsEnabled && recipients.length > 0
                ? sendBulkSMS(recipients, messageBody, '[SMS Broadcast]')
                : Promise.resolve({ sentCount: 0, failCount: 0 }),
            pushEnabled && allUserIds.length > 0
                ? sendPushToUsers(allUserIds, {
                    title: 'Sleepy Hollows Announcement 📣',
                    body: messageBody.length > 180 ? `${messageBody.slice(0, 177)}...` : messageBody,
                    url: '/dashboard',
                    type: 'broadcast',
                })
                : Promise.resolve({ sentCount: 0, failCount: 0 }),
        ]);

        const sentCount = Math.max(smsResult.sentCount, pushResult.sentCount);
        const failCount = smsResult.failCount;

        // 6. Log to notifications audit trail if any messages were successfully sent
        if (sentCount > 0) {
            const { error: logError } = await supabaseAdmin
                .from('notifications')
                .insert({
                    sent_by: session.user.id,
                    notification_type: 'broadcast',
                    channel: 'sms',
                    message: messageBody,
                    recipient_count: sentCount,
                });

            if (logError) {
                console.error('[SMS Broadcast] Error logging notification to DB:', logError);
            }
        }

        return NextResponse.json({
            success: true,
            sentCount,
            failCount,
            totalRecipients: recipients.length,
        });
    } catch (error: unknown) {
        console.error('Error in /api/notify/broadcast:', error);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
}
