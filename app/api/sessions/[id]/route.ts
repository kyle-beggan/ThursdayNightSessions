import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { hasValidPhone, isTwilioConfigured, sendBulkSMS } from '@/lib/twilio';
import {
    getSessionEligibleRecipients,
    isPushConfigured,
    sendPushToUsers,
} from '@/lib/push';

export async function GET(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const { id } = await params;

        if (!id) {
            return NextResponse.json({ error: 'Session ID is required' }, { status: 400 });
        }

        const { data: session, error } = await supabaseAdmin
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
            .eq('id', id)
            .single();

        if (error) {
            console.error('Error fetching session:', error);
            return NextResponse.json({ error: 'Failed to fetch session' }, { status: 500 });
        }

        const transformedSession = {
            ...session,
            commitments:
                session.commitments?.map(
                    (
                        c: {
                            user?: { capabilities?: { capability: unknown }[] };
                            capabilities?: { capability: unknown }[];
                        } & Record<string, unknown>
                    ) => ({
                        ...c,
                        user: {
                            ...c.user,
                            capabilities: c.user?.capabilities?.map((uc) => uc.capability) || [],
                        },
                        capabilities: c.capabilities?.map((cc) => cc.capability) || [],
                    })
                ) || [],
            visibility:
                session.visibility?.map((v: { user_id: string }) => ({
                    user_id: v.user_id,
                })) || [],
        };

        return NextResponse.json(transformedSession);
    } catch (error) {
        console.error('Error in GET /api/sessions/[id]:', error);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
}

export async function DELETE(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const session = await getServerSession(authOptions);

        if (!session?.user || session.user.userType !== 'admin') {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
        }

        const { id } = await params;

        if (!id) {
            return NextResponse.json({ error: 'Session ID is required' }, { status: 400 });
        }

        let message: string | undefined;
        try {
            const body = await request.json();
            message = body?.message;
        } catch {
            // body is optional/empty
        }

        const { data: sessionData, error: sessionFetchError } = await supabaseAdmin
            .from('sessions')
            .select(`
                *,
                session_commitments (
                    status,
                    user_id,
                    users (
                        name,
                        phone
                    )
                )
            `)
            .eq('id', id)
            .single();

        if (sessionFetchError) {
            console.error('Error fetching session details before deletion:', sessionFetchError);
            return NextResponse.json({ error: 'Session not found' }, { status: 404 });
        }

        const { error } = await supabaseAdmin
            .from('sessions')
            .delete()
            .eq('id', id);

        if (error) {
            console.error('Error deleting session:', error);
            return NextResponse.json({ error: 'Failed to delete session' }, { status: 500 });
        }

        let sentCount = 0;
        let failCount = 0;
        let recipientsCount = 0;

        if (sessionData?.session_commitments) {
            interface CommitmentUser {
                name: string;
                phone: string | null;
            }
            interface Commitment {
                status: string | null;
                user_id: string;
                users: CommitmentUser | null;
            }

            const commitments = sessionData.session_commitments as unknown as Commitment[];
            const allRsvpdUserIds = [
                ...new Set(commitments.map((c) => c.user_id).filter(Boolean)),
            ];
            const smsRecipients = commitments
                .map((c) => c.users)
                .filter((u): u is { name: string; phone: string } => Boolean(u && hasValidPhone(u.phone)));

            recipientsCount = smsRecipients.length;

            const formattedDate = sessionData.date
                ? new Date(`${sessionData.date}T00:00:00`).toLocaleDateString('en-US', {
                      weekday: 'short',
                      month: 'short',
                      day: 'numeric',
                  })
                : null;

            const pushTitle = formattedDate
                ? `Session Cancelled • ${formattedDate}`
                : 'Session Cancelled';
            const rawPushBody =
                message?.trim() ||
                (formattedDate
                    ? `The Thursday Night Session on ${formattedDate} has been cancelled.`
                    : 'A Thursday Night Session you RSVP’d to has been cancelled.');
            const pushBody =
                rawPushBody.length > 180 ? `${rawPushBody.slice(0, 177)}...` : rawPushBody;

            await Promise.all([
                message && smsRecipients.length > 0 && isTwilioConfigured()
                    ? sendBulkSMS(smsRecipients, message, '[SMS Cancellation]').then((result) => {
                          sentCount = result.sentCount;
                          failCount = result.failCount;
                      })
                    : Promise.resolve(),
                allRsvpdUserIds.length > 0 && isPushConfigured()
                    ? sendPushToUsers(allRsvpdUserIds, {
                          title: pushTitle,
                          body: pushBody,
                          url: '/dashboard',
                          type: 'cancellation',
                      })
                    : Promise.resolve(),
            ]);
        }

        return NextResponse.json({ success: true, sentCount, failCount, totalRecipients: recipientsCount });
    } catch (error) {
        console.error('Error in DELETE /api/sessions/[id]:', error);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
}

