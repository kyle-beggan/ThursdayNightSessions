import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { supabaseAdmin } from '@/lib/supabase/admin';

// POST /api/devices - Register or refresh a native push token for the current user
export async function POST(request: NextRequest) {
    try {
        const session = await getServerSession(authOptions);
        if (!session?.user?.id) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const body = await request.json();
        const { token, platform, deviceName } = body as {
            token?: string;
            platform?: 'ios' | 'android' | 'web';
            deviceName?: string;
        };

        if (!token || !platform || !['ios', 'android', 'web'].includes(platform)) {
            return NextResponse.json(
                { error: 'Valid token and platform (ios | android | web) are required' },
                { status: 400 }
            );
        }

        const { error } = await supabaseAdmin
            .from('user_device_tokens')
            .upsert(
                {
                    user_id: session.user.id,
                    token,
                    platform,
                    device_name: deviceName || null,
                    updated_at: new Date().toISOString(),
                },
                { onConflict: 'token' }
            );

        if (error) {
            console.error('Error registering device token:', error);
            return NextResponse.json({ error: 'Failed to register device' }, { status: 500 });
        }

        return NextResponse.json({ success: true });
    } catch (error) {
        console.error('Error in POST /api/devices:', error);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
}

// DELETE /api/devices - Remove a device token (e.g. on logout)
export async function DELETE(request: NextRequest) {
    try {
        const session = await getServerSession(authOptions);
        if (!session?.user?.id) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const body = await request.json().catch(() => ({}));
        const { token } = body as { token?: string };

        if (!token) {
            return NextResponse.json({ error: 'Token is required' }, { status: 400 });
        }

        const { error } = await supabaseAdmin
            .from('user_device_tokens')
            .delete()
            .eq('token', token)
            .eq('user_id', session.user.id);

        if (error) {
            console.error('Error removing device token:', error);
            return NextResponse.json({ error: 'Failed to remove device' }, { status: 500 });
        }

        return NextResponse.json({ success: true });
    } catch (error) {
        console.error('Error in DELETE /api/devices:', error);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
}
