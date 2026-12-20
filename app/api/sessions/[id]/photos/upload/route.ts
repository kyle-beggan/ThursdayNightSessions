import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { supabaseAdmin } from '@/lib/supabase/admin';
import {
    getSessionEligibleRecipients,
    isPushConfigured,
    sendPushToUsers,
} from '@/lib/push';
export async function POST(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    const { id } = await params;

    // 1. Auth Check
    const session = await getServerSession(authOptions);
    if (!session?.user) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    try {
        const formData = await request.formData();
        const file = formData.get('file') as File;

        if (!file) {
            return NextResponse.json({ error: 'No file provided' }, { status: 400 });
        }

        // 2. Upload to Storage (Server-Side)
        const fileExt = file.name.split('.').pop();
        const fileName = `${id}/${Date.now()}.${fileExt}`;
        const arrayBuffer = await file.arrayBuffer();
        const buffer = Buffer.from(arrayBuffer);

        const { error: uploadError } = await supabaseAdmin.storage
            .from('session-media')
            .upload(fileName, buffer, {
                contentType: file.type,
                upsert: false
            });

        if (uploadError) {
            console.error('Storage Upload Error:', uploadError);
            return NextResponse.json({ error: `Upload failed: ${uploadError.message}` }, { status: 500 });
        }

        // 3. Create DB Record
        const { data: photo, error: dbError } = await supabaseAdmin
            .from('session_photos')
            .insert({
                session_id: id,
                user_id: session.user.id,
                storage_path: fileName,
            })
            .select()
            .single();

        if (dbError) {
            console.error('DB Insert Error:', dbError);
            return NextResponse.json({ error: `Database error: ${dbError.message}` }, { status: 500 });
        }

        // Fire-and-forget push notification to eligible bandmates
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
                    console.error('[Push] Failed to dispatch photo upload push:', pushErr);
                }
            })();
        }

        return NextResponse.json(photo);

    } catch (error) {
        console.error('Error in POST /api/sessions/[id]/photos/upload:', error);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
}
