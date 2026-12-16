import { NextResponse } from 'next/server';

// Public runtime config for native Capacitor social sign-in (avoids baking OAuth client IDs at Docker build time)
export async function GET() {
    return NextResponse.json({
        googleWebClientId:
            process.env.GOOGLE_CLIENT_ID || process.env.NEXT_PUBLIC_GOOGLE_WEB_CLIENT_ID || '',
        googleIosClientId:
            process.env.GOOGLE_IOS_CLIENT_ID ||
            process.env.NEXT_PUBLIC_GOOGLE_IOS_CLIENT_ID ||
            '1081484036232-7icfb3auuat1vu4mre7va883h74bgap9.apps.googleusercontent.com',
        appleClientId:
            process.env.APPLE_BUNDLE_ID ||
            process.env.NEXT_PUBLIC_APPLE_CLIENT_ID ||
            'com.sleepyhollows.tns',
    });
}
