import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { getBlockedUserIds } from '@/lib/moderation';

export async function POST(request: NextRequest) {
    try {
        const session = await getServerSession(authOptions);

        if (!session?.user) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const body = await request.json();
        const { category, message } = body;

        if (!category || !message) {
            return NextResponse.json({ error: 'Category and message are required' }, { status: 400 });
        }

        const { error } = await supabaseAdmin
            .from('feedback')
            .insert({
                user_id: session.user.id,
                category,
                message,
                status: 'pending',
            });

        if (error) {
            console.error('Error submitting feedback:', error);
            return NextResponse.json({ error: 'Failed to submit feedback' }, { status: 500 });
        }

        return NextResponse.json({ success: true });
    } catch (error) {
        console.error('Error in POST /api/feedback:', error);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
}

export async function GET() {
    try {
        const session = await getServerSession(authOptions);
        if (!session?.user) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const userId = session.user.id;

        const [{ data: feedbackData, error: feedbackError }, blockedIds] = await Promise.all([
            supabaseAdmin
                .from('feedback')
                .select(`
                    *,
                    user:users(name),
                    votes:feedback_votes(user_id, vote_type),
                    replies:feedback_replies(*, user:users(name, image))
                `)
                .order('created_at', { ascending: false }),
            getBlockedUserIds(userId),
        ]);

        if (feedbackError) {
            console.error('Error fetching feedback:', feedbackError);
            return NextResponse.json({ error: 'Failed to fetch feedback' }, { status: 500 });
        }

        interface FeedbackVote {
            user_id: string;
            vote_type: 'up' | 'down';
        }

        interface FeedbackReply {
            id: string;
            user_id?: string;
            created_at: string;
            user: { name: string; image: string | null } | null;
        }

        interface FeedbackItemRaw {
            id: string;
            user_id?: string;
            category: string;
            message: string;
            status: string;
            created_at: string;
            user: { name: string } | null;
            votes: FeedbackVote[];
            replies: FeedbackReply[];
        }

        const enrichedFeedback = (feedbackData as unknown as FeedbackItemRaw[])
            .filter((item) => !item.user_id || !blockedIds.has(item.user_id))
            .map((item) => {
                let upvotes = 0;
                let downvotes = 0;
                let userVote: 'up' | 'down' | null = null;

                for (const v of item.votes || []) {
                    if (v.vote_type === 'up') upvotes++;
                    else if (v.vote_type === 'down') downvotes++;
                    if (v.user_id === userId) userVote = v.vote_type;
                }

                return {
                    ...item,
                    upvotes,
                    downvotes,
                    user_vote: userVote,
                    user_name: item.user?.name || 'Unknown User',
                    replies:
                        item.replies
                            ?.filter((r) => !r.user_id || !blockedIds.has(r.user_id))
                            .sort(
                                (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
                            ) || [],
                };
            });

        return NextResponse.json(enrichedFeedback);
    } catch (error) {
        console.error('Error in GET /api/feedback:', error);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
}

export async function DELETE(request: NextRequest) {
    try {
        const session = await getServerSession(authOptions);

        if (!session?.user) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const feedbackId = request.nextUrl.searchParams.get('id');

        if (!feedbackId) {
            return NextResponse.json({ error: 'Missing feedback id' }, { status: 400 });
        }

        // Verify user type and feedback ownership in parallel
        const [{ data: user, error: userError }, { data: feedback, error: feedbackError }] =
            await Promise.all([
                supabaseAdmin
                    .from('users')
                    .select('user_type')
                    .eq('id', session.user.id)
                    .single(),
                supabaseAdmin
                    .from('feedback')
                    .select('user_id')
                    .eq('id', feedbackId)
                    .single(),
            ]);

        if (userError) {
            console.error('Error verifying user type:', userError);
            return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
        }

        if (feedbackError) {
            console.error('Error verifying feedback ownership:', feedbackError);
            return NextResponse.json({ error: 'Feedback not found' }, { status: 404 });
        }

        const isAdmin = user?.user_type === 'admin';
        const isCreator = feedback?.user_id === session.user.id;

        if (!isAdmin && !isCreator) {
            return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
        }

        const { error: deleteError } = await supabaseAdmin
            .from('feedback')
            .delete()
            .eq('id', feedbackId);

        if (deleteError) {
            console.error('Error deleting feedback:', deleteError);
            return NextResponse.json({ error: 'Failed to delete feedback' }, { status: 500 });
        }

        return NextResponse.json({ success: true });
    } catch (error) {
        console.error('Error in DELETE /api/feedback:', error);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
}
