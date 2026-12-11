import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { supabaseAdmin } from '@/lib/supabase/admin';

// POST /api/admin/approvals - Approve or reject users
export async function POST(request: Request) {
    try {
        const session = await getServerSession(authOptions);

        if (!session?.user || session.user.userType !== 'admin') {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
        }

        const body = await request.json();
        const { userIds, action, capabilities } = body;

        if (!userIds || !Array.isArray(userIds) || userIds.length === 0) {
            return NextResponse.json({ error: 'User IDs are required' }, { status: 400 });
        }

        if (!['approve', 'reject'].includes(action)) {
            return NextResponse.json({ error: 'Invalid action' }, { status: 400 });
        }

        const newStatus = action === 'approve' ? 'approved' : 'rejected';

        const { data: updatedUsers, error: updateError } = await supabaseAdmin
            .from('users')
            .update({ status: newStatus })
            .in('id', userIds)
            .select();

        if (updateError) {
            console.error('Error updating user status:', updateError);
            return NextResponse.json({ error: 'Failed to update users' }, { status: 500 });
        }

        // Batch delete + batch insert capabilities instead of N+1 loop
        if (action === 'approve' && capabilities && Array.isArray(capabilities) && capabilities.length > 0) {
            await supabaseAdmin
                .from('user_capabilities')
                .delete()
                .in('user_id', userIds);

            const capabilityRecords = userIds.flatMap((userId: string) =>
                capabilities.map((capId: string) => ({
                    user_id: userId,
                    capability_id: capId,
                }))
            );

            await supabaseAdmin
                .from('user_capabilities')
                .insert(capabilityRecords);
        }

        return NextResponse.json({
            success: true,
            updatedUsers,
            message: `Successfully ${action}d ${userIds.length} user(s)`,
        });
    } catch (error) {
        console.error('Error in POST /api/admin/approvals:', error);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
}
