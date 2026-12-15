import { NextRequest, NextResponse } from 'next/server';

import { supabaseAdmin } from '@/lib/supabase/admin';
import { isPushConfigured, sendPushToUsers } from '@/lib/push';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';

export async function GET(request: Request) {
    const session = await getServerSession(authOptions);

    if (!session || !session.user) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const sessionId = searchParams.get('sessionId');

    try {
        let query = supabaseAdmin
            .from('chat_messages')
            .select(`
                id,
                content,
                created_at,
                user_id,
                session_id,
                users (
                    id,
                    name,
                    email,
                    avatar_url: image
                ),
                reactions:chat_reactions (
                    id,
                    message_id,
                    user_id,
                    emoji,
                    created_at
                )
            `)
            .order('created_at', { ascending: true })
            .limit(100);

        if (sessionId) {
            query = query.eq('session_id', sessionId);
        } else {
            // Global chat - session_id is null
            query = query.is('session_id', null);
        }

        const { data, error } = await query;

        if (error) {
            console.error('Supabase error fetching messages:', error);
            return NextResponse.json({ error: error.message }, { status: 500 });
        }

        return NextResponse.json(data);
    } catch (error) {
        console.error('Error in chat API:', error);
        return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}

export async function POST(request: NextRequest) {
    const session = await getServerSession(authOptions);

    if (!session || !session.user) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { content, sessionId } = await request.json();

    if (!content) {
        return NextResponse.json({ error: 'Content is required' }, { status: 400 });
    }

    try {
        const { data, error } = await supabaseAdmin
            .from('chat_messages')
            .insert({
                content,
                user_id: session.user.id,
                session_id: sessionId || null, // null for global
            })
            .select(`
                *,
                users (
                    id,
                    name,
                    email,
                    avatar_url: image
                ),
                reactions:chat_reactions (
                    id,
                    message_id,
                    user_id,
                    emoji,
                    created_at
                )
            `) // Return the inserted row with user details
            .single();

        if (error) {
            console.error('Supabase error sending message:', error);
            return NextResponse.json({ error: error.message }, { status: 500 });
        }

        // Fire-and-forget native push notification to recipients with updated badge counts
        if (isPushConfigured()) {
            const senderName =
                (Array.isArray(data.users) ? data.users[0]?.name : data.users?.name) ||
                session.user.name ||
                'Band Mate';
            const preview =
                typeof content === 'string' && content.length > 140
                    ? `${content.slice(0, 137)}...`
                    : String(content);

            void (async () => {
                try {
                    let recipientIds: string[] = [];
                    if (sessionId) {
                        const { data: commitments } = await supabaseAdmin
                            .from('session_commitments')
                            .select('user_id')
                            .eq('session_id', sessionId);
                        recipientIds = (commitments || [])
                            .map((c) => c.user_id as string)
                            .filter((id) => id !== session.user.id);
                    } else {
                        const { data: users } = await supabaseAdmin
                            .from('users')
                            .select('id')
                            .eq('status', 'approved');
                        recipientIds = (users || [])
                            .map((u) => u.id as string)
                            .filter((id) => id !== session.user.id);
                    }

                    if (recipientIds.length > 0) {
                        await sendPushToUsers(recipientIds, {
                            title: sessionId ? `${senderName} • Session Chat` : `${senderName} • Band Chat`,
                            body: preview,
                            url: sessionId ? `/dashboard?session=${sessionId}` : '/chat',
                            type: sessionId ? 'session_chat' : 'chat',
                            sessionId: sessionId || null,
                        });
                    }
                } catch (pushErr) {
                    console.error('[Push] Failed to dispatch chat push:', pushErr);
                }
            })();
        }

        return NextResponse.json(data);
    } catch (error) {
        console.error('Error sending message:', error);
        return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
