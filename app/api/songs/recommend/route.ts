import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { supabaseAdmin } from '@/lib/supabase/admin';
import OpenAI from 'openai';

let openaiInstance: OpenAI | null = null;
function getOpenAI(): OpenAI | null {
    if (!process.env.OPENAI_API_KEY) return null;
    if (!openaiInstance) {
        openaiInstance = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
    }
    return openaiInstance;
}

interface RawSongRecommendation {
    title?: string;
    artist?: string;
    key?: string;
    tempo?: string | number;
    reason?: string;
}

export async function POST(request: NextRequest) {
    const session = await getServerSession(authOptions);
    if (!session?.user) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const openai = getOpenAI();
    if (!openai) {
        console.error('[API] Error: OPENAI_API_KEY is missing');
        return NextResponse.json(
            { error: 'OpenAI API key is not configured on the server.' },
            { status: 500 }
        );
    }

    try {
        const body = (await request.json()) as {
            capabilities?: string[];
            genre?: string;
            excludeTitles?: string[];
        };

        const capabilities = (body.capabilities || [])
            .map((c) => String(c).trim())
            .filter((c) => c && c.toLowerCase() !== 'hanging out');

        if (capabilities.length === 0) {
            return NextResponse.json({ error: 'Select at least one instrument.' }, { status: 400 });
        }

        const genre = body.genre && body.genre !== 'Any' ? String(body.genre).trim() : null;
        const clientExcludes = Array.isArray(body.excludeTitles)
            ? body.excludeTitles.map((t) => String(t).trim()).filter(Boolean)
            : [];

        // Exclude songs already in the library so recommendations are always fresh
        const { data: existingSongs } = await supabaseAdmin
            .from('songs')
            .select('title, artist')
            .limit(200);

        const existingList = (existingSongs || [])
            .map((s) => (s.artist ? `${s.title} - ${s.artist}` : String(s.title)))
            .filter(Boolean);

        const allExcludes = [...new Set([...existingList, ...clientExcludes])].slice(0, 150);

        const prompt = [
            `You are a bandleader helping an amateur/semi-pro jam band ("Thursday Night Sessions") pick 6 great cover songs to play live.`,
            `Available instruments/vocals covered for this lineup: ${capabilities.join(', ')}.`,
            genre ? `Preferred genre / vibe: ${genre}.` : 'Mix approachable, fun crowd-pleasing jam-session genres.',
            `Rules:`,
            `- Pick well-known, fun-to-play cover songs that sound awesome with ONLY or primarily these instruments (${capabilities.join(', ')}).`,
            `- Avoid songs that heavily rely on signature instruments NOT listed above (for example, do not suggest horn-heavy tracks unless brass/horns are listed, or piano-driven ballads unless keys/piano are listed).`,
            allExcludes.length > 0
                ? `- Do NOT suggest any of these songs already in our library or previously shown: ${allExcludes.join('; ')}.`
                : '',
            `Return a JSON object with a single key "songs" containing an array of 6 objects. Each object must have:`,
            `- "title": string (song title)`,
            `- "artist": string (original artist)`,
            `- "key": string (concise musical key, e.g. "Am", "G", "E Minor", "Bb")`,
            `- "tempo": string (numeric BPM only, e.g. "118")`,
            `- "reason": string (short 1-sentence note on why it fits this exact lineup)`,
        ]
            .filter(Boolean)
            .join('\n');

        const completion = await openai.chat.completions.create({
            model: 'gpt-4o-mini',
            response_format: { type: 'json_object' },
            temperature: 0.85,
            messages: [
                {
                    role: 'system',
                    content:
                        'You are an experienced jam-band musical director. Always return valid JSON matching the requested schema.',
                },
                { role: 'user', content: prompt },
            ],
        });

        const content = completion.choices[0]?.message?.content;
        if (!content) {
            return NextResponse.json({ error: 'Failed to generate recommendations.' }, { status: 500 });
        }

        const parsed = JSON.parse(content) as { songs?: RawSongRecommendation[] } | RawSongRecommendation[];
        const rawList = Array.isArray(parsed) ? parsed : parsed.songs || [];

        const normalized = rawList
            .filter((item) => item?.title && item?.artist)
            .map((item) => {
                const title = String(item.title).trim();
                const artist = String(item.artist).trim();
                const tempoDigits = String(item.tempo ?? '').replace(/[^\d]/g, '');
                return {
                    title,
                    artist,
                    key: String(item.key || '').trim(),
                    tempo: tempoDigits || String(item.tempo || '').trim(),
                    reason: String(item.reason || '').trim(),
                    youtubeUrl: `https://www.youtube.com/results?search_query=${encodeURIComponent(
                        `${title} ${artist}`
                    )}`,
                };
            });

        return NextResponse.json(normalized);
    } catch (error: unknown) {
        console.error('Error in POST /api/songs/recommend:', error);
        const err = error as { status?: number; code?: string; message?: string };

        if (err?.status === 429 || err?.code === 'insufficient_quota') {
            return NextResponse.json(
                {
                    error: 'OpenAI API quota reached. Check billing/credits at platform.openai.com to continue.',
                },
                { status: 429 }
            );
        }

        return NextResponse.json({ error: err?.message || 'Internal server error' }, { status: 500 });
    }
}
