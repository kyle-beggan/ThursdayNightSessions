import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { publishChatReaction } from '@/lib/chat-bus';
import { isPushConfigured, sendPushToUsers } from '@/lib/push';

export async function POST(request: NextRequest) {
    try {
        const session = await getServerSession(authOptions);

        if (!session?.user) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const { messageId, emoji } = await request.json();

        if (!messageId || !emoji) {
            return NextResponse.json({ error: 'Message ID and emoji are required' }, { status: 400 });
        }

        // Look up the message's room (session_id), author, and existing reaction in parallel
        const [{ data: messageRow }, { data: existingReaction }] = await Promise.all([
            supabaseAdmin
                .from('chat_messages')
                .select('session_id, user_id, content')
                .eq('id', messageId)
                .maybeSingle(),
            supabaseAdmin
                .from('chat_reactions')
                .select('id, message_id, user_id, emoji, created_at')
                .eq('message_id', messageId)
                .eq('user_id', session.user.id)
                .eq('emoji', emoji)
                .maybeSingle(),
        ]);

        const roomSessionId = (messageRow?.session_id as string | null | undefined) ?? null;

        if (existingReaction) {
            // Remove reaction (toggle off)
            const { error: deleteError } = await supabaseAdmin
                .from('chat_reactions')
                .delete()
                .eq('id', existingReaction.id);

            if (deleteError) {
                console.error('Error removing reaction:', deleteError);
                return NextResponse.json({ error: 'Failed to remove reaction' }, { status: 500 });
            }

            publishChatReaction(roomSessionId, {
                action: 'removed',
                messageId,
                reaction: existingReaction,
            });

            return NextResponse.json({ action: 'removed', reaction: existingReaction });
        } else {
            // Add reaction (toggle on)
            const { data: insertedReaction, error: insertError } = await supabaseAdmin
                .from('chat_reactions')
                .insert({
                    message_id: messageId,
                    user_id: session.user.id,
                    emoji,
                })
                .select('id, message_id, user_id, emoji, created_at')
                .single();

            if (insertError || !insertedReaction) {
                console.error('Error adding reaction:', insertError);
                return NextResponse.json({ error: 'Failed to add reaction' }, { status: 500 });
            }

            publishChatReaction(roomSessionId, {
                action: 'added',
                messageId,
                reaction: insertedReaction,
            });

            // Notify the original message author when someone reacts to their message
            const messageAuthorId = messageRow?.user_id as string | undefined;
            if (isPushConfigured() && messageAuthorId && messageAuthorId !== session.user.id) {
                const reactorName = session.user.name || 'A bandmate';
                const rawContent = String(messageRow?.content || '').trim();
                const msgPreview =
                    rawContent.length > 80 ? `${rawContent.slice(0, 77)}...` : rawContent;

                void (async () => {
                    try {
                        let title = 'Global Chat';
                        if (roomSessionId) {
                            const { data: sessMeta } = await supabaseAdmin
                                .from('sessions')
                                .select('date')
                                .eq('id', roomSessionId)
                                .maybeSingle();
                            if (sessMeta?.date) {
                                const formatted = new Date(
                                    `${sessMeta.date}T00:00:00`
                                ).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
                                title = `Session Chat • ${formatted}`;
                            } else {
                                title = 'Session Chat';
                            }
                        }

                        await sendPushToUsers([messageAuthorId], {
                            title,
                            subtitle: reactorName,
                            body: msgPreview
                                ? `Reacted ${emoji} to "${msgPreview}"`
                                : `Reacted ${emoji} to your message`,
                            url: roomSessionId
                                ? `/dashboard?session=${roomSessionId}&tab=chat`
                                : '/chat',
                            type: 'reaction',
                            sessionId: roomSessionId,
                        });
                    } catch (pushErr) {
                        console.error('[Push] Failed to dispatch reaction push:', pushErr);
                    }
                })();
            }

            return NextResponse.json({ action: 'added', reaction: insertedReaction });
        }
    } catch (error) {
        console.error('Error in POST /api/chat/react:', error);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
}
