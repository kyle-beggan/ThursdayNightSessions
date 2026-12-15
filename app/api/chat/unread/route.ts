import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { getUsersUnreadSummaries } from '@/lib/push';

export async function GET() {
    try {
        const session = await getServerSession(authOptions);

        if (!session?.user?.id) {
            return NextResponse.json({ count: 0, sessionCount: 0, totalCount: 0 });
        }

        const summaries = await getUsersUnreadSummaries([session.user.id]);
        const summary = summaries[session.user.id] || {
            globalCount: 0,
            sessionCount: 0,
            totalCount: 0,
        };

        return NextResponse.json({
            count: summary.globalCount,
            sessionCount: summary.sessionCount,
            totalCount: summary.totalCount,
        });
    } catch (error) {
        console.error('Error in GET /api/chat/unread:', error);
        return NextResponse.json({ count: 0, sessionCount: 0, totalCount: 0 });
    }
}
