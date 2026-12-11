import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { Resend } from 'resend';

let resendInstance: Resend | null = null;
function getResend(): Resend | null {
    if (!process.env.RESEND_API_KEY) return null;
    if (!resendInstance) {
        resendInstance = new Resend(process.env.RESEND_API_KEY);
    }
    return resendInstance;
}

export async function POST(request: NextRequest) {
    const session = await getServerSession(authOptions);
    if (!session?.user) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const resend = getResend();
    if (!resend) {
        console.error('RESEND_API_KEY is missing');
        return NextResponse.json({ error: 'Server configuration error: Missing Email API Key' }, { status: 500 });
    }

    try {
        const { userIds, sessionDetails, candidates } = await request.json();

        if (!userIds || !Array.isArray(userIds) || userIds.length === 0) {
            return NextResponse.json({ error: 'No users selected' }, { status: 400 });
        }

        if (!sessionDetails) {
            return NextResponse.json({ error: 'Session details missing' }, { status: 400 });
        }

        const userIdSet = new Set<string>(userIds);
        const selectedUsers = (candidates as { id: string; name: string; email?: string }[]).filter(
            (c) => userIdSet.has(c.id) && Boolean(c.email)
        );

        const baseUrl = process.env.NEXTAUTH_URL || 'https://tns.sleepyhollows.com';

        const results = await Promise.all(
            selectedUsers.map(async (user) => {
                try {
                    const { data, error } = await resend.emails.send({
                        from: 'Sleepy Hollows <onboarding@resend.dev>',
                        to: [user.email!],
                        subject: `Jam Session Invite: ${sessionDetails.dateFormatted}`,
                        html: `
                            <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto;">
                                <h1>You're invited to a Jam Session!</h1>
                                <p>Hi ${user.name},</p>
                                <p>We are missing a key capability for our upcoming session and noticed you play/do <strong>${sessionDetails.missingCapability}</strong>!</p>
                                
                                <div style="background-color: #f3f4f6; padding: 20px; border-radius: 8px; margin: 20px 0;">
                                    <h3 style="margin-top: 0;">Session Details</h3>
                                    <p><strong>Date:</strong> ${sessionDetails.dateFormatted}</p>
                                    <p><strong>Time:</strong> ${sessionDetails.timeFormatted}</p>
                                    <p><strong>Setlist:</strong> ${sessionDetails.songCount} songs planned</p>
                                </div>

                                <p>Please log in to the dashboard to RSVP if you can make it!</p>
                                
                                <div style="text-align: center; margin: 30px 0;">
                                    <a href="${baseUrl}/dashboard" 
                                       style="background-color: #8b5cf6; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: bold; display: inline-block;">
                                        View Dashboard
                                    </a>
                                </div>
                                
                                <p>Best,<br/>The Sleepy Hollows Team</p>
                            </div>
                        `,
                    });

                    if (error) {
                        console.error('Resend error for', user.email, error);
                        return { email: user.email, status: 'failed', error };
                    }
                    return { email: user.email, status: 'sent', id: data?.id };
                } catch (err) {
                    console.error('Email send exception', err);
                    return { email: user.email, status: 'error' };
                }
            })
        );

        return NextResponse.json({ success: true, results });
    } catch (error) {
        console.error('Error in POST /api/notifications/invite:', error);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
}
