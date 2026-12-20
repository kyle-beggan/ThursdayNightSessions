import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { getBlockedUserIds } from '@/lib/moderation';
import { isPushConfigured, sendPushToUsers } from '@/lib/push';
// GET /api/recordings/[id]/comments
export async function GET(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const [{ id }, session] = await Promise.all([params, getServerSession(authOptions)]);

        const [{ data, error }, blockedIds] = await Promise.all([
            supabaseAdmin
                .from('recording_comments')
                .select(`
                    *,
                    user:users (
                        name,
                        image
                    )
                `)
                .eq('recording_id', id)
                .order('created_at', { ascending: true }),
            getBlockedUserIds(session?.user?.id),
        ]);

        if (error) {
            console.error('Error fetching recording comments:', error);
            return NextResponse.json({ error: 'Failed to fetch comments' }, { status: 500 });
        }

        const visible =
            blockedIds.size > 0
                ? (data || []).filter((c) => !blockedIds.has(c.user_id as string))
                : data || [];

        return NextResponse.json(visible);
    } catch (error) {
        console.error('Error in GET /api/recordings/[id]/comments:', error);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
}

// POST /api/recordings/[id]/comments
export async function POST(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const session = await getServerSession(authOptions);
        if (!session?.user) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const { id } = await params;
        const body = await request.json();
        const { message } = body;

        if (!message?.trim()) {
            return NextResponse.json({ error: 'Message is required' }, { status: 400 });
        }

        const { data, error } = await supabaseAdmin
            .from('recording_comments')
            .insert({
                recording_id: id,
                user_id: session.user.id,
                message: message.trim()
            })
            .select(`
                *,
                user:users (
                    name,
                    image
                )
            `)
            .single();

        if (error) {
            console.error('Error creating recording comment:', error);
            return NextResponse.json({ error: 'Failed to create comment' }, { status: 500 });
        }

        // Notify recording uploader and prior commenters in this thread
        if (isPushConfigured()) {
            const commenterName = session.user.name || 'A bandmate';
            const trimmed = message.trim();
            const preview = trimmed.length > 140 ? `${trimmed.slice(0, 137)}...` : trimmed;
            void (async () => {
                try {
                    const [{ data: recordingRow }, { data: threadComments }] = await Promise.all([
                        supabaseAdmin
                            .from('session_recordings')
                            .select('title, created_by')
                            .eq('id', id)
                            .maybeSingle(),
                        supabaseAdmin
                            .from('recording_comments')
                            .select('user_id')
                            .eq('recording_id', id),
                    ]);

                    const recipientSet = new Set<string>();
                    if (recordingRow?.created_by) recipientSet.add(recordingRow.created_by as string);
                    for (const c of threadComments || []) {
                        if (c.user_id) recipientSet.add(c.user_id as string);
                    }
                    recipientSet.delete(session.user.id);

                    const recipientIds = [...recipientSet];
                    if (recipientIds.length > 0) {
                        const recTitle = (recordingRow?.title as string | undefined) || 'Recording';
                        await sendPushToUsers(recipientIds, {
                            title: `Recording Comment • ${recTitle}`,
                            subtitle: commenterName,
                            body: preview,
                            url: '/recordings',
                            type: 'comment',
                        });
                    }
                } catch (pushErr) {
                    console.error('[Push] Failed to dispatch recording comment push:', pushErr);
                }
            })();
        }

        return NextResponse.json(data);
    } catch (error) {
        console.error('Error in POST /api/recordings/[id]/comments:', error);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
}
