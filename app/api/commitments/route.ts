import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { isPushConfigured, sendPushToUsers } from '@/lib/push';

function formatInstrumentList(names: string[]): string {
    if (names.length === 0) return '';
    if (names.length === 1) return names[0];
    if (names.length === 2) return `${names[0]} & ${names[1]}`;
    return `${names.slice(0, -1).join(', ')} & ${names[names.length - 1]}`;
}

export async function POST(request: NextRequest) {
    try {
        const session = await getServerSession(authOptions);

        if (!session?.user) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const body = await request.json();
        const { session_id, user_id, capability_ids, status } = body;

        // Verify the user is acting for themselves or is an admin
        if (user_id !== session.user.id && session.user.userType !== 'admin') {
            return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
        }

        const rsvpStatus: 'confirmed' | 'maybe' = status === 'maybe' ? 'maybe' : 'confirmed';

        // Check whether this is a new RSVP or an update to an existing one
        const { data: existingCommitment } = await supabaseAdmin
            .from('session_commitments')
            .select('id')
            .eq('session_id', session_id)
            .eq('user_id', user_id)
            .maybeSingle();

        const isUpdate = Boolean(existingCommitment);

        // 1. Upsert commitment (Create or Update)
        const { data: commitment, error: commitmentError } = await supabaseAdmin
            .from('session_commitments')
            .upsert({
                session_id,
                user_id,
                status: rsvpStatus,
            }, { onConflict: 'session_id,user_id' })
            .select()
            .single();

        if (commitmentError) {
            console.error('Error creating/updating commitment:', commitmentError);
            return NextResponse.json({ error: 'Failed to save commitment' }, { status: 500 });
        }

        // 2. Clear existing capabilities for this commitment (to ensure clean slate for update)
        const { error: deleteError } = await supabaseAdmin
            .from('session_commitment_capabilities')
            .delete()
            .eq('session_commitment_id', commitment.id);

        if (deleteError) {
            console.error('Error clearing capabilities:', deleteError);
        }

        // 3. Insert capabilities if provided
        const capIds: string[] = Array.isArray(capability_ids) ? capability_ids : [];
        if (capIds.length > 0) {
            const capabilitiesToInsert = capIds.map((capId: string) => ({
                session_commitment_id: commitment.id,
                capability_id: capId,
            }));

            const { error: capabilitiesError } = await supabaseAdmin
                .from('session_commitment_capabilities')
                .insert(capabilitiesToInsert);

            if (capabilitiesError) {
                console.error('Error inserting commitment capabilities:', capabilitiesError);
                return NextResponse.json({ error: 'Failed to save capabilities' }, { status: 500 });
            }
        }

        // 4. Fire-and-forget iOS + Android push notification to eligible bandmates
        if (isPushConfigured()) {
            void (async () => {
                try {
                    const [
                        { data: playerRow },
                        { data: sessionMeta },
                        { data: capabilityRows },
                        { data: approvedUsers },
                        { data: visibilityRows },
                        { data: existingCommitments },
                    ] = await Promise.all([
                        supabaseAdmin
                            .from('users')
                            .select('name')
                            .eq('id', user_id)
                            .maybeSingle(),
                        supabaseAdmin
                            .from('sessions')
                            .select('date, is_public')
                            .eq('id', session_id)
                            .maybeSingle(),
                        capIds.length > 0
                            ? supabaseAdmin
                                  .from('capabilities')
                                  .select('name')
                                  .in('id', capIds)
                            : Promise.resolve({ data: [] as { name: string }[] }),
                        supabaseAdmin
                            .from('users')
                            .select('id, user_type')
                            .eq('status', 'approved'),
                        supabaseAdmin
                            .from('session_visibility')
                            .select('user_id')
                            .eq('session_id', session_id),
                        supabaseAdmin
                            .from('session_commitments')
                            .select('user_id')
                            .eq('session_id', session_id),
                    ]);

                    const playerName =
                        (playerRow?.name as string | undefined) ||
                        (user_id === session.user.id ? session.user.name : null) ||
                        'A bandmate';

                    const formattedDate = sessionMeta?.date
                        ? new Date(`${sessionMeta.date}T00:00:00`).toLocaleDateString('en-US', {
                              weekday: 'short',
                              month: 'short',
                              day: 'numeric',
                          })
                        : null;

                    const title = formattedDate
                        ? `Session RSVP • ${formattedDate}`
                        : 'Session RSVP';

                    const instrumentNames = ((capabilityRows || []) as { name: string }[])
                        .map((c) => c.name)
                        .filter(Boolean);
                    const instrumentsText = formatInstrumentList(instrumentNames);

                    const statusLabel = rsvpStatus === 'maybe' ? 'Maybe' : 'Confirmed';
                    const bodyText = isUpdate
                        ? instrumentsText
                            ? `Updated RSVP (${statusLabel}) on ${instrumentsText}`
                            : `Updated RSVP to ${statusLabel}`
                        : instrumentsText
                          ? `${statusLabel} on ${instrumentsText}`
                          : `${statusLabel} for this session`;

                    let recipientIds: string[] = [];
                    if (sessionMeta?.is_public === false) {
                        const allowedSet = new Set<string>();
                        for (const v of visibilityRows || []) allowedSet.add(v.user_id as string);
                        for (const c of existingCommitments || []) allowedSet.add(c.user_id as string);
                        for (const u of approvedUsers || []) {
                            if (u.user_type === 'admin') allowedSet.add(u.id as string);
                        }
                        allowedSet.delete(user_id);
                        recipientIds = [...allowedSet];
                    } else {
                        const allSet = new Set<string>();
                        for (const u of approvedUsers || []) allSet.add(u.id as string);
                        for (const c of existingCommitments || []) allSet.add(c.user_id as string);
                        allSet.delete(user_id);
                        recipientIds = [...allSet];
                    }

                    if (recipientIds.length > 0) {
                        const noticeText = `${playerName} — ${bodyText}`;
                        const deepLinkParams = new URLSearchParams({
                            session: session_id,
                            tab: 'details',
                            rsvpUser: user_id,
                            notice: noticeText,
                        });
                        await sendPushToUsers(recipientIds, {
                            title,
                            subtitle: playerName,
                            body: bodyText,
                            url: `/dashboard?${deepLinkParams.toString()}`,
                            type: 'rsvp',
                            sessionId: session_id,
                            highlightUserId: user_id,
                            notice: noticeText,
                        });
                    }
                } catch (pushErr) {
                    console.error('[Push] Failed to dispatch RSVP push:', pushErr);
                }
            })();
        }

        return NextResponse.json(commitment);
    } catch (error) {
        console.error('Error in POST /api/commitments:', error);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
}


export async function DELETE(request: NextRequest) {
    try {
        const session = await getServerSession(authOptions);

        if (!session?.user) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const body = await request.json();
        const { session_id, user_id } = body;

        // Verify the user is acting for themselves or is an admin
        if (user_id !== session.user.id && session.user.userType !== 'admin') {
            return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
        }

        const { error } = await supabaseAdmin
            .from('session_commitments')
            .delete()
            .eq('session_id', session_id)
            .eq('user_id', user_id);

        if (error) {
            console.error('Error deleting commitment:', error);
            return NextResponse.json({ error: 'Failed to delete commitment' }, { status: 500 });
        }

        return NextResponse.json({ success: true });
    } catch (error) {
        console.error('Error in DELETE /api/commitments:', error);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
}
