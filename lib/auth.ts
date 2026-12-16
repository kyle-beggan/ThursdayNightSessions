import crypto from 'crypto';
import type { NextAuthOptions } from 'next-auth';
import GoogleProvider from 'next-auth/providers/google';
import FacebookProvider from 'next-auth/providers/facebook';
import AppleProvider from 'next-auth/providers/apple';
import CredentialsProvider from 'next-auth/providers/credentials';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { verifyAppleIdToken, verifyGoogleIdToken } from '@/lib/social-token';

async function ensureSupabaseUser(params: {
    email: string;
    name?: string | null;
    image?: string | null;
    preserveExistingName?: boolean;
    autoApprove?: boolean;
    defaultPhone?: string;
}): Promise<string | null> {
    const { email, name, image, preserveExistingName, autoApprove, defaultPhone } = params;
    const {
        data: { users },
    } = await supabaseAdmin.auth.admin.listUsers();
    const existingUser = users?.find((u) => u.email === email);

    let supabaseUserId: string;

    if (!existingUser) {
        const { data: newAuthUser, error: createError } = await supabaseAdmin.auth.admin.createUser({
            email,
            email_confirm: true,
            user_metadata: {
                name: name || email.split('@')[0],
                avatar_url: image,
            },
        });

        if (createError || !newAuthUser.user) {
            console.error('Error creating Supabase auth user:', createError);
            return null;
        }

        supabaseUserId = newAuthUser.user.id;

        const { error: insertError } = await supabaseAdmin.from('users').insert({
            id: supabaseUserId,
            email,
            name: name || email.split('@')[0],
            phone: defaultPhone || '',
            user_type: 'user',
            status: autoApprove ? 'approved' : 'pending',
        });

        if (insertError) {
            console.error('Error creating user record:', insertError);
            return null;
        }
    } else {
        supabaseUserId = existingUser.id;

        const { data: publicUser } = await supabaseAdmin
            .from('users')
            .select('id, name')
            .eq('id', supabaseUserId)
            .single();

        if (!publicUser) {
            const { error: insertError } = await supabaseAdmin.from('users').insert({
                id: supabaseUserId,
                email,
                name: name || email.split('@')[0],
                phone: defaultPhone || '',
                user_type: 'user',
                status: autoApprove ? 'approved' : 'pending',
            });

            if (insertError) {
                console.error('Error creating user record for existing auth user:', insertError);
                return null;
            }
        } else {
            const updates: Record<string, string> = {
                last_sign_in_at: new Date().toISOString(),
            };
            if (name && (!preserveExistingName || !publicUser.name || publicUser.name === 'Unknown')) {
                updates.name = name;
            }
            if (autoApprove) {
                updates.status = 'approved';
                if (defaultPhone) updates.phone = defaultPhone;
            }
            await supabaseAdmin.from('users').update(updates).eq('id', supabaseUserId);
        }
    }

    return supabaseUserId;
}

