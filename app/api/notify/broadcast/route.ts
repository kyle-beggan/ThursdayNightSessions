import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { hasValidPhone, isTwilioConfigured, sendBulkSMS } from '@/lib/twilio';

export async function POST(request: Request) {
    try {
        // 1. Auth Check (Admin Only)
        const session = await getServerSession(authOptions);
        if (!session?.user || session.user.userType !== 'admin') {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
        }

        // 2. Validate Twilio Config
        if (!isTwilioConfigured()) {
            console.error('Twilio configuration missing');
            return NextResponse.json(
                {
                    error: 'SMS service not configured',
                    details: 'Missing TWILIO credentials',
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

        // 4. Filter Users with Valid Phones
        const recipients = users.filter(
            (u: { name: string; phone: string | null }): u is { name: string; phone: string } =>
                hasValidPhone(u.phone)
        );

        if (recipients.length === 0) {
            return NextResponse.json({
                message: 'No approved users with valid phone numbers found',
                sentCount: 0,
            });
        }

        // 5. Send Messages in Parallel
        const { sentCount, failCount } = await sendBulkSMS(recipients, messageBody, '[SMS Broadcast]');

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
