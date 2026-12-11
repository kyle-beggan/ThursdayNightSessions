import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { supabaseAdmin } from '@/lib/supabase/admin';

export async function GET(request: NextRequest) {
    try {
        const { searchParams } = new URL(request.url);
        const search = searchParams.get('search');
        const availableOnly = searchParams.get('available_only') === 'true';

        const buildSongsQuery = (excludeNames?: string[]) => {
            let q = supabaseAdmin
                .from('songs')
                .select(`
                    *,
                    song_capabilities (
                        capability:capabilities (
                            id,
                            name,
                            icon
                        )
                    ),
                    users (
                        name,
                        image
                    )
                `)
                .order('title', { ascending: true });

            if (excludeNames && excludeNames.length > 0) {
                q = q.not('title', 'in', `(${excludeNames.map((name) => `"${name}"`).join(',')})`);
            }
            if (search) {
                q = q.or(`title.ilike.%${search}%,artist.ilike.%${search}%`);
            }
            return q;
        };

        // Run all independent queries in parallel (if !availableOnly, songs runs in the same batch too)
        const [
            session,
            { data: usedSongs },
            { data: allVotes },
            { data: sessionsWithRecordings },
            { data: allComments },
            initialSongsResult,
        ] = await Promise.all([
            getServerSession(authOptions),
            supabaseAdmin
                .from('session_songs')
                .select(`
                    song_name,
                    session_id,
                    session:sessions (
                        date
                    )
                `),
            supabaseAdmin.from('song_votes').select('song_id, user_id'),
            supabaseAdmin.from('session_recordings').select('session_id'),
            supabaseAdmin.from('song_comments').select('song_id'),
            availableOnly ? Promise.resolve(null) : buildSongsQuery(),
        ]);

        const sessionIdsWithRecordings = new Set(sessionsWithRecordings?.map((r) => r.session_id) || []);
        const songSessionMap = new Map<string, { date: string; id: string }>();
        const recordedSongNames = new Set<string>();
        const usedSongNames: string[] = [];

        for (const item of (usedSongs || []) as {
            song_name: string | null;
            session_id: string;
            session: { date: string | null }[] | { date: string | null } | null;
        }[]) {
            if (item.song_name) {
                usedSongNames.push(item.song_name);
                if (sessionIdsWithRecordings.has(item.session_id)) {
                    recordedSongNames.add(item.song_name);
                }
                const sess = Array.isArray(item.session) ? item.session[0] : item.session;
                if (sess?.date) {
                    songSessionMap.set(item.song_name, {
                        date: sess.date,
                        id: item.session_id,
                    });
                }
            }
        }

        let { data, error } = initialSongsResult ?? (await buildSongsQuery(usedSongNames));

        // Fallback if song_capabilities relation is missing
        if (error) {
            console.warn('Failed to fetch songs with capabilities, trying fallback:', error.message);
            let fallbackQuery = supabaseAdmin
                .from('songs')
                .select('*')
                .order('title', { ascending: true });

            if (availableOnly && usedSongNames.length > 0) {
                fallbackQuery = fallbackQuery.not(
                    'title',
                    'in',
                    `(${usedSongNames.map((name) => `"${name}"`).join(',')})`
                );
            }
            if (search) {
                fallbackQuery = fallbackQuery.or(`title.ilike.%${search}%,artist.ilike.%${search}%`);
            }

            const fallbackResult = await fallbackQuery;
            data = fallbackResult.data;
            error = fallbackResult.error;
        }

        if (error) {
            console.error('Error fetching songs:', error);
            return NextResponse.json({ error: 'Failed to fetch songs' }, { status: 500 });
        }

        // Single-pass aggregation for vote counts & current user's votes
        const currentUserId = session?.user?.id;
        const voteCounts: Record<string, number> = {};
        const userVotedSongIds = new Set<string>();

        for (const v of allVotes || []) {
            voteCounts[v.song_id] = (voteCounts[v.song_id] || 0) + 1;
            if (currentUserId && v.user_id === currentUserId) {
                userVotedSongIds.add(v.song_id);
            }
        }

        const commentCounts: Record<string, number> = {};
        for (const c of allComments || []) {
            commentCounts[c.song_id] = (commentCounts[c.song_id] || 0) + 1;
        }

        const enrichedData = (data || []).map((song) => {
            const sessionInfo = songSessionMap.get(song.title);
            const capabilities = song.song_capabilities?.map((sc: { capability: unknown }) => sc.capability) || [];
            // eslint-disable-next-line @typescript-eslint/no-unused-vars
            const { song_capabilities: _song_capabilities, users, ...songData } = song;
            const creator = Array.isArray(users) ? users[0] : users;

            return {
                ...songData,
                capabilities,
                creator,
                session_date: sessionInfo?.date || null,
                session_id: sessionInfo?.id || null,
                vote_count: voteCounts[song.id] || 0,
                comment_count: commentCounts[song.id] || 0,
                user_has_voted: userVotedSongIds.has(song.id),
                is_recorded: recordedSongNames.has(song.title),
            };
        });

        return NextResponse.json(enrichedData);
    } catch (error) {
        console.error('Error in GET /api/songs:', error);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
}

export async function POST(request: NextRequest) {
    try {
        const session = await getServerSession(authOptions);

        if (!session?.user) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const body = await request.json();
        const { title, artist, key, tempo, resource_url, capabilities } = body;

        if (!title) {
            return NextResponse.json({ error: 'Title is required' }, { status: 400 });
        }

        const { data, error } = await supabaseAdmin
            .from('songs')
            .insert({
                title,
                artist,
                key,
                tempo,
                resource_url,
                created_by: session.user.id,
                status: 'active',
            })
            .select()
            .single();

        if (error) {
            console.error('Error creating song:', error);
            return NextResponse.json({ error: 'Failed to create song' }, { status: 500 });
        }

        if (capabilities && capabilities.length > 0) {
            const capsToInsert = capabilities.map((capId: string) => ({
                song_id: data.id,
                capability_id: capId,
            }));

            const { error: insertError } = await supabaseAdmin
                .from('song_capabilities')
                .insert(capsToInsert);

            if (insertError) {
                console.error('Error inserting song capabilities:', insertError);
            }
        }

        return NextResponse.json(data);
    } catch (error) {
        console.error('Error in POST /api/songs:', error);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
}
