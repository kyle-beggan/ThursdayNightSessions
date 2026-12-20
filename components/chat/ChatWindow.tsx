'use client';

import { useState, useRef, useEffect, useCallback } from 'react';
import dynamic from 'next/dynamic';
import { useChat } from '@/hooks/useChat';
import MessageBubble from './MessageBubble';
import Button from '@/components/ui/Button';
import { notifyUnreadChanged, syncAppBadge, triggerHaptic } from '@/lib/native';
import { useConfirm } from '@/providers/ConfirmProvider';
import { useToast } from '@/hooks/useToast';

const ReportContentModal = dynamic(() => import('@/components/moderation/ReportContentModal'), {
    ssr: false,
});

interface ChatWindowProps {
    sessionId?: string | null;
    className?: string;
}

export default function ChatWindow({ sessionId = null, className = '' }: ChatWindowProps) {
    const { messages, loading, sendMessage, addReaction, hideMessagesFromUser } = useChat(sessionId);
    const { confirm } = useConfirm();
    const toast = useToast();
    const [newMessage, setNewMessage] = useState('');
    const [isSending, setIsSending] = useState(false);
    const [reportingMessage, setReportingMessage] = useState<{
        id: string;
        user_id: string;
        userName: string;
    } | null>(null);
    const messagesEndRef = useRef<HTMLDivElement>(null);
    const lastMarkedMessageIdRef = useRef<string | null>(null);

    const scrollToBottom = () => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    };

    const markAsRead = useCallback(async () => {
        try {
            const res = await fetch('/api/chat/read', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ sessionId }),
            });
            if (res.ok) {
                const data = await res.json();
                if (typeof data.totalUnreadCount === 'number') {
                    void syncAppBadge(data.totalUnreadCount);
                    notifyUnreadChanged(data.totalUnreadCount);
                } else {
                    notifyUnreadChanged();
                }
            }
        } catch (error) {
            console.error('Failed to mark chat as read:', error);
        }
    }, [sessionId]);

    useEffect(() => {
        scrollToBottom();
    }, [messages]);

    // Mark as read on mount and immediately sync app icon + nav unread badges
    useEffect(() => {
        lastMarkedMessageIdRef.current = null;
        void markAsRead();
    }, [markAsRead]);

    // Also mark as read when new real-time messages arrive while this chat window is open and visible
    useEffect(() => {
        if (loading || messages.length === 0) return;
        const latestId = messages[messages.length - 1].id;
        if (lastMarkedMessageIdRef.current === null) {
            // Initial load was already covered by mount effect
            lastMarkedMessageIdRef.current = latestId;
            return;
        }
        if (latestId !== lastMarkedMessageIdRef.current) {
            lastMarkedMessageIdRef.current = latestId;
            if (typeof document === 'undefined' || document.visibilityState === 'visible') {
                void markAsRead();
            }
        }
    }, [messages, loading, markAsRead]);

    const handleSend = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!newMessage.trim() || isSending) return;

        setIsSending(true);
        try {
            await sendMessage(newMessage);
            void triggerHaptic('light');
            setNewMessage('');
        } catch (error) {
            console.error('Failed to send:', error);
        } finally {
            setIsSending(false);
        }
    };

    const handleBlockUser = async (userId: string, userName: string) => {
        const confirmed = await confirm({
            title: `Block ${userName}?`,
            message: `You will no longer see messages, comments, or photos from ${userName}. Organizers will also be notified. You can unblock users anytime in your Profile.`,
            confirmLabel: 'Block User',
            variant: 'danger',
        });
        if (!confirmed) return;

        try {
            const res = await fetch('/api/moderation/block', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ blockedUserId: userId }),
            });
            if (res.ok) {
                hideMessagesFromUser(userId);
                toast.success(`Blocked ${userName}. Their content is now hidden.`);
            } else {
                const data = await res.json().catch(() => ({}));
                toast.error(data.error || 'Failed to block user.');
            }
        } catch {
            toast.error('An error occurred while blocking user.');
        }
    };

    return (
        <div className={`flex flex-col h-full bg-surface border border-border rounded-xl overflow-hidden ${className}`}>
            {/* Messages Area */}
            <div className="flex-1 overflow-y-auto p-2 md:p-4 bg-background">
                {loading ? (
                    <div className="flex items-center justify-center h-full text-text-secondary">
                        Loading messages...
                    </div>
                ) : messages.length === 0 ? (
                    <div className="flex flex-col items-center justify-center h-full text-text-secondary opacity-50">
                        <span className="text-4xl mb-2">💬</span>
                        <p>No messages yet. Say hello!</p>
                    </div>
                ) : (
                    <>
                        {messages.map((msg) => (
                            <MessageBubble
                                key={msg.id}
                                message={msg}
                                onReact={(emoji) => {
                                    void triggerHaptic('light');
                                    void addReaction(msg.id, emoji);
                                }}
                                onReport={(m) =>
                                    setReportingMessage({
                                        id: m.id,
                                        user_id: m.user_id,
                                        userName: m.users?.name || 'Unknown User',
                                    })
                                }
                                onBlockUser={handleBlockUser}
                            />
                        ))}
                        <div ref={messagesEndRef} />
                    </>
                )}
            </div>

            {/* Input Area */}
            <div className="p-2 md:p-4 bg-surface border-t border-border">
                <form onSubmit={handleSend} className="flex gap-2">
                    <input
                        type="text"
                        value={newMessage}
                        onChange={(e) => setNewMessage(e.target.value)}
                        placeholder="Type a message..."
                        className="flex-1 min-w-0 px-3 py-2 bg-background border border-border rounded-lg text-text-primary text-sm md:text-base focus:outline-none focus:ring-2 focus:ring-primary placeholder-text-secondary"
                        disabled={isSending}
                    />
                    <Button
                        type="submit"
                        variant="primary"
                        disabled={!newMessage.trim() || isSending}
                        className="px-3 md:px-6 hover:scale-100 flex-shrink-0"
                    >
                        {isSending ? '...' : 'Send'}
                    </Button>
                </form>
            </div>

            {reportingMessage && (
                <ReportContentModal
                    isOpen={!!reportingMessage}
                    onClose={() => setReportingMessage(null)}
                    contentType="chat_message"
                    contentId={reportingMessage.id}
                    reportedUserId={reportingMessage.user_id}
                    reportedUserName={reportingMessage.userName}
                    onUserBlocked={hideMessagesFromUser}
                />
            )}
        </div>
    );
}
