import { NextResponse, NextRequest } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { supabaseAdmin } from '@/lib/supabase/admin';

export async function GET(request: NextRequest) {
    try {
        const session = await getServerSession(authOptions);

        if (!session?.user) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const { searchParams } = new URL(request.url);
        const startDateParam = searchParams.get('startDate');
        const endDateParam = searchParams.get('endDate');

        const currentYear = new Date().getFullYear();

        const endDate = endDateParam ? new Date(endDateParam) : new Date(currentYear, 11, 31);
        endDate.setHours(23, 59, 59, 999);

        const startDate = startDateParam ? new Date(startDateParam) : new Date(currentYear, 0, 1);
        startDate.setHours(0, 0, 0, 0);

        const startIso = startDate.toISOString();
        const endIso = endDate.toISOString();

        // Execute all independent analytics queries in a single parallel batch
        const [
            { data: sessionsData, error: sessionsError },
            { data: users, error: usersError },
            { data: capabilitiesData, error: capError },
            { data: dateRangeData, error: dateRangeError },
            { data: songsData, error: songsError },
            { data: photosData, error: photosError },
            { count: recordingsCount, error: recordingsError },
        ] = await Promise.all([
            supabaseAdmin
                .from('sessions')
                .select(`
                    id,
                    date,
                    session_commitments (user_id, status)
                `)
                .gte('date', startIso)
                .lte('date', endIso)
                .order('date', { ascending: true }),
            supabaseAdmin
                .from('users')
                .select('id, name, status'),
            supabaseAdmin
                .from('user_capabilities')
                .select('capabilities (name)'),
            supabaseAdmin
                .from('sessions')
                .select('date')
                .order('date', { ascending: true }),
            supabaseAdmin
                .from('songs')
                .select('key, created_by'),
            supabaseAdmin
                .from('session_photos')
                .select('user_id'),
            supabaseAdmin
                .from('session_recordings')
                .select('*', { count: 'exact', head: true }),
        ]);

        if (sessionsError) throw sessionsError;
        if (usersError) throw usersError;
        if (capError) throw capError;
        if (songsError) console.error('Error fetching songs stats:', songsError);
        if (photosError) console.error('Error fetching photos stats:', photosError);
        if (recordingsError) console.error('Error fetching recordings count:', recordingsError);

        // User map & active user count from single query
        const userMap = new Map<string, string>();
        let activeUsers = 0;
        for (const u of users || []) {
            userMap.set(u.id, u.name);
            if (u.status === 'approved') activeUsers++;
        }

        // Attendance history, member attendance, and maybe attendance from single sessions query
        const confirmedCounts: Record<string, number> = {};
        const maybeCounts: Record<string, number> = {};
        const todayDateString = new Date().toISOString().split('T')[0];
        let pastSessionCount = 0;
        let pastTotalAttendance = 0;

        const attendanceHistory = (sessionsData || []).map((s) => {
            let confirmedCount = 0;
            const commitments = (s.session_commitments || []) as { user_id: string; status: string | null }[];
            for (const c of commitments) {
                const name = userMap.get(c.user_id) || 'Unknown';
                if (!c.status || c.status === 'confirmed') {
                    confirmedCount++;
                    confirmedCounts[name] = (confirmedCounts[name] || 0) + 1;
                } else if (c.status === 'maybe') {
                    maybeCounts[name] = (maybeCounts[name] || 0) + 1;
                }
            }

            if (s.date && s.date.split('T')[0] < todayDateString) {
                pastSessionCount++;
                pastTotalAttendance += confirmedCount;
            }

            return {
                date: s.date,
                attendees: confirmedCount,
            };
        });

        const avgAttendance = pastSessionCount > 0
            ? Math.round((pastTotalAttendance / pastSessionCount) * 10) / 10
            : 0;

        const memberAttendance = Object.entries(confirmedCounts)
            .map(([name, count]) => ({ name, count }))
            .sort((a, b) => b.count - a.count)
            .slice(0, 10);

        const maybeAttendance = Object.entries(maybeCounts)
            .map(([name, count]) => ({ name, count }))
            .sort((a, b) => b.count - a.count)
            .slice(0, 10);

        // Capabilities distribution
        const capCounts: Record<string, number> = {};
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        for (const item of (capabilitiesData || []) as any[]) {
            const name = item.capabilities?.name;
            if (name) {
                capCounts[name] = (capCounts[name] || 0) + 1;
            }
        }
        const instrumentDistribution = Object.entries(capCounts)
            .map(([name, count]) => ({ name, count }))
            .sort((a, b) => b.count - a.count);

        // Global date range
        let allTimeStart = new Date(currentYear, 0, 1).toISOString();
        let allTimeEnd = new Date(currentYear, 11, 31).toISOString();
        let nextSessionDate: string | null = null;

        if (!dateRangeError && dateRangeData && dateRangeData.length > 0) {
            allTimeStart = dateRangeData[0].date;
            allTimeEnd = dateRangeData[dateRangeData.length - 1].date;
            const currentIsoToday = new Date().toISOString();
            const upcoming = dateRangeData.find((d) => d.date >= currentIsoToday);
            nextSessionDate = upcoming ? upcoming.date : currentIsoToday;
        }

        // Songs stats
        const totalSongs = songsData?.length || 0;
        const keyCounts: Record<string, number> = {};
        const adderCounts: Record<string, number> = {};

        for (const s of songsData || []) {
            if (s.key) {
                const key = s.key.trim();
                keyCounts[key] = (keyCounts[key] || 0) + 1;
            }
            if (s.created_by) {
                const name = userMap.get(s.created_by) || 'Unknown';
                adderCounts[name] = (adderCounts[name] || 0) + 1;
            }
        }

        const songKeyDistribution = Object.entries(keyCounts)
            .map(([name, count]) => ({ name, count }))
            .sort((a, b) => b.count - a.count)
            .slice(0, 5);

        const topSongAdders = Object.entries(adderCounts)
            .map(([name, count]) => ({ name, count }))
            .sort((a, b) => b.count - a.count)
            .slice(0, 3);

        // Photos by player
        const photoCounts: Record<string, number> = {};
        for (const p of photosData || []) {
            const name = userMap.get(p.user_id) || 'Unknown';
            photoCounts[name] = (photoCounts[name] || 0) + 1;
        }
        const photosByPlayer = Object.entries(photoCounts)
            .map(([name, count]) => ({ name, count }))
            .sort((a, b) => b.count - a.count)
            .slice(0, 10);

        return NextResponse.json({
            stats: {
                totalSessions: sessionsData?.length || 0,
                activeUsers,
                avgAttendance,
                totalSongs,
                totalRecordings: recordingsCount || 0,
            },
            charts: {
                attendanceHistory,
                memberAttendance,
                maybeAttendance,
                instrumentDistribution,
                songKeyDistribution,
                photosByPlayer,
                topSongAdders,
            },
            meta: {
                allTime: {
                    start: allTimeStart,
                    end: allTimeEnd,
                    nextSession: nextSessionDate,
                },
            },
        });
    } catch (error) {
        console.error('Error in GET /api/analytics:', error);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
}
