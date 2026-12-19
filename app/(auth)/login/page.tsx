'use client';

import { signIn } from 'next-auth/react';
import Image from 'next/image';
import Link from 'next/link';
import Button from '@/components/ui/Button';
import { useTheme } from '@/providers/ThemeProvider';
import { useEffect, useState } from 'react';
import { getNativePlatform, isNativeApp, nativeSocialLogin } from '@/lib/native';
import { useToast } from '@/hooks/useToast';
import AppStoreBadge, { AndroidDownloadBadge } from '@/components/ui/AppStoreBadge';

export default function LoginPage() {
    const { theme } = useTheme();
    const toast = useToast();
    const [mounted, setMounted] = useState(false);
    const [signingInProvider, setSigningInProvider] = useState<string | null>(null);
    const [showEmailLogin, setShowEmailLogin] = useState(false);
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');

    useEffect(() => {
        setMounted(true);
    }, []);

    const handleEmailSignIn = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!email.trim() || !password) return;
        setSigningInProvider('email');
        try {
            const result = await signIn('reviewer-login', {
                email: email.trim(),
                password,
                callbackUrl: '/dashboard',
                redirect: false,
            });
            if (result?.error) {
                toast.error('Invalid email or password.');
            } else if (result?.url) {
                window.location.href = result.url;
            }
        } catch {
            toast.error('Sign-in failed. Please try again.');
        } finally {
            setSigningInProvider(null);
        }
    };

    const handleSocialSignIn = async (provider: 'google' | 'apple' | 'facebook') => {
        setSigningInProvider(provider);
        try {
            // Inside Capacitor iOS/Android WebView, use native OS sign-in to avoid Google's disallowed_useragent block
            if (isNativeApp() && (provider === 'google' || (provider === 'apple' && getNativePlatform() === 'ios'))) {
                const { idToken, name } = await nativeSocialLogin(provider);
                const result = await signIn('native-social', {
                    provider,
                    idToken,
                    name: name || '',
                    callbackUrl: '/dashboard',
                    redirect: true,
                });
                if (result?.error) {
                    toast.error('Sign-in failed. Please try again.');
                }
                return;
            }

            await signIn(provider, { callbackUrl: '/dashboard' });
        } catch (err) {
            const message = err instanceof Error ? err.message : 'Sign-in cancelled or failed';
            if (!message.toLowerCase().includes('cancel')) {
                toast.error(message);
            }
        } finally {
            setSigningInProvider(null);
        }
    };

    return (
        <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-background via-surface to-background p-4">
            <div className="w-full max-w-md">
                <div className="bg-surface/80 backdrop-blur-xl border border-border rounded-2xl shadow-2xl p-8">
                    {/* Logo and Title */}
                    <div className="flex flex-col items-center mb-8">
                        <Image
                            src="/logo.png"
                            alt="Sleepy Hollows Studios"
                            width={100}
                            height={100}
                            priority
                            className={`rounded-lg mb-4 ${mounted && theme === 'light' ? 'invert' : ''}`}
                        />
                        <h1 className="text-3xl font-bold text-text-primary text-center">
                            Sleepy Hollows Studios
                        </h1>
                        <p className="text-text-secondary text-center mt-2">
                            Thursday Night Sessions
                        </p>
                    </div>

                    {/* Sign-In Options */}
                    <div className="space-y-3">
                        <Button
                            onClick={() => handleSocialSignIn('google')}
                            disabled={signingInProvider !== null}
                            variant="primary"
                            size="lg"
                            className="w-full flex items-center justify-center gap-3"
                        >
                            <svg className="w-5 h-5" viewBox="0 0 24 24">
                                <path
                                    fill="currentColor"
                                    d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                                />
                                <path
                                    fill="currentColor"
                                    d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                                />
                                <path
                                    fill="currentColor"
                                    d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                                />
                                <path
                                    fill="currentColor"
                                    d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                                />
                            </svg>
                            {signingInProvider === 'google' ? 'Signing in...' : 'Sign in with Google'}
                        </Button>

                        <button
                            type="button"
                            onClick={() => handleSocialSignIn('apple')}
                            disabled={signingInProvider !== null}
                            className="w-full flex items-center justify-center gap-3 px-6 py-3 rounded-lg font-semibold text-base bg-black text-white border border-white/20 hover:bg-neutral-900 disabled:opacity-50 transition-colors cursor-pointer"
                        >
                            <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 24 24">
                                <path d="M17.05 20.28c-.98.95-2.05.88-3.08.4-1.09-.5-2.08-.48-3.24 0-1.44.62-2.2.44-3.06-.4C2.79 15.25 3.51 7.59 9.05 7.31c1.35.07 2.29.74 3.08.8 1.18-.24 2.31-.93 3.57-.84 1.51.12 2.65.72 3.4 1.8-3.12 1.87-2.38 5.98.48 7.13-.57 1.5-1.31 2.99-2.54 4.09zM12.03 7.25c-.15-2.23 1.66-4.07 3.74-4.25.29 2.58-2.34 4.5-3.74 4.25z" />
                            </svg>
                            {signingInProvider === 'apple' ? 'Signing in...' : 'Sign in with Apple'}
                        </button>

                        <Button
                            onClick={() => handleSocialSignIn('facebook')}
                            disabled={signingInProvider !== null}
                            variant="ghost"
                            size="lg"
                            className="w-full flex items-center justify-center gap-3"
                        >
                            <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 24 24">
                                <path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z" />
                            </svg>
                            {signingInProvider === 'facebook' ? 'Signing in...' : 'Sign in with Facebook'}
                        </Button>
                    </div>

                    <div className="mt-5 pt-4 border-t border-border/60">
                        {!showEmailLogin ? (
                            <button
                                type="button"
                                onClick={() => setShowEmailLogin(true)}
                                className="w-full text-center text-xs text-text-secondary hover:text-text-primary transition-colors cursor-pointer"
                            >
                                Sign in with Email
                            </button>
                        ) : (
                            <form onSubmit={handleEmailSignIn} className="space-y-3">
                                <input
                                    type="email"
                                    value={email}
                                    onChange={(e) => setEmail(e.target.value)}
                                    placeholder="Email address"
                                    autoComplete="email"
                                    required
                                    className="w-full px-3 py-2 bg-background border border-border rounded-lg text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-primary"
                                />
                                <input
                                    type="password"
                                    value={password}
                                    onChange={(e) => setPassword(e.target.value)}
                                    placeholder="Password"
                                    autoComplete="current-password"
                                    required
                                    className="w-full px-3 py-2 bg-background border border-border rounded-lg text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-primary"
                                />
                                <div className="flex gap-2">
                                    <Button
                                        type="submit"
                                        variant="primary"
                                        disabled={signingInProvider !== null}
                                        className="flex-1"
                                    >
                                        {signingInProvider === 'email' ? 'Signing in...' : 'Sign In'}
                                    </Button>
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        onClick={() => setShowEmailLogin(false)}
                                    >
                                        Cancel
                                    </Button>
                                </div>
                            </form>
                        )}
                    </div>

                    <p className="text-text-secondary text-xs text-center mt-5">
                        By signing in, you agree to our{' '}
                        <Link href="/terms" className="text-primary hover:underline font-medium">
                            Terms of Use
                        </Link>{' '}
                        (zero-tolerance community standards) and{' '}
                        <Link href="/privacy" className="text-primary hover:underline font-medium">
                            Privacy Policy
                        </Link>
                        .
                    </p>
                </div>

                <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
                    <AppStoreBadge />
                    <AndroidDownloadBadge />
                </div>
            </div>
        </div>
    );
}