export const authOptions: NextAuthOptions = {
    providers: [
        GoogleProvider({
            clientId: process.env.GOOGLE_CLIENT_ID || '',
            clientSecret: process.env.GOOGLE_CLIENT_SECRET || '',
        }),
        AppleProvider({
            clientId: process.env.APPLE_ID || '',
            clientSecret: process.env.APPLE_SECRET || '',
        }),
        FacebookProvider({
            clientId: process.env.FACEBOOK_CLIENT_ID || '',
            clientSecret: process.env.FACEBOOK_CLIENT_SECRET || '',
        }),
        CredentialsProvider({
            id: 'native-social',
            name: 'Native Social Sign-In',
            credentials: {
                provider: { label: 'Provider', type: 'text' },
                idToken: { label: 'ID Token', type: 'text' },
                name: { label: 'Name', type: 'text' },
            },
            async authorize(credentials) {
                if (!credentials?.provider || !credentials?.idToken) {
                    return null;
                }

                try {
                    const profile =
                        credentials.provider === 'apple'
                            ? await verifyAppleIdToken(credentials.idToken, credentials.name)
                            : credentials.provider === 'google'
                              ? await verifyGoogleIdToken(credentials.idToken)
                              : null;

                    if (!profile?.email) return null;

                    const supabaseUserId = await ensureSupabaseUser({
                        email: profile.email,
                        name: profile.name,
                        image: profile.image,
                        preserveExistingName: credentials.provider === 'apple',
                    });

                    if (!supabaseUserId) return null;

                    return {
                        id: supabaseUserId,
                        email: profile.email,
                        name: profile.name,
                        image: profile.image,
                        userType: 'user',
                        status: 'pending',
                    };
                } catch (err) {
                    console.error('[Auth] Native social token verification failed:', err);
                    return null;
                }
            },
        }),
        CredentialsProvider({
            id: 'reviewer-login',
            name: 'Email Sign-In',
            credentials: {
                email: { label: 'Email', type: 'email' },
                password: { label: 'Password', type: 'password' },
            },
            async authorize(credentials) {
                const reviewEmail = process.env.APP_REVIEW_EMAIL?.trim().toLowerCase();
                const reviewPassword = process.env.APP_REVIEW_PASSWORD;
                if (!reviewEmail || !reviewPassword) return null;

                const inputEmail = credentials?.email?.trim().toLowerCase() || '';
                const inputPassword = credentials?.password || '';
                if (!inputEmail || !inputPassword) return null;

                const emailBuf = Buffer.from(inputEmail);
                const expectedEmailBuf = Buffer.from(reviewEmail);
                const passBuf = Buffer.from(inputPassword);
                const expectedPassBuf = Buffer.from(reviewPassword);

                const emailMatches =
                    emailBuf.length === expectedEmailBuf.length &&
                    crypto.timingSafeEqual(emailBuf, expectedEmailBuf);
                const passMatches =
                    passBuf.length === expectedPassBuf.length &&
                    crypto.timingSafeEqual(passBuf, expectedPassBuf);

                if (!emailMatches || !passMatches) return null;

                const supabaseUserId = await ensureSupabaseUser({
                    email: reviewEmail,
                    name: 'Demo Musician',
                    autoApprove: true,
                    defaultPhone: '555-010-0199',
                });

                if (!supabaseUserId) return null;

                return {
                    id: supabaseUserId,
                    email: reviewEmail,
                    name: 'Demo Musician',
                    userType: 'user',
                    status: 'approved',
                    phone: '555-010-0199',
                };
            },
        }),
    ],
    callbacks: {
        async signIn({ user, account }) {
            // Native social login & reviewer login already provisioned the Supabase UUID in authorize()
            if (account?.provider === 'native-social' || account?.provider === 'reviewer-login') {
                return Boolean(user.id);
            }

            if (!user.email) return false;

            try {
                const supabaseUserId = await ensureSupabaseUser({
                    email: user.email,
                    name: user.name,
                    image: user.image,
                    preserveExistingName: account?.provider === 'apple',
                });

                if (!supabaseUserId) return false;

                user.id = supabaseUserId;
                return true;
            } catch (error) {
                console.error('Error in signIn callback:', error);
                return false;
            }
        },
        async jwt({ token, user, trigger }) {
            if (user) {
                token.id = user.id;
            }

            if (token.id && (!token.status || trigger === 'update')) {
                const { data: userData } = await supabaseAdmin
                    .from('users')
                    .select('status, user_type, image, phone')
                    .eq('id', token.id)
                    .single();

                if (userData) {
                    token.status = userData.status;
                    token.userType = userData.user_type;
                    token.phone = userData.phone;
                    if (userData.image) token.picture = userData.image;
                }
            }

            return token;
        },
        async session({ session, token }) {
            if (session.user && token.id) {
                session.user.id = token.id as string;
                session.user.status = token.status as string;
                session.user.userType = token.userType as string;
                session.user.phone = token.phone as string;
                if (token.picture) session.user.image = token.picture;
            }
            return session;
        },
    },
    pages: {
        signIn: '/login',
    },
    secret: process.env.NEXTAUTH_SECRET,
};
