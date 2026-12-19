'use client';

import { useEffect, useState } from 'react';
import { isNativeApp } from '@/lib/native';

export const APP_STORE_ID = '6847908204';
export const APP_STORE_URL = `https://apps.apple.com/app/id${APP_STORE_ID}`;

interface AppStoreBadgeProps {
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

export default function AppStoreBadge({ compact = false, className = '' }: AppStoreBadgeProps) {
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
