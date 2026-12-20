import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { publishChatReaction } from '@/lib/chat-bus';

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

        // Look up the message's room (session_id) and existing reaction in parallel
        const [{ data: messageRow }, { data: existingReaction }] = await Promise.all([
            supabaseAdmin
                .from('chat_messages')
                .select('session_id')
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

            return NextResponse.json({ action: 'added', reaction: insertedReaction });
        }
    } catch (error) {
        console.error('Error in POST /api/chat/react:', error);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
}
