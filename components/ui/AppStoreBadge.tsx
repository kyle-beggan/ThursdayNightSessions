'use client';

import { useEffect, useState } from 'react';
import { isNativeApp } from '@/lib/native';

export const APP_STORE_ID = '6847908204';
export const APP_STORE_URL = `https://apps.apple.com/app/id${APP_STORE_ID}`;
export const ANDROID_APK_URL = '/downloads/sleepy-hollows.apk';

interface BadgeProps {
    compact?: boolean;
    className?: string;
}

export function AppleLogoIcon({ className = 'w-5 h-5' }: { className?: string }) {
    return (
        <svg className={className} fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M17.05 20.28c-.98.95-2.05.88-3.08.4-1.09-.5-2.08-.48-3.24 0-1.44.62-2.2.44-3.06-.4C2.79 15.25 3.51 7.59 9.05 7.31c1.35.07 2.29.74 3.08.8 1.18-.24 2.31-.93 3.57-.84 1.51.12 2.65.72 3.4 1.8-3.12 1.87-2.38 5.98.48 7.13-.57 1.5-1.31 2.99-2.54 4.09zM12.03 7.25c-.15-2.23 1.66-4.07 3.74-4.25.29 2.58-2.34 4.5-3.74 4.25z" />
        </svg>
    );
}

export function AndroidLogoIcon({ className = 'w-5 h-5' }: { className?: string }) {
    return (
        <svg className={className} fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M17.6 9.48l1.84-3.18c.16-.31.04-.69-.26-.85a.637.637 0 0 0-.83.22l-1.88 3.24a11.463 11.463 0 0 0-8.94 0L5.65 5.67a.643.643 0 0 0-.87-.2c-.28.18-.37.54-.22.83L6.4 9.48A10.78 10.78 0 0 0 1 18h22a10.78 10.78 0 0 0-5.4-8.52zM7 15.25a1.25 1.25 0 1 1 0-2.5 1.25 1.25 0 0 1 0 2.5zm10 0a1.25 1.25 0 1 1 0-2.5 1.25 1.25 0 0 1 0 2.5z" />
        </svg>
    );
}

export default function AppStoreBadge({ compact = false, className = '' }: BadgeProps) {
    const [visible, setVisible] = useState(false);

    useEffect(() => {
        if (!isNativeApp()) {
            // eslint-disable-next-line react-hooks/set-state-in-effect
            setVisible(true);
        }
    }, []);

    if (!visible) return null;

    if (compact) {
        return (
            <a
                href={APP_STORE_URL}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Download on the App Store"
                title="Download on the App Store"
                className={`inline-flex items-center justify-center w-10 h-10 rounded-lg bg-black text-white border border-white/20 hover:bg-neutral-900 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${className}`}
            >
                <AppleLogoIcon className="w-5 h-5" />
            </a>
        );
    }

    return (
        <a
            href={APP_STORE_URL}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Download Sleepy Hollows on the App Store"
            className={`inline-flex items-center justify-center gap-2.5 px-4 py-2 rounded-xl bg-black text-white border border-white/20 hover:bg-neutral-900 transition-colors shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${className}`}
        >
            <AppleLogoIcon className="w-6 h-6 shrink-0" />
            <span className="flex flex-col text-left">
                <span className="text-[10px] leading-none font-medium tracking-tight text-white/90">
                    Download on the
                </span>
                <span className="text-[16px] leading-tight font-semibold tracking-tight text-white">
                    App Store
                </span>
            </span>
        </a>
    );
}

export function AndroidDownloadBadge({ compact = false, className = '' }: BadgeProps) {
    const [visible, setVisible] = useState(false);

    useEffect(() => {
        if (!isNativeApp()) {
            // eslint-disable-next-line react-hooks/set-state-in-effect
            setVisible(true);
        }
    }, []);

    if (!visible) return null;

    if (compact) {
        return (
            <a
                href={ANDROID_APK_URL}
                download="SleepyHollows.apk"
                aria-label="Download Sleepy Hollows for Android (APK)"
                title="Download for Android (APK)"
                className={`inline-flex items-center justify-center w-10 h-10 rounded-lg bg-black text-white border border-white/20 hover:bg-neutral-900 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${className}`}
            >
                <AndroidLogoIcon className="w-5 h-5 text-[#3DDC84]" />
            </a>
        );
    }

    return (
        <a
            href={ANDROID_APK_URL}
            download="SleepyHollows.apk"
            aria-label="Download Sleepy Hollows for Android (APK)"
            className={`inline-flex items-center justify-center gap-2.5 px-4 py-2 rounded-xl bg-black text-white border border-white/20 hover:bg-neutral-900 transition-colors shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${className}`}
        >
            <AndroidLogoIcon className="w-6 h-6 shrink-0 text-[#3DDC84]" />
            <span className="flex flex-col text-left">
                <span className="text-[10px] leading-none font-medium tracking-tight text-white/90">
                    Direct download
                </span>
                <span className="text-[16px] leading-tight font-semibold tracking-tight text-white">
                    Android APK
                </span>
            </span>
        </a>
    );
}
