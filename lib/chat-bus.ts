import { EventEmitter } from 'events';

export interface ChatReactionPayload {
    id: string;
    message_id: string;
    user_id: string;
    emoji: string;
    created_at: string;
}

export interface ChatMessagePayload {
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
    } | null;
    reactions?: ChatReactionPayload[];
}

export type ChatStreamEvent =
    | {
          type: 'message';
          message: ChatMessagePayload;
      }
    | {
          type: 'reaction';
          action: 'added' | 'removed';
          messageId: string;
          reaction: ChatReactionPayload;
      };

const globalForChatBus = globalThis as typeof globalThis & {
    __tnsChatBus?: EventEmitter;
};

const chatBus =
    globalForChatBus.__tnsChatBus ??
    (() => {
        const emitter = new EventEmitter();
        emitter.setMaxListeners(500);
        globalForChatBus.__tnsChatBus = emitter;
        return emitter;
    })();

function roomKey(sessionId: string | null | undefined): string {
    return sessionId ? `session:${sessionId}` : 'global';
}

export function publishChatMessage(
    sessionId: string | null | undefined,
    message: ChatMessagePayload
): void {
    chatBus.emit(roomKey(sessionId), {
        type: 'message',
        message,
    } satisfies ChatStreamEvent);
}

export function publishChatReaction(
    sessionId: string | null | undefined,
    payload: {
        action: 'added' | 'removed';
        messageId: string;
        reaction: ChatReactionPayload;
    }
): void {
    chatBus.emit(roomKey(sessionId), {
        type: 'reaction',
        ...payload,
    } satisfies ChatStreamEvent);
}

export function subscribeToChat(
    sessionId: string | null | undefined,
    listener: (event: ChatStreamEvent) => void
): () => void {
    const key = roomKey(sessionId);
    chatBus.on(key, listener);
    return () => {
        chatBus.off(key, listener);
    };
}
