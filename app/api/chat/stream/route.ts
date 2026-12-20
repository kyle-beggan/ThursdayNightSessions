import { NextRequest } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { getBlockedUserIds } from '@/lib/moderation';
import { subscribeToChat, type ChatStreamEvent } from '@/lib/chat-bus';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
        return new Response('Unauthorized', { status: 401 });
    }

    const userId = session.user.id;
    const { searchParams } = new URL(request.url);
    const sessionId = searchParams.get('sessionId') || null;

    // Enforce private-session visibility before subscribing
    if (sessionId) {
        const isAdmin = session.user.userType === 'admin';
        if (!isAdmin) {
            const { data: sessionMeta } = await supabaseAdmin
                .from('sessions')
                .select('is_public')
                .eq('id', sessionId)
                .single();

            if (!sessionMeta) {
                return new Response('Session not found', { status: 404 });
            }

            if (sessionMeta.is_public === false) {
                const { data: vis } = await supabaseAdmin
                    .from('session_visibility')
                    .select('user_id')
                    .eq('session_id', sessionId)
                    .eq('user_id', userId)
                    .maybeSingle();

                if (!vis) {
                    return new Response('Forbidden', { status: 403 });
                }
            }
        }
    }

    const blockedIds = await getBlockedUserIds(userId);
    const encoder = new TextEncoder();

    let cleanup = () => {};

    const stream = new ReadableStream<Uint8Array>({
        start(controller) {
            let closed = false;

            const safeEnqueue = (chunk: string) => {
                if (closed) return;
                try {
                    controller.enqueue(encoder.encode(chunk));
                } catch {
                    cleanup();
                }
            };

            const onEvent = (event: ChatStreamEvent) => {
                if (event.type === 'message' && blockedIds.has(event.message.user_id)) {
                    return;
                }
                safeEnqueue(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
            };

            const unsubscribe = subscribeToChat(sessionId, onEvent);

            // Periodic heartbeat keeps Nginx & mobile connections alive
            const heartbeat = setInterval(() => {
                safeEnqueue(`: ping ${Date.now()}\n\n`);
            }, 20_000);

            cleanup = () => {
                if (closed) return;
                closed = true;
                clearInterval(heartbeat);
                unsubscribe();
                try {
                    controller.close();
                } catch {
                    // Already closed
                }
            };

            request.signal.addEventListener('abort', cleanup);

            // Confirm connection immediately so EventSource.onopen fires without waiting
            safeEnqueue(`retry: 3000\n: connected\n\n`);
        },
        cancel() {
            cleanup();
        },
    });

    return new Response(stream, {
        headers: {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache, no-transform',
            Connection: 'keep-alive',
            'X-Accel-Buffering': 'no',
        },
    });
}
