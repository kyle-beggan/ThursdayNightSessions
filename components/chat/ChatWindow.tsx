'use client';

import { useState, useRef, useEffect } from 'react';
import { useChat } from '@/hooks/useChat';
import MessageBubble from './MessageBubble';
import Button from '@/components/ui/Button';
import { notifyUnreadChanged, syncAppBadge, triggerHaptic } from '@/lib/native';

interface ChatWindowProps {
    sessionId?: string | null;
    className?: string;
}

export default function ChatWindow({ sessionId = null, className = '' }: ChatWindowProps) {
    const { messages, loading, sendMessage, addReaction } = useChat(sessionId);
    const [newMessage, setNewMessage] = useState('');
    const [isSending, setIsSending] = useState(false);
    const messagesEndRef = useRef<HTMLDivElement>(null);

    const scrollToBottom = () => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    };

    useEffect(() => {
        scrollToBottom();
    }, [messages]);

    // Mark as read on mount and immediately sync app icon + nav unread badges
    useEffect(() => {
        const markAsRead = async () => {
            try {
                const res = await fetch('/api/chat/read', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ sessionId })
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
        };
        markAsRead();
    }, [sessionId]);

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

    return (
        <div className={`flex flex-col h-full bg-surface border border-border rounded-xl overflow-hidden ${className}`}>
            {/* Header (Optional, maybe for Title) */}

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
                                onReact={(emoji) => addReaction(msg.id, emoji)}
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
        </div>
    );
}
