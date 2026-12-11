import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { hasValidPhone, isTwilioConfigured, sendBulkSMS } from '@/lib/twilio';
import { format } from 'date-fns';

export async function POST(request: Request) {
    try {
        // 1. Auth Check (Authenticated Users)
        const session = await getServerSession(authOptions);
        if (!session?.user) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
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
        const { sessionId, message } = body;

        if (!sessionId) {
            return NextResponse.json({ error: 'Session ID is required' }, { status: 400 });
        }

        // 3. Fetch Session Details & Commitments
        const { data: sessionData, error: sessionError } = await supabaseAdmin
            .from('sessions')
            .select(`
                *,
                session_commitments (
                    user_id,
                    users (
                        name,
                        phone
                    )
                )
            `)
            .eq('id', sessionId)
            .single();

        if (sessionError || !sessionData) {
            console.error('Error fetching session:', sessionError);
            return NextResponse.json({ error: 'Session not found' }, { status: 404 });
        }

        // 4. Filter Users with Valid Phones
        const recipients = sessionData.session_commitments
            .map((c: { users: { name: string; phone: string | null } }) => c.users)
            .filter(
                (u: { name: string; phone: string | null } | null): u is { name: string; phone: string } =>
                    Boolean(u && hasValidPhone(u.phone))
            );

        if (recipients.length === 0) {
            return NextResponse.json({
                message: 'No players with phone numbers found for this session',
                sentCount: 0,
            });
        }

        // 5. Format Message (Use provided message or default)
        let messageBody = message;
        if (!messageBody) {
            const sessionDate = format(new Date(sessionData.date + 'T00:00:00'), 'MMMM d');
            const sessionTime = format(new Date(`2000-01-01T${sessionData.start_time}`), 'h:mm a');
            messageBody = `Reminder: You have a session at Sleepy Hollows on ${sessionDate} at ${sessionTime}. See you there! 🎸`;
        }

        // 6. Send Messages in Parallel
        const { sentCount, failCount } = await sendBulkSMS(recipients, messageBody, '[SMS]');

        return NextResponse.json({
            success: true,
            sentCount,
            failCount,
            totalRecipients: recipients.length,
        });
    } catch (error: unknown) {
        console.error('Error in /api/notify/remind:', error);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
}
