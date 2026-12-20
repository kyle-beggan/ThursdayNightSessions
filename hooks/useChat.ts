import { useState, useEffect, useRef, useCallback } from 'react';
import { UNREAD_CHANGED_EVENT } from '@/lib/native';

export interface ChatReactionItem {
    id: string;
    message_id: string;
    user_id: string;
    emoji: string;
    created_at: string;
}

export interface ChatMessage {
    id: string;
    content: string;
    created_at: string;
    user_id: string;
    session_id: string | null;
    users?: {
        id: string;
        name: string;
        email: string;
        avatar_url?: string;
    };
    reactions?: ChatReactionItem[];
}

export const useChat = (sessionId: string | null = null) => {
    const [messages, setMessages] = useState<ChatMessage[]>([]);
    const [loading, setLoading] = useState(true);
    const blockedUserIdsRef = useRef<Set<string>>(new Set());

    const hideMessagesFromUser = useCallback((blockedUserId: string) => {
        blockedUserIdsRef.current.add(blockedUserId);
        setMessages((prev) => prev.filter((m) => m.user_id !== blockedUserId));
    }, []);

    const fetchMessages = useCallback(
        async (signal?: AbortSignal) => {
            try {
                const url = sessionId
                    ? `/api/chat?sessionId=${encodeURIComponent(sessionId)}`
                    : '/api/chat';

                const res = await fetch(url, { signal, cache: 'no-store' });
                if (res.ok) {
                    const data = (await res.json()) as ChatMessage[];
                    const filtered =
                        blockedUserIdsRef.current.size > 0
                            ? data.filter((m) => !blockedUserIdsRef.current.has(m.user_id))
                            : data;
                    setMessages(filtered);
                } else {
                    const text = await res.text();
                    console.error(`Chat GET Error (${res.status}):`, text);
                }
            } catch (error) {
                if ((error as Error).name !== 'AbortError') {
                    console.error('Error fetching messages:', error);
                }
            }
        },
        [sessionId]
    );

    const applyReactionChange = useCallback(
        (action: 'added' | 'removed', messageId: string, reaction: ChatReactionItem) => {
            setMessages((prev) =>
                prev.map((msg) => {
                    if (msg.id !== messageId) return msg;
                    const existing = msg.reactions || [];
                    if (action === 'added') {
                        if (existing.some((r) => r.id === reaction.id)) return msg;
                        return {
                            ...msg,
                            reactions: [...existing, reaction],
                        };
                    }
                    return {
                        ...msg,
                        reactions: existing.filter((r) => r.id !== reaction.id),
                    };
                })
            );
        },
        []
    );

    // Fetch initial messages when room changes
    useEffect(() => {
        const controller = new AbortController();
        setLoading(true);
        void fetchMessages(controller.signal).finally(() => {
            if (!controller.signal.aborted) {
                setLoading(false);
            }
        });
        return () => controller.abort();
    }, [fetchMessages]);

    // Subscribe to real-time updates via authenticated Server-Sent Events (SSE)
    // with automatic reconnect catch-up, foreground sync, and fallback polling if SSE disconnects
    useEffect(() => {
        const streamUrl = sessionId
            ? `/api/chat/stream?sessionId=${encodeURIComponent(sessionId)}`
            : '/api/chat/stream';

        let eventSource: EventSource | null = null;
        let hasConnectedOnce = false;
        let isSseConnected = false;
        let fallbackPollId: ReturnType<typeof setInterval> | null = null;

        const stopFallbackPolling = () => {
            if (fallbackPollId !== null) {
                clearInterval(fallbackPollId);
                fallbackPollId = null;
            }
        };

        const startFallbackPolling = () => {
            if (fallbackPollId !== null) return;
            fallbackPollId = setInterval(() => {
                if (typeof document === 'undefined' || document.visibilityState === 'visible') {
                    void fetchMessages();
                }
            }, 4000);
        };

        if (typeof EventSource !== 'undefined') {
            eventSource = new EventSource(streamUrl);

            eventSource.onopen = () => {
                isSseConnected = true;
                stopFallbackPolling();
                if (hasConnectedOnce) {
                    // Reconnected after a drop or mobile backgrounding — catch up any missed messages
                    void fetchMessages();
                }
                hasConnectedOnce = true;
            };

            eventSource.addEventListener('message', (evt: MessageEvent) => {
                try {
                    const parsed = JSON.parse(evt.data) as {
                        type?: string;
                        message?: ChatMessage;
                    };
                    const incoming = parsed.message;
                    if (!incoming?.id) return;
                    if (blockedUserIdsRef.current.has(incoming.user_id)) return;

                    setMessages((prev) => {
                        if (prev.some((m) => m.id === incoming.id)) return prev;
                        return [...prev, incoming];
                    });
                } catch (err) {
                    console.error('Failed to parse SSE chat message:', err);
                }
            });

            eventSource.addEventListener('reaction', (evt: MessageEvent) => {
                try {
                    const parsed = JSON.parse(evt.data) as {
                        action?: 'added' | 'removed';
                        messageId?: string;
                        reaction?: ChatReactionItem;
                    };
                    if (!parsed.action || !parsed.messageId || !parsed.reaction) return;
                    applyReactionChange(parsed.action, parsed.messageId, parsed.reaction);
                } catch (err) {
                    console.error('Failed to parse SSE chat reaction:', err);
                }
            });

            eventSource.onerror = () => {
                isSseConnected = false;
                // Browser EventSource automatically retries; enable gentle polling while disconnected
                startFallbackPolling();
            };
        } else {
            startFallbackPolling();
        }

        const handleVisibilityChange = () => {
            if (document.visibilityState === 'visible') {
                void fetchMessages();
            }
        };

        const handleUnreadOrPushEvent = () => {
            if (!isSseConnected && (typeof document === 'undefined' || document.visibilityState === 'visible')) {
                void fetchMessages();
            }
        };

        document.addEventListener('visibilitychange', handleVisibilityChange);
        window.addEventListener(UNREAD_CHANGED_EVENT, handleUnreadOrPushEvent);

        return () => {
            stopFallbackPolling();
            eventSource?.close();
            document.removeEventListener('visibilitychange', handleVisibilityChange);
            window.removeEventListener(UNREAD_CHANGED_EVENT, handleUnreadOrPushEvent);
        };
    }, [sessionId, fetchMessages, applyReactionChange]);

    const sendMessage = async (content: string) => {
        try {
            const res = await fetch('/api/chat', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ content, sessionId }),
                credentials: 'include',
            });

            if (!res.ok) {
                const text = await res.text();
                console.error(`API Error (${res.status} ${res.statusText}):`, text);
                let errData = {};
                try {
                    errData = JSON.parse(text);
                } catch {
                    // ignore invalid json
                }
                throw new Error(
                    (errData as { error?: string }).error ||
                        `Request failed: ${res.status} ${res.statusText}`
                );
            }

            const newMessage = (await res.json()) as ChatMessage;

            setMessages((prev) => {
                if (prev.some((m) => m.id === newMessage.id)) return prev;
                return [...prev, newMessage];
            });
        } catch (error) {
            console.error('Error sending message:', error);
            throw error;
        }
    };

    const addReaction = async (messageId: string, emoji: string) => {
        try {
            const res = await fetch('/api/chat/react', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ messageId, emoji }),
            });
            if (res.ok) {
                const data = (await res.json()) as {
                    action?: 'added' | 'removed';
                    reaction?: ChatReactionItem;
                };
                if (data.action && data.reaction) {
                    applyReactionChange(data.action, messageId, data.reaction);
                }
            }
        } catch (error) {
            console.error('Error adding reaction:', error);
        }
    };

    return { messages, loading, sendMessage, addReaction, hideMessagesFromUser };
};
