import { createClient } from '@/lib/supabase/server';
import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { getBlockedUserIds } from '@/lib/moderation';
import {
    getSessionEligibleRecipients,
    isPushConfigured,
    sendPushToUsers,
} from '@/lib/push';

export async function GET(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    const [{ id }, session, supabase] = await Promise.all([
        params,
        getServerSession(authOptions),
        createClient(),
    ]);

    const [{ data: photos, error }, blockedIds] = await Promise.all([
        supabase
            .from('session_photos')
            .select(`
                *,
                user:users (
                    id,
                    name,
                    image
                )
            `)
            .eq('session_id', id)
            .order('created_at', { ascending: false }),
        getBlockedUserIds(session?.user?.id),
    ]);

    if (error) {
        console.error('Error fetching session photos:', error);
        return NextResponse.json({ error: error.message }, { status: 500 });
    }

    const visiblePhotos =
        blockedIds.size > 0
            ? (photos || []).filter((p) => !blockedIds.has(p.user_id as string))
            : photos || [];

    return NextResponse.json(visiblePhotos);
}

export async function POST(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    const { id } = await params;
    const session = await getServerSession(authOptions);

    if (!session?.user) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    try {
        const body = await request.json();
        const { storage_path } = body;

        if (!storage_path) {
            return NextResponse.json({ error: 'Storage path is required' }, { status: 400 });
        }

        const supabase = await createClient();

        const { data: photo, error } = await supabase
            .from('session_photos')
            .insert({
                session_id: id,
                user_id: session.user.id,
                storage_path,
            })
            .select()
            .single();

        if (error) {
            console.error('Error creating photo record:', error);
            return NextResponse.json({ error: error.message }, { status: 500 });
        }

        if (isPushConfigured()) {
            const uploaderName = session.user.name || 'A bandmate';
            void (async () => {
                try {
                    const { recipientIds, formattedDate } = await getSessionEligibleRecipients(
                        id,
                        session.user.id
                    );
                    if (recipientIds.length > 0) {
                        await sendPushToUsers(recipientIds, {
                            title: formattedDate
                                ? `New Session Photo • ${formattedDate}`
                                : 'New Session Photo',
                            subtitle: uploaderName,
                            body: 'Shared a new photo from the session',
                            url: `/dashboard?session=${id}&tab=details&subTab=photos`,
                            type: 'photo',
                            sessionId: id,
                        });
                    }
                } catch (pushErr) {
                    console.error('[Push] Failed to dispatch photo push:', pushErr);
                }
            })();
        }

        return NextResponse.json(photo);
    } catch (error) {
        console.error('Error in POST /api/sessions/[id]/photos:', error);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
}
