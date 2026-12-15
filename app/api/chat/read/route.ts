import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { getUsersUnreadSummaries } from '@/lib/push';

export async function POST(request: Request) {
    try {
        const session = await getServerSession(authOptions);

        if (!session?.user?.id) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const { sessionId } = await request.json();

        const query = supabaseAdmin
            .from('chat_read_receipts')
            .select('id')
            .eq('user_id', session.user.id);

        if (sessionId) {
            query.eq('session_id', sessionId);
        } else {
            query.is('session_id', null);
        }

        const { data: existingReceipt } = await query.single();
        const now = new Date().toISOString();

        let error;
        if (existingReceipt) {
            ({ error } = await supabaseAdmin
                .from('chat_read_receipts')
                .update({ last_read_at: now })
                .eq('id', existingReceipt.id));
        } else {
            ({ error } = await supabaseAdmin.from('chat_read_receipts').insert({
                user_id: session.user.id,
                session_id: sessionId || null,
                last_read_at: now,
            }));
        }

        if (error) {
            console.error('Error updating read receipt:', error);
            return NextResponse.json({ error: 'Failed' }, { status: 500 });
        }

        const summaries = await getUsersUnreadSummaries([session.user.id]);
        const summary = summaries[session.user.id] || {
            globalCount: 0,
            sessionCount: 0,
            totalCount: 0,
        };

        return NextResponse.json({
            success: true,
            unreadCount: summary.globalCount,
            totalUnreadCount: summary.totalCount,
        });
    } catch (error) {
        console.error('Error in POST /api/chat/read:', error);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
}
