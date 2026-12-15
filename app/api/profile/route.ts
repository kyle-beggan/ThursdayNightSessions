import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { supabaseAdmin } from '@/lib/supabase/admin';

// GET - Fetch current user's profile
export async function GET() {
    try {
        const session = await getServerSession(authOptions);
        if (!session?.user?.id) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const userId = session.user.id;

        // Fetch user data and capabilities in parallel
        const [{ data: user, error: userError }, { data: userCapabilities, error: capError }] =
            await Promise.all([
                supabaseAdmin.from('users').select('*').eq('id', userId).single(),
                supabaseAdmin
                    .from('user_capabilities')
                    .select(`
                        capability_id,
                        capabilities (
                            id,
                            name,
                            icon
                        )
                    `)
                    .eq('user_id', userId),
            ]);

        if (userError) {
            console.error('Error fetching user:', userError);
            return NextResponse.json({ error: 'Failed to fetch profile' }, { status: 500 });
        }

        if (capError) {
            console.error('Error fetching capabilities:', capError);
            return NextResponse.json({ error: 'Failed to fetch capabilities' }, { status: 500 });
        }

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const capabilities = userCapabilities?.map((uc: any) => ({
            id: uc.capabilities.id,
            name: uc.capabilities.name,
            icon: uc.capabilities.icon,
        })) || [];

        return NextResponse.json({
            ...user,
            capabilities,
        });
    } catch (error) {
        console.error('Error in GET /api/profile:', error);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
}

// PATCH - Update current user's profile
export async function PATCH(request: Request) {
    try {
        const session = await getServerSession(authOptions);
        if (!session?.user?.id) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const userId = session.user.id;
        const body = await request.json();
        const { name, email, phone, image, text_opt_in, capabilities } = body;

        const updates: Record<string, unknown> = {};
        if (name !== undefined) updates.name = name;
        if (email !== undefined) updates.email = email;
        if (phone !== undefined) updates.phone = phone;
        if (image !== undefined) updates.image = image;
        if (text_opt_in !== undefined) updates.text_opt_in = text_opt_in;

        const hasUserUpdates = Object.keys(updates).length > 0;
        const hasCapUpdates = capabilities !== undefined && Array.isArray(capabilities);

        // Run user update and existing capabilities delete in parallel
        const [updateResult, deleteResult] = await Promise.all([
            hasUserUpdates
                ? supabaseAdmin.from('users').update(updates).eq('id', userId)
                : Promise.resolve({ error: null }),
            hasCapUpdates
                ? supabaseAdmin.from('user_capabilities').delete().eq('user_id', userId)
                : Promise.resolve({ error: null }),
        ]);

        if (updateResult.error) {
            console.error('Error updating user:', updateResult.error);
            return NextResponse.json({ error: 'Failed to update profile' }, { status: 500 });
        }

        if (deleteResult.error) {
            console.error('Error deleting capabilities:', deleteResult.error);
            return NextResponse.json({ error: 'Failed to update capabilities' }, { status: 500 });
        }

        if (hasCapUpdates && capabilities.length > 0) {
            const capabilityInserts = capabilities.map((capId: string) => ({
                user_id: userId,
                capability_id: capId,
            }));

            const { error: insertError } = await supabaseAdmin
                .from('user_capabilities')
                .insert(capabilityInserts);

            if (insertError) {
                console.error('Error inserting capabilities:', insertError);
                return NextResponse.json({ error: 'Failed to update capabilities' }, { status: 500 });
            }
        }

        return NextResponse.json({ success: true });
    } catch (error) {
        console.error('Error in PATCH /api/profile:', error);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
}

// DELETE - Self-service account deletion (required for Apple App Store & Google Play Store)
export async function DELETE() {
    try {
        const session = await getServerSession(authOptions);
        if (!session?.user?.id) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const userId = session.user.id;

        // Clean up dependent user records in parallel (tables with ON DELETE CASCADE also clean up automatically)
        await Promise.all([
            supabaseAdmin.from('user_device_tokens').delete().eq('user_id', userId),
            supabaseAdmin.from('chat_read_receipts').delete().eq('user_id', userId),
            supabaseAdmin.from('user_capabilities').delete().eq('user_id', userId),
            supabaseAdmin.from('session_commitments').delete().eq('user_id', userId),
            supabaseAdmin.from('session_visibility').delete().eq('user_id', userId),
        ]);

        const { error: deleteUserError } = await supabaseAdmin
            .from('users')
            .delete()
            .eq('id', userId);

        if (deleteUserError) {
            console.error('Error deleting public user record:', deleteUserError);
            return NextResponse.json({ error: 'Failed to delete account' }, { status: 500 });
        }

        const { error: deleteAuthError } = await supabaseAdmin.auth.admin.deleteUser(userId);
        if (deleteAuthError) {
            console.error('Error deleting Supabase Auth user:', deleteAuthError);
        }

        return NextResponse.json({ success: true });
    } catch (error) {
        console.error('Error in DELETE /api/profile:', error);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
}
