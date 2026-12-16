import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { supabaseAdmin } from '@/lib/supabase/admin';

export async function GET() {
    try {
        const session = await getServerSession(authOptions);
        const userId = session?.user?.id;

        // Batch 1: Fetch user metadata, read receipts, and sessions in parallel
        const [userResult, receiptsResult, sessionsResult] = await Promise.all([
            userId
                ? supabaseAdmin
                    .from('users')
                    .select('last_sign_in_at, user_type')
                    .eq('id', userId)
                    .single()
                : Promise.resolve({ data: null }),
            userId
                ? supabaseAdmin
                    .from('chat_read_receipts')
                    .select('session_id, last_read_at')
                    .eq('user_id', userId)
                    .not('session_id', 'is', null)
                : Promise.resolve({ data: null }),
            supabaseAdmin
                .from('sessions')
                .select(`
                    *,
                    songs:session_songs(*),
                    commitments:session_commitments(
                      *,
                      user:users(
                        id,
                        name,
                        email,
                        capabilities:user_capabilities(
                          capability:capabilities(*)
                        )
                      ),
                      capabilities:session_commitment_capabilities(
                         capability:capabilities(*)
                      )
                    ),
                    recordings:session_recordings(*),
                    photos:session_photos(*),
                    visibility:session_visibility(user_id)
                `)
                .order('date', { ascending: true }),
        ]);

        const { data: sessions, error } = sessionsResult;
        if (error) {
            console.error('Error fetching sessions:', error);
            return NextResponse.json({ error: 'Failed to fetch sessions' }, { status: 500 });
        }

        const lastSignInAt: string | null = userResult.data?.last_sign_in_at ?? null;
        const currentUserType: string | null = userResult.data?.user_type ?? null;
        const isAdmin = currentUserType === 'admin' || session?.user?.userType === 'admin';

        const readReceipts: Record<string, string> = {};
        if (receiptsResult.data) {
            for (const r of receiptsResult.data as { session_id: string; last_read_at: string }[]) {
                readReceipts[r.session_id] = r.last_read_at;
            }
        }

        // Filter sessions based on visibility
        const filteredSessions = (sessions || []).filter((sessionItem) => {
            if (isAdmin) return true;
            if (sessionItem.is_public) return true;
            if (!userId) return false;
            const allowedUserIds = sessionItem.visibility?.map((v: { user_id: string }) => v.user_id) || [];
            return allowedUserIds.includes(userId);
        });

        const sessionIds = filteredSessions.map((s) => s.id);
        const uniqueSongNames = [
            ...new Set(
                filteredSessions.flatMap((s) =>
                    (s.songs || []).map((ss: { song_name: string }) => ss.song_name)
                )
            ),
        ];

        // Compute per-session threshold timestamps and earliest lower bound for DB filtering
        const lastSignInMs = lastSignInAt ? new Date(lastSignInAt).getTime() : 0;
        const sessionThresholdMs: Record<string, number> = {};
        let minThresholdMs = Infinity;
        const shouldCountMessages =
            sessionIds.length > 0 && (Boolean(lastSignInAt) || Object.keys(readReceipts).length > 0);

        if (shouldCountMessages) {
            for (const sid of sessionIds) {
                const receiptMs = readReceipts[sid] ? new Date(readReceipts[sid]).getTime() : 0;
                const threshold = Math.max(lastSignInMs, receiptMs);
                sessionThresholdMs[sid] = threshold;
                if (threshold < minThresholdMs) {
                    minThresholdMs = threshold;
                }
            }
        }

        // Batch 2: Fetch recent chat messages (bounded by earliest threshold) & song metadata in parallel
        const [messagesResult, songsResult] = await Promise.all([
            shouldCountMessages
                ? (() => {
                    let msgQuery = supabaseAdmin
                        .from('chat_messages')
                        .select('session_id, user_id, created_at')
                        .in('session_id', sessionIds);
                    if (minThresholdMs > 0 && Number.isFinite(minThresholdMs)) {
                        msgQuery = msgQuery.gt('created_at', new Date(minThresholdMs).toISOString());
                    }
                    return msgQuery;
                })()
                : Promise.resolve({ data: null }),
            uniqueSongNames.length > 0
                ? supabaseAdmin
                    .from('songs')
                    .select(`
                        title,
                        artist,
                        song_capabilities (
                            capability:capabilities (
                                id,
                                name,
                                icon
                            )
                        )
                    `)
                    .in('title', uniqueSongNames)
                : Promise.resolve({ data: null }),
        ]);

        const newMessageCounts: Record<string, number> = {};
        if (messagesResult.data) {
            for (const msg of messagesResult.data as { session_id: string; user_id: string; created_at: string }[]) {
                if (userId && msg.user_id === userId) continue;
                const threshold = sessionThresholdMs[msg.session_id] ?? lastSignInMs;
                if (new Date(msg.created_at).getTime() > threshold) {
                    newMessageCounts[msg.session_id] = (newMessageCounts[msg.session_id] || 0) + 1;
                }
            }
        }

        const songDetailsMap: Record<string, { artist: string; capabilities: unknown[] }> = {};
        if (songsResult.data) {
            for (const s of songsResult.data) {
                songDetailsMap[s.title] = {
                    artist: s.artist,
                    capabilities:
                        s.song_capabilities?.map((sc: { capability: unknown }) => sc.capability) || [],
                };
            }
        }

        const transformedSessions = filteredSessions.map((sessionItem) => ({
            ...sessionItem,
            songs: sessionItem.songs?.map((s: Record<string, unknown>) => {
                const details = songDetailsMap[s.song_name as string];
                return {
                    ...s,
                    song_artist: details?.artist || null,
                    capabilities: details?.capabilities || [],
                };
            }),
            commitments:
                sessionItem.commitments?.map((c: Record<string, unknown>) => ({
                    ...c,
                    user: {
                        ...(c.user as Record<string, unknown>),
                        // eslint-disable-next-line @typescript-eslint/no-explicit-any
                        capabilities: (c.user as any)?.capabilities?.map((uc: Record<string, unknown>) => (uc as any).capability) || [],
                    },
                    // eslint-disable-next-line @typescript-eslint/no-explicit-any
                    capabilities: (c.capabilities as any[])?.map((cc: Record<string, unknown>) => (cc as any).capability) || [],
                })) || [],
            commitments_count: sessionItem.commitments?.length || 0,
            newMessageCount: newMessageCounts[sessionItem.id] || 0,
        }));

        return NextResponse.json(transformedSessions);
    } catch (error) {
        console.error('Error in GET /api/sessions:', error);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
}

export async function POST(request: NextRequest) {
    try {
        const session = await getServerSession(authOptions);
        const createdBy = session?.user?.id;

        if (!createdBy) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const body = await request.json();
        const { date, start_time, end_time, songs, is_public, visible_user_ids } = body;

        const insertPayload: Record<string, unknown> = {
            date,
            start_time: start_time || '19:30:00',
            end_time: end_time || '00:00:00',
            created_by: createdBy,
        };
        if (is_public !== undefined) {
            insertPayload.is_public = is_public;
        }

        const { data: newSession, error: sessionError } = await supabaseAdmin
            .from('sessions')
            .insert(insertPayload)
            .select()
            .single();

        if (sessionError) {
            console.error('Error creating session:', sessionError);
            return NextResponse.json({ error: 'Failed to create session' }, { status: 500 });
        }

        // Insert songs and visibility in parallel
        const followUps: PromiseLike<unknown>[] = [];

        if (songs && songs.length > 0) {
            const songsToInsert = songs.map((song: Record<string, unknown>, index: number) => ({
                session_id: newSession.id,
                song_name: song.song_name,
                song_url: song.song_url || null,
                order: index,
            }));
            followUps.push(
                supabaseAdmin
                    .from('session_songs')
                    .insert(songsToInsert)
                    .then(({ error: songsError }) => {
                        if (songsError) console.error('Error adding songs:', songsError);
                    })
            );
        }

        if (is_public === false && visible_user_ids && visible_user_ids.length > 0) {
            const inserts = visible_user_ids.map((uid: string) => ({
                session_id: newSession.id,
                user_id: uid,
            }));
            followUps.push(
                supabaseAdmin
                    .from('session_visibility')
                    .insert(inserts)
                    .then(({ error: visError }) => {
                        if (visError) console.error('Error creating session visibility:', visError);
                    })
            );
        }

        if (followUps.length > 0) {
            await Promise.all(followUps);
        }

        return NextResponse.json(newSession);
    } catch (error) {
        console.error('Error in POST /api/sessions:', error);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
}

export async function DELETE(request: NextRequest) {
    try {
        const session = await getServerSession(authOptions);

        if (!session?.user || session.user.userType !== 'admin') {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
        }

        const { searchParams } = new URL(request.url);
        const id = searchParams.get('id');

        if (!id) {
            return NextResponse.json({ error: 'Session ID is required' }, { status: 400 });
        }

        const { error } = await supabaseAdmin
            .from('sessions')
            .delete()
            .eq('id', id);

        if (error) {
            console.error('Error deleting session:', error);
            return NextResponse.json({ error: 'Failed to delete session' }, { status: 500 });
        }

        return NextResponse.json({ success: true });
    } catch (error) {
        console.error('Error in DELETE /api/sessions:', error);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
}
