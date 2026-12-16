import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { notifyAdminsOfModeration } from '@/lib/moderation';

const ALLOWED_CONTENT_TYPES = new Set([
    'chat_message',
    'song_comment',
    'recording_comment',
    'photo',
    'feedback',
]);

// POST /api/moderation/report - Report objectionable user-generated content
export async function POST(request: NextRequest) {
    try {
        const session = await getServerSession(authOptions);
        if (!session?.user?.id) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const body = await request.json();
        const { contentType, contentId, reportedUserId, reason, details, alsoBlock } = body as {
            contentType?: string;
            contentId?: string;
            reportedUserId?: string;
            reason?: string;
            details?: string;
            alsoBlock?: boolean;
        };

        if (!contentType || !ALLOWED_CONTENT_TYPES.has(contentType)) {
            return NextResponse.json({ error: 'Valid contentType is required' }, { status: 400 });
        }
        if (!contentId || !reason?.trim()) {
            return NextResponse.json({ error: 'contentId and reason are required' }, { status: 400 });
        }

        const { error: reportError } = await supabaseAdmin.from('content_reports').insert({
            reporter_id: session.user.id,
            reported_user_id: reportedUserId || null,
            content_type: contentType,
            content_id: contentId,
            reason: reason.trim(),
            details: details?.trim() || null,
            status: 'open',
        });

        if (reportError) {
            console.error('Error creating content report:', reportError);
            return NextResponse.json({ error: 'Failed to submit report' }, { status: 500 });
        }

        if (alsoBlock && reportedUserId && reportedUserId !== session.user.id) {
            await supabaseAdmin.from('user_blocks').upsert(
                {
                    blocker_id: session.user.id,
                    blocked_id: reportedUserId,
                },
                { onConflict: 'blocker_id,blocked_id' }
            );
        }

        void notifyAdminsOfModeration(
            'Content Report Received',
            `${session.user.name || 'A member'} reported a ${contentType.replace('_', ' ')} (${reason.trim()}).`
        );

        return NextResponse.json({ success: true });
    } catch (error) {
        console.error('Error in POST /api/moderation/report:', error);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
}