export async function PATCH(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const session = await getServerSession(authOptions);

        if (!session?.user) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const { id } = await params;
        if (!id) {
            return NextResponse.json({ error: 'Session ID is required' }, { status: 400 });
        }

        const body = await request.json();
        const { date, start_time, end_time, songs, is_public, visible_user_ids } = body;

        // 1. Update all scalar session fields in a single round-trip
        const sessionUpdates: Record<string, unknown> = {};
        if (date !== undefined) sessionUpdates.date = date;
        if (start_time !== undefined) sessionUpdates.start_time = start_time;
        if (end_time !== undefined) sessionUpdates.end_time = end_time;
        if (is_public !== undefined) sessionUpdates.is_public = is_public;

        if (Object.keys(sessionUpdates).length > 0) {
            const { error: sessionError } = await supabaseAdmin
                .from('sessions')
                .update(sessionUpdates)
                .eq('id', id);

            if (sessionError) {
                console.error('Error updating session:', sessionError);
                return NextResponse.json({ error: 'Failed to update session' }, { status: 500 });
            }
        }

        // 2. Update songs and visibility in parallel
        const tasks: Promise<NextResponse | null>[] = [];
        let newlyAddedSongNames: string[] = [];

        if (songs) {
            // Capture existing song names before replacing so we know what was newly added
            const { data: existingSessionSongs } = await supabaseAdmin
                .from('session_songs')
                .select('song_name')
                .eq('session_id', id);

            const previousNames = new Set(
                (existingSessionSongs || []).map((s) => String(s.song_name || '').trim().toLowerCase())
            );
            newlyAddedSongNames = (songs as { song_name: string }[])
                .map((s) => String(s.song_name || '').trim())
                .filter((name) => name && !previousNames.has(name.toLowerCase()));

            tasks.push(
                (async () => {
                    const { error: deleteError } = await supabaseAdmin
                        .from('session_songs')
                        .delete()
                        .eq('session_id', id);

                    if (deleteError) {
                        console.error('Error deleting old session songs:', deleteError);
                        return NextResponse.json({ error: 'Failed to update session songs' }, { status: 500 });
                    }

                    if (songs.length > 0) {
                        const songsToInsert = songs.map(
                            (song: { song_name: string; song_url?: string }, index: number) => ({
                                session_id: id,
                                song_name: song.song_name,
                                song_url: song.song_url || null,
                                order: index,
                            })
                        );

                        const { error: insertError } = await supabaseAdmin
                            .from('session_songs')
                            .insert(songsToInsert);

                        if (insertError) {
                            console.error('Error inserting new session songs:', insertError);
                            return NextResponse.json({ error: 'Failed to update session songs' }, { status: 500 });
                        }
                    }
                    return null;
                })()
            );
        }

        if (visible_user_ids) {
            tasks.push(
                (async () => {
                    await supabaseAdmin.from('session_visibility').delete().eq('session_id', id);

                    if (is_public === false && visible_user_ids.length > 0) {
                        const inserts = visible_user_ids.map((uid: string) => ({
                            session_id: id,
                            user_id: uid,
                        }));

                        const { error: visError } = await supabaseAdmin
                            .from('session_visibility')
                            .insert(inserts);

                        if (visError) console.error('Error updating session visibility:', visError);
                    }
                    return null;
                })()
            );
        }

        if (tasks.length > 0) {
            const results = await Promise.all(tasks);
            const errorResponse = results.find((r) => r !== null);
            if (errorResponse) return errorResponse;
        }

        // Notify bandmates when new songs are added to an upcoming session's setlist
        if (newlyAddedSongNames.length > 0 && isPushConfigured()) {
            const editorName = session.user.name || 'A bandmate';
            const addedNames = [...new Set(newlyAddedSongNames)];
            void (async () => {
                try {
                    const { recipientIds, formattedDate, sessionDate } =
                        await getSessionEligibleRecipients(id, session.user.id);
                    const todayStr = new Date().toISOString().split('T')[0];
                    if (sessionDate && sessionDate < todayStr) return;
                    if (recipientIds.length === 0) return;

                    const bodyText =
                        addedNames.length === 1
                            ? `Added "${addedNames[0]}" to the setlist`
                            : `Added ${addedNames.length} songs to the setlist: ${addedNames
                                  .slice(0, 3)
                                  .join(', ')}${addedNames.length > 3 ? '...' : ''}`;

                    await sendPushToUsers(recipientIds, {
                        title: formattedDate
                            ? `Setlist Updated • ${formattedDate}`
                            : 'Setlist Updated',
                        subtitle: editorName,
                        body: bodyText,
                        url: `/dashboard?session=${id}&tab=details`,
                        type: 'setlist',
                        sessionId: id,
                    });
                } catch (pushErr) {
                    console.error('[Push] Failed to dispatch setlist push:', pushErr);
                }
            })();
        }

        return NextResponse.json({ success: true });
    } catch (error) {
        console.error('Error in PATCH /api/sessions/[id]:', error);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
}
