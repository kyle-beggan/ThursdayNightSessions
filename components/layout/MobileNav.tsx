'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { useEffect, useState } from 'react';
import { UNREAD_CHANGED_EVENT } from '@/lib/native';

interface NavItem {
    name: string;
    href: string;
    icon: string;
    adminOnly?: boolean;
}

const navItems: NavItem[] = [
    { name: 'Dashboard', href: '/dashboard', icon: '🏠' },
    { name: 'Song Library', href: '/songs', icon: '🎵' },
    { name: 'Recordings', href: '/recordings', icon: '🎙️' },
    { name: 'Chat', href: '/chat', icon: '💬' },
    { name: 'Analytics', href: '/analytics', icon: '📊' },
    { name: 'Feedback', href: '/feedback', icon: '💡' },
    { name: 'Walkthrough', href: '/walkthrough', icon: '📘' },
    { name: 'Admin', href: '/admin', icon: '⚙️', adminOnly: true },
];

export default function MobileNav() {
    const pathname = usePathname();
    const { data: session } = useSession();
    const [unreadChatCount, setUnreadChatCount] = useState(0);
    const userId = session?.user?.id;

    useEffect(() => {
        if (!userId) return;
        const controller = new AbortController();
        const fetchUnread = async () => {
            try {
                const res = await fetch('/api/chat/unread', { signal: controller.signal });
                if (res.ok) {
                    const data = await res.json();
                    setUnreadChatCount(data.count || 0);
                }
            } catch {
                // Ignore abort / transient errors
            }
        };

        void fetchUnread();
        const handleUnreadChanged = () => void fetchUnread();
        window.addEventListener(UNREAD_CHANGED_EVENT, handleUnreadChanged);
        return () => {
            controller.abort();
            window.removeEventListener(UNREAD_CHANGED_EVENT, handleUnreadChanged);
        };
    }, [userId]);

    return (
        <nav className="md:hidden sticky top-[calc(73px+env(safe-area-inset-top))] z-40 bg-surface/95 backdrop-blur-md border-b border-border w-full">
            <div className="flex items-center justify-between px-3 h-14 w-full">
                {navItems.map((item) => {
                    const isActive = pathname === item.href || pathname?.startsWith(item.href + '/');

                    if (item.adminOnly && session?.user?.userType !== 'admin') {
                        return null;
                    }

                    return (
                        <Link
                            key={item.href}
                            href={item.href}
                            aria-label={item.name}
                            className={`relative flex items-center justify-center w-9 h-9 rounded-full transition-colors flex-shrink-0 ${
                                isActive
                                    ? 'bg-primary/20 text-primary border border-primary/50'
                                    : 'text-text-secondary hover:text-text-primary hover:bg-surface-secondary'
                            }`}
                        >
                            <span className="text-lg">{item.icon}</span>
                            {item.name === 'Chat' && unreadChatCount > 0 && (
                                <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-primary px-1 text-[10px] font-bold text-white border border-surface">
                                    {unreadChatCount > 9 ? '9+' : unreadChatCount}
                                </span>
                            )}
                        </Link>
                    );
                })}
            </div>
        </nav>
    );
}
