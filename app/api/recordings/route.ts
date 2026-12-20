import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { supabaseAdmin } from '@/lib/supabase/admin';
import {
    getSessionEligibleRecipients,
    isPushConfigured,
    sendPushToUsers,
} from '@/lib/push';

export async function POST(request: NextRequest) {
    try {
        const session = await getServerSession(authOptions);
        if (!session?.user?.id) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const { session_id, url, title } = await request.json();

        if (!session_id || !url || !title) {
            return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
        }

        const { data, error } = await supabaseAdmin
            .from('session_recordings')
            .insert({
                session_id,
                url,
                title,
                created_by: session.user.id,
            })
            .select()
            .single();

        if (error) {
            console.error('Error saving recording:', error);
            return NextResponse.json({ error: 'Failed to save recording' }, { status: 500 });
        }

        // Fire-and-forget push notification to eligible bandmates
        if (isPushConfigured()) {
            const uploaderName = session.user.name || 'A bandmate';
            const cleanTitle = String(title).trim();
            void (async () => {
                try {
                    const { recipientIds, formattedDate } = await getSessionEligibleRecipients(
                        session_id,
                        session.user.id
                    );
                    if (recipientIds.length > 0) {
                        await sendPushToUsers(recipientIds, {
                            title: formattedDate
                                ? `New Recording • ${formattedDate}`
                                : 'New Rehearsal Recording',
                            subtitle: uploaderName,
                            body: `Uploaded "${cleanTitle}"`,
                            url: `/dashboard?session=${session_id}&tab=details&subTab=recordings`,
                            type: 'recording',
                            sessionId: session_id,
                        });
                    }
                } catch (pushErr) {
                    console.error('[Push] Failed to dispatch recording push:', pushErr);
                }
            })();
        }

        return NextResponse.json(data);
    } catch (error) {
        console.error('Error in POST /api/recordings:', error);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
}

export async function GET() {
    try {
        const session = await getServerSession(authOptions);
        if (!session?.user) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        // Fetch recordings and comment counts in parallel
        const [{ data, error }, commentsResult] = await Promise.all([
            supabaseAdmin
                .from('session_recordings')
                .select(`
                    id,
                    title,
                    url,
                    created_at,
                    session_id,
                    sessions (
                        date,
                        session_commitments (
                            users ( name ),
                            session_commitment_capabilities (
                                capabilities ( icon, name )
                            )
                        )
                    )
                `)
                .order('created_at', { ascending: false }),
            supabaseAdmin
                .from('recording_comments')
                .select('recording_id')
                .then(
                    (res) => res,
                    () => ({ data: null, error: null })
                ),
        ]);

        if (error) {
            console.error('Error fetching recordings:', error);
            return NextResponse.json({ error: 'Failed to fetch recordings' }, { status: 500 });
        }

        interface RecordingDB {
            id: string;
            title: string;
            url: string;
            created_at: string;
            sessions: {
                date: string;
                session_commitments: {
                    users: { name: string } | null;
                    session_commitment_capabilities: {
                        capabilities: { icon: string; name: string } | null;
                    }[];
                }[];
            } | null;
        }

        const commentCounts: Record<string, number> = {};
        if (!commentsResult.error && commentsResult.data) {
            for (const c of commentsResult.data) {
                commentCounts[c.recording_id] = (commentCounts[c.recording_id] || 0) + 1;
            }
        }

        const formattedRecordings = (data as unknown as RecordingDB[]).map((rec) => {
            const players =
                rec.sessions?.session_commitments?.map((commitment) => ({
                    name: commitment.users?.name || 'Unknown',
                    capabilities:
                        commitment.session_commitment_capabilities?.map((cc) => ({
                            icon: cc.capabilities?.icon,
                            name: cc.capabilities?.name,
                        })) || [],
                })) || [];

            return {
                id: rec.id,
                title: rec.title,
                url: rec.url,
                created_at: rec.created_at,
                session_date: rec.sessions?.date,
                players,
                comment_count: commentCounts[rec.id] || 0,
            };
        });

        return NextResponse.json(formattedRecordings);
    } catch (error) {
        console.error('Error in GET /api/recordings:', error);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
}
