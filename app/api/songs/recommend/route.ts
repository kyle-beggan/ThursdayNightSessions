import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import OpenAI from 'openai';

let openaiInstance: OpenAI | null = null;
function getOpenAI(): OpenAI | null {
    if (!process.env.OPENAI_API_KEY) return null;
    if (!openaiInstance) {
        openaiInstance = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
    }
    return openaiInstance;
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
            { error: 'Server configuration error: Missing OpenAI API Key (Did you restart the server?)' },
            { status: 500 }
        );
    }

    try {
        const body = await request.json();
        const { capabilities } = body;

        if (!capabilities || !Array.isArray(capabilities) || capabilities.length === 0) {
            return NextResponse.json({ error: 'No capabilities provided' }, { status: 400 });
        }

        const prompt = `
            Recommend 5 popular songs that feature prominently the following instruments/capabilities: ${capabilities.join(', ')}.
            The songs should be well-known and suitable for a jam session.
            
            Return the response ONLY as a valid JSON array of objects. Do not include any markdown formatting or code blocks.
            Each object should have the following properties:
            - title: string
            - artist: string
            - key: string (e.g. "Am", "G Major")
            - tempo: string (e.g. "120 BPM")
            - youtubeUrl: string (a valid search URL like "https://www.youtube.com/results?search_query=song+title+artist")
        `;

        const completion = await openai.chat.completions.create({
            messages: [{ role: 'user', content: prompt }],
            model: 'gpt-3.5-turbo',
        });

        const content = completion.choices[0].message.content;

        if (!content) {
            return NextResponse.json({ error: 'Failed to generate recommendations' }, { status: 500 });
        }

        const jsonString = content.replace(/```json/g, '').replace(/```/g, '').trim();

        try {
            const recommendations = JSON.parse(jsonString);
            return NextResponse.json(recommendations);
        } catch (parseError) {
            console.error('JSON Parse Error:', parseError, 'Content:', content);
            return NextResponse.json({ error: 'Failed to parse AI response' }, { status: 500 });
        }
    } catch (error: unknown) {
        console.error('Error in POST /api/songs/recommend:', error);

        const err = error as { status?: number; message?: string };

        if (err?.status === 429) {
            return NextResponse.json(
                { error: 'This feature costs actual money. Need to add credits to OpenAI account for this to work.' },
                { status: 429 }
            );
        }

        return NextResponse.json({ error: err?.message || 'Internal server error' }, { status: 500 });
    }
}
