import crypto from 'crypto';

export interface VerifiedSocialProfile {
    email: string;
    name: string;
    image: string | null;
}

interface AppleJwk extends crypto.JsonWebKey {
    kid?: string;
    alg?: string;
}

let cachedAppleKeys: { keys: AppleJwk[]; fetchedAt: number } | null = null;
const APPLE_KEYS_TTL_MS = 6 * 60 * 60 * 1000;

async function getApplePublicKeys(): Promise<AppleJwk[]> {
    if (cachedAppleKeys && Date.now() - cachedAppleKeys.fetchedAt < APPLE_KEYS_TTL_MS) {
        return cachedAppleKeys.keys;
    }

    const res = await fetch('https://appleid.apple.com/auth/keys', { cache: 'no-store' });
    if (!res.ok) {
        throw new Error('Failed to fetch Apple public keys');
    }
    const json = (await res.json()) as { keys: AppleJwk[] };
    cachedAppleKeys = { keys: json.keys || [], fetchedAt: Date.now() };
    return cachedAppleKeys.keys;
}

function base64UrlDecode(segment: string): Buffer {
    const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
    const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
    return Buffer.from(normalized + pad, 'base64');
}

export async function verifyGoogleIdToken(idToken: string): Promise<VerifiedSocialProfile> {
    const res = await fetch(
        `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`,
        { cache: 'no-store' }
    );

    if (!res.ok) {
        throw new Error('Invalid Google ID token');
    }

    const payload = (await res.json()) as {
        aud?: string;
        email?: string;
        email_verified?: string | boolean;
        name?: string;
        picture?: string;
        exp?: string;
    };

    const allowedClientIds = [
        process.env.GOOGLE_CLIENT_ID,
        process.env.GOOGLE_IOS_CLIENT_ID ||
            '1081484036232-7icfb3auuat1vu4mre7va883h74bgap9.apps.googleusercontent.com',
        process.env.GOOGLE_ANDROID_CLIENT_ID,
        '1081484036232-tddtehs7nrrpkmumdq2jelp6j2ugc550.apps.googleusercontent.com',
        '1081484036232-qijnhvh6ti8c40r1jcv9ipoj568gr1ie.apps.googleusercontent.com',
        process.env.NEXT_PUBLIC_GOOGLE_IOS_CLIENT_ID,
        process.env.NEXT_PUBLIC_GOOGLE_WEB_CLIENT_ID,
    ].filter(Boolean);

    if (allowedClientIds.length > 0 && (!payload.aud || !allowedClientIds.includes(payload.aud))) {
        throw new Error('Google token audience mismatch');
    }

    const isVerified = payload.email_verified === true || payload.email_verified === 'true';
    if (!payload.email || !isVerified) {
        throw new Error('Google account email is not verified');
    }

    if (payload.exp && Number(payload.exp) * 1000 < Date.now()) {
        throw new Error('Google ID token expired');
    }

    return {
        email: payload.email,
        name: payload.name || payload.email.split('@')[0],
        image: payload.picture || null,
    };
}

export async function verifyAppleIdToken(
    idToken: string,
    fallbackName?: string
): Promise<VerifiedSocialProfile> {
    const parts = idToken.split('.');
    if (parts.length !== 3) {
        throw new Error('Malformed Apple identity token');
    }

    const [headerB64, payloadB64, signatureB64] = parts;
    const header = JSON.parse(base64UrlDecode(headerB64).toString('utf8')) as {
        kid?: string;
        alg?: string;
    };
    const payload = JSON.parse(base64UrlDecode(payloadB64).toString('utf8')) as {
        iss?: string;
        aud?: string;
        exp?: number;
        email?: string;
    };

    if (payload.iss !== 'https://appleid.apple.com') {
        throw new Error('Invalid Apple token issuer');
    }

    if (!payload.exp || payload.exp * 1000 < Date.now()) {
        throw new Error('Apple identity token expired');
    }

    const allowedAudiences = [
        process.env.APPLE_ID,
        process.env.APPLE_BUNDLE_ID || 'com.sleepyhollows.tns',
    ].filter(Boolean);

    if (!payload.aud || !allowedAudiences.includes(payload.aud)) {
        throw new Error('Apple token audience mismatch');
    }

    const keys = await getApplePublicKeys();
    const matchingKey = keys.find((k) => k.kid === header.kid);
    if (!matchingKey) {
        throw new Error('Apple signing key not found');
    }

    const publicKey = crypto.createPublicKey({ key: matchingKey, format: 'jwk' });
    const signingInput = Buffer.from(`${headerB64}.${payloadB64}`, 'utf8');
    const signature = base64UrlDecode(signatureB64);

    const isValid = crypto.verify('RSA-SHA256', signingInput, publicKey, signature);
    if (!isValid) {
        throw new Error('Invalid Apple identity token signature');
    }

    if (!payload.email) {
        throw new Error('Apple token does not include an email address');
    }

    const cleanName = fallbackName?.trim() || payload.email.split('@')[0];

    return {
        email: payload.email,
        name: cleanName,
        image: null,
    };
}
