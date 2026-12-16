import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { notifyAdminsOfModeration } from '@/lib/moderation';

// GET /api/moderation/block - List users blocked by the current user
export async function GET() {
    try {
        const session = await getServerSession(authOptions);
        if (!session?.user?.id) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const { data, error } = await supabaseAdmin
            .from('user_blocks')
            .select(`
                id,
                blocked_id,
                created_at,
                blocked_user:users!user_blocks_blocked_id_fkey (
                    id,
                    name,
                    image
                )
            `)
            .eq('blocker_id', session.user.id)
            .order('created_at', { ascending: false });

        if (error) {
            console.error('Error fetching blocked users:', error);
            return NextResponse.json([]);
        }

        const formatted = (data || []).map((row) => {
            const u = Array.isArray(row.blocked_user) ? row.blocked_user[0] : row.blocked_user;
            return {
                id: row.blocked_id as string,
                name: (u as { name?: string } | null)?.name || 'Unknown User',
                image: (u as { image?: string | null } | null)?.image || null,
                blocked_at: row.created_at as string,
            };
        });

        return NextResponse.json(formatted);
    } catch (error) {
        console.error('Error in GET /api/moderation/block:', error);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
}

// POST /api/moderation/block - Block a user and immediately hide their content
export async function POST(request: NextRequest) {
    try {
        const session = await getServerSession(authOptions);
        if (!session?.user?.id) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const body = await request.json();
        const { blockedUserId } = body as { blockedUserId?: string };

        if (!blockedUserId) {
            return NextResponse.json({ error: 'blockedUserId is required' }, { status: 400 });
        }

        if (blockedUserId === session.user.id) {
            return NextResponse.json({ error: 'You cannot block yourself' }, { status: 400 });
        }

        const { error } = await supabaseAdmin.from('user_blocks').upsert(
            {
                blocker_id: session.user.id,
                blocked_id: blockedUserId,
            },
            { onConflict: 'blocker_id,blocked_id' }
        );

        if (error) {
            console.error('Error blocking user:', error);
            return NextResponse.json({ error: 'Failed to block user' }, { status: 500 });
        }

        void notifyAdminsOfModeration(
            'User Block Alert',
            `${session.user.name || 'A member'} blocked another user. Please review in Admin.`
        );

        return NextResponse.json({ success: true });
    } catch (error) {
        console.error('Error in POST /api/moderation/block:', error);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
}

// DELETE /api/moderation/block - Unblock a previously blocked user
export async function DELETE(request: NextRequest) {
    try {
        const session = await getServerSession(authOptions);
        if (!session?.user?.id) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        let blockedUserId = request.nextUrl.searchParams.get('blockedUserId');
        if (!blockedUserId) {
            const body = await request.json().catch(() => ({}));
            blockedUserId = (body as { blockedUserId?: string }).blockedUserId || null;
        }

        if (!blockedUserId) {
            return NextResponse.json({ error: 'blockedUserId is required' }, { status: 400 });
        }

        const { error } = await supabaseAdmin
            .from('user_blocks')
            .delete()
            .eq('blocker_id', session.user.id)
            .eq('blocked_id', blockedUserId);

        if (error) {
            console.error('Error unblocking user:', error);
            return NextResponse.json({ error: 'Failed to unblock user' }, { status: 500 });
        }

        return NextResponse.json({ success: true });
    } catch (error) {
        console.error('Error in DELETE /api/moderation/block:', error);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
}
