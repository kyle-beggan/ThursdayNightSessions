import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { getToken } from 'next-auth/jwt';

export async function proxy(req: NextRequest) {
    const { pathname } = req.nextUrl;
    const host = req.headers.get('host') || '';
    const isBaseDomain = host === 'sleepyhollows.com' || host === 'www.sleepyhollows.com';

    // If on base domain and at root, show landing page
    if (isBaseDomain && pathname === '/') {
        return NextResponse.rewrite(new URL('/landing', req.url));
    }

    // Public paths that never need token verification
    const isUnconditionalPublicPath =
        pathname === '/landing' ||
        pathname === '/terms' ||
        pathname === '/privacy' ||
        pathname === '/sms-opt-in' ||
        pathname.startsWith('/api/auth') ||
        pathname === '/logo.png' ||
        pathname.startsWith('/_next');

    if (isUnconditionalPublicPath) {
        return NextResponse.next();
    }

    const token = await getToken({ req, secret: process.env.NEXTAUTH_SECRET });

    // Login path: redirect authenticated users to their destination
    if (pathname === '/login') {
        if (token) {
            if (token.status === 'pending') {
                return NextResponse.redirect(new URL('/pending', req.url));
            }
            if (!token.phone) {
                return NextResponse.redirect(new URL('/profile', req.url));
            }
            return NextResponse.redirect(new URL('/dashboard', req.url));
        }
        return NextResponse.next();
    }

    // Unauthenticated users -> redirect to login
    if (!token) {
        return NextResponse.redirect(new URL('/login', req.url));
    }

    const userStatus = token.status as string;

    // Approved / Admin users
    if (userStatus === 'approved' || userStatus === 'admin') {
        const hasPhone = !!token.phone;

        if (!hasPhone && pathname !== '/profile' && !pathname.startsWith('/api')) {
            return NextResponse.redirect(new URL('/profile', req.url));
        }

        if (pathname === '/pending') {
            return NextResponse.redirect(new URL('/dashboard', req.url));
        }
        return NextResponse.next();
    }

    // Pending / Rejected / Unknown status -> allow /pending only
    if (pathname === '/pending') {
        return NextResponse.next();
    }

    return NextResponse.redirect(new URL('/pending', req.url));
}

export const config = {
    matcher: [
        /*
         * Match all request paths except static assets, PWA manifest, well-known, and NextAuth routes
         */
        '/((?!api/auth|_next/static|_next/image|favicon\\.ico|logo\\.png|manifest\\.webmanifest|\\.well-known/|icons/|images/|downloads/).*)',
    ],
};
