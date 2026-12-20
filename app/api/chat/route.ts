import { NextRequest, NextResponse } from 'next/server';

import { supabaseAdmin } from '@/lib/supabase/admin';
import { isPushConfigured, sendPushToUsers } from '@/lib/push';
import { getBlockedUserIds } from '@/lib/moderation';
import { publishChatMessage, type ChatMessagePayload } from '@/lib/chat-bus';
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

        const [{ data, error }, blockedIds] = await Promise.all([
            query,
            getBlockedUserIds(session.user.id),
        ]);

        if (error) {
            console.error('Supabase error fetching messages:', error);
            return NextResponse.json({ error: error.message }, { status: 500 });
        }

        const visibleMessages =
            blockedIds.size > 0
                ? (data || []).filter((m) => !blockedIds.has(m.user_id as string))
                : data || [];

        return NextResponse.json(visibleMessages);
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

        // Broadcast immediately to all open SSE chat streams for this room
        const normalizedUsers = Array.isArray(data.users) ? data.users[0] ?? null : data.users ?? null;
        publishChatMessage(sessionId || null, {
            id: data.id as string,
            content: data.content as string,
            created_at: data.created_at as string,
            user_id: data.user_id as string,
            session_id: (data.session_id as string | null) ?? null,
            users: normalizedUsers,
            reactions: (data.reactions as ChatMessagePayload['reactions']) || [],
        });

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
                    let notificationTitle = 'Global Chat';

                    if (sessionId) {
                        // Session chat: notify ONLY members who have RSVP'd to this session (excluding sender)
                        const [{ data: sessionMeta }, { data: commitments }] = await Promise.all([
                            supabaseAdmin
                                .from('sessions')
                                .select('date')
                                .eq('id', sessionId)
                                .single(),
                            supabaseAdmin
                                .from('session_commitments')
                                .select('user_id')
                                .eq('session_id', sessionId),
                        ]);

                        if (sessionMeta?.date) {
                            const formattedDate = new Date(
                                `${sessionMeta.date}T00:00:00`
                            ).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
                            notificationTitle = `Session Chat • ${formattedDate}`;
                        } else {
                            notificationTitle = 'Session Chat';
                        }

                        const rsvpdSet = new Set<string>();
                        for (const c of commitments || []) {
                            if (c.user_id) rsvpdSet.add(c.user_id as string);
                        }
                        rsvpdSet.delete(session.user.id);
                        recipientIds = [...rsvpdSet];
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
                            title: notificationTitle,
                            subtitle: senderName,
                            body: preview,
                            url: sessionId ? `/dashboard?session=${sessionId}&tab=chat` : '/chat',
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
