import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { supabaseAdmin } from '@/lib/supabase/admin';

export async function GET() {
    try {
        const session = await getServerSession(authOptions);

        if (!session?.user?.id) {
            return NextResponse.json({ count: 0 });
        }

        // Fetch user's last_sign_in_at and global read receipt in parallel
        const [{ data: userData }, { data: readReceipt }] = await Promise.all([
            supabaseAdmin
                .from('users')
                .select('last_sign_in_at')
                .eq('id', session.user.id)
                .single(),
            supabaseAdmin
                .from('chat_read_receipts')
                .select('last_read_at')
                .eq('user_id', session.user.id)
                .is('session_id', null)
                .single(),
        ]);

        const lastSignInAt = userData?.last_sign_in_at;
        let thresholdRaw = lastSignInAt;
        if (readReceipt?.last_read_at) {
            if (!lastSignInAt || new Date(readReceipt.last_read_at) > new Date(lastSignInAt)) {
                thresholdRaw = readReceipt.last_read_at;
            }
        }

        if (!thresholdRaw) {
            return NextResponse.json({ count: 0 });
        }

        const { count, error } = await supabaseAdmin
            .from('chat_messages')
            .select('*', { count: 'exact', head: true })
            .is('session_id', null)
            .gt('created_at', thresholdRaw);

        if (error) {
            console.error('Error counting unread messages:', error);
            return NextResponse.json({ count: 0 });
        }

        return NextResponse.json({ count: count || 0 });
    } catch (error) {
        console.error('Error in GET /api/chat/unread:', error);
        return NextResponse.json({ count: 0 });
    }
}
