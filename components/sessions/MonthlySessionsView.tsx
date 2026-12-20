'use client';

import { useState, useMemo, useCallback, useEffect } from 'react';
import dynamic from 'next/dynamic';
import { SessionWithDetails } from '@/lib/types';
import SessionIndicator from '../calendar/SessionIndicator';
import { useToast } from '@/hooks/useToast';
import { useConfirm } from '@/providers/ConfirmProvider';
import { FaChevronDown } from 'react-icons/fa';
import { format } from 'date-fns';
import { consumePendingSession, OPEN_SESSION_EVENT, type PendingSessionOpen } from '@/lib/native';

const SessionModal = dynamic(() => import('../calendar/SessionModal'), { ssr: false });
const DeleteSessionModal = dynamic(() => import('../admin/DeleteSessionModal'), { ssr: false });

interface MonthlySessionsViewProps {
    sessions: SessionWithDetails[];
    onRefresh: () => void;
}

const MONTHS = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'
];

export default function MonthlySessionsView({ sessions, onRefresh }: MonthlySessionsViewProps) {
    const toast = useToast();
    const { confirm } = useConfirm();

    const [selectedSession, setSelectedSession] = useState<SessionWithDetails | null>(null);
    const [selectedSessionTab, setSelectedSessionTab] = useState<'details' | 'chat'>('details');
    const [selectedSessionSubTab, setSelectedSessionSubTab] = useState<'players' | 'recordings' | 'photos'>('players');
    const [sessionNotice, setSessionNotice] = useState<string | null>(null);
    const [highlightUserId, setHighlightUserId] = useState<string | null>(null);
    const [sessionToDelete, setSessionToDelete] = useState<SessionWithDetails | null>(null);
    const [isDeletingSession, setIsDeletingSession] = useState(false);

    const [isUpcomingCollapsed, setIsUpcomingCollapsed] = useState(true);
    const [isPastCollapsed, setIsPastCollapsed] = useState(true);
    const currentYear = new Date().getFullYear();

    const performDeleteSession = useCallback(async (id: string, message?: string) => {
        setIsDeletingSession(true);
        try {
            const response = await fetch(`/api/sessions/${id}`, {
                method: 'DELETE',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: message ? JSON.stringify({ message }) : undefined
            });

            if (response.ok) {
                toast.success('Session deleted successfully');
                setSessionToDelete(null);
                onRefresh();
            } else {
                toast.error('Failed to delete session');
            }
        } catch (error) {
            console.error('Error deleting session:', error);
            toast.error('Failed to delete session');
        } finally {
            setIsDeletingSession(false);
        }
    }, [onRefresh, toast]);

    const handleDeleteSession = useCallback(async (session: SessionWithDetails) => {
        const rsvpdPlayers = session.commitments || [];

        if (rsvpdPlayers.length > 0) {
            setSessionToDelete(session);
            return;
        }

        if (!await confirm({
            title: 'Delete Session',
            message: `Are you sure you want to delete the session on ${format(new Date(session.date + 'T00:00:00'), 'MMMM do, yyyy')}?`,
            confirmLabel: 'Delete',
            variant: 'danger'
        })) {
            return;
        }

        await performDeleteSession(session.id);
    }, [confirm, performDeleteSession]);

    // Memoize session sorting & month grouping so modal/accordion toggles don't re-sort all sessions
    const {
        nextUpcomingSession,
        mostRecentPastSession,
        upcomingSessionsByMonth,
        pastSessionsByMonth,
    } = useMemo(() => {
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const todayMs = today.getTime();

        const sorted = [...sessions].sort(
            (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()
        );

        let nextUpcoming: SessionWithDetails | undefined;
        let mostRecentPast: SessionWithDetails | undefined;
        const upcomingByMonth: Record<number, SessionWithDetails[]> = {};
        const pastByMonth: Record<number, SessionWithDetails[]> = {};

        for (const s of sorted) {
            const d = new Date(s.date);
            const monthIndex = d.getUTCMonth();
            if (d.getTime() >= todayMs) {
                if (!nextUpcoming) nextUpcoming = s;
                if (!upcomingByMonth[monthIndex]) upcomingByMonth[monthIndex] = [];
                upcomingByMonth[monthIndex].push(s);
            } else {
                mostRecentPast = s;
                if (!pastByMonth[monthIndex]) pastByMonth[monthIndex] = [];
                pastByMonth[monthIndex].push(s);
            }
        }

        return {
            nextUpcomingSession: nextUpcoming,
            mostRecentPastSession: mostRecentPast,
            upcomingSessionsByMonth: upcomingByMonth,
            pastSessionsByMonth: pastByMonth,
        };
    }, [sessions]);

    // Open session modal automatically when deep-linked via push notification (?session=<id>&tab=...)
    // Works for cold starts (URL / sessionStorage) AND when already mounted on /dashboard (custom event).
    // Always triggers onRefresh() so newly added RSVPs / updates appear live inside the opened modal.
    useEffect(() => {
        if (typeof window === 'undefined' || sessions.length === 0) return;

        const openById = (
            targetId: string,
            tab: 'details' | 'chat',
            meta?: {
                subTab?: 'players' | 'recordings' | 'photos';
                highlightUserId?: string;
                notice?: string;
            }
        ) => {
            const match = sessions.find((s) => s.id === targetId);
            if (match) {
                setSelectedSession(match);
                setSelectedSessionTab(tab);
                setSelectedSessionSubTab(meta?.subTab || 'players');
                setHighlightUserId(meta?.highlightUserId || null);
                setSessionNotice(meta?.notice || null);
                onRefresh();
                return true;
            }
            return false;
        };

        const params = new URLSearchParams(window.location.search);
        const queryId = params.get('session');
        const queryTab: 'details' | 'chat' = params.get('tab') === 'chat' ? 'chat' : 'details';
        const rawSubTab = params.get('subTab');
        const querySubTab: 'players' | 'recordings' | 'photos' | undefined =
            rawSubTab === 'recordings' || rawSubTab === 'photos' || rawSubTab === 'players'
                ? rawSubTab
                : undefined;
        const queryHighlight = params.get('rsvpUser') || undefined;
        const queryNotice = params.get('notice') || undefined;

        if (
            queryId &&
            openById(queryId, queryTab, {
                subTab: querySubTab,
                highlightUserId: queryHighlight,
                notice: queryNotice,
            })
        ) {
            consumePendingSession();
            params.delete('session');
            params.delete('tab');
            params.delete('subTab');
            params.delete('rsvpUser');
            params.delete('notice');
            const cleanUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}`;
            window.history.replaceState({}, '', cleanUrl);
        } else {
            const pending = consumePendingSession();
            if (pending) {
                openById(pending.sessionId, pending.tab, {
                    subTab: pending.subTab,
                    highlightUserId: pending.highlightUserId,
                    notice: pending.notice,
                });
            }
        }

        const handleOpenSession = (e: Event) => {
            const detail = (e as CustomEvent<Partial<PendingSessionOpen>>).detail;
            if (detail?.sessionId) {
                consumePendingSession();
                openById(detail.sessionId, detail.tab || 'details', {
                    subTab: detail.subTab,
                    highlightUserId: detail.highlightUserId,
                    notice: detail.notice,
                });
            }
        };

        window.addEventListener(OPEN_SESSION_EVENT, handleOpenSession);
        return () => window.removeEventListener(OPEN_SESSION_EVENT, handleOpenSession);
    }, [sessions, onRefresh]);

    // Update selected session when sessions list changes (e.g. after refresh)
    // This keeps the modal data fresh without closing it
    const [lastSessions, setLastSessions] = useState(sessions);
    if (sessions !== lastSessions) {
        setLastSessions(sessions);
        if (selectedSession) {
            const updated = sessions.find(s => s.id === selectedSession.id);
            if (updated) setSelectedSession(updated);
        }
    }

    return (
        <div className="space-y-0">
            {/* Recent & Upcoming Sessions */}
            {(mostRecentPastSession || nextUpcomingSession) && (
                <div className="mb-12 border-b border-border pb-8">
                    <h2 className="text-2xl md:text-2xl font-bold text-text-primary mb-4">
                        Recent & Upcoming
                    </h2>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {mostRecentPastSession && (
                            <div className="bg-surface border border-border rounded-lg p-4 flex flex-col">
                                <h3 className="text-sm font-semibold text-text-secondary mb-3 uppercase tracking-wider">Most Recent Session</h3>
                                <div className="flex-grow">
                                    <SessionIndicator
                                        session={mostRecentPastSession}
                                        className="h-full"
                                        onClick={() => setSelectedSession(mostRecentPastSession)}
                                        onDelete={() => handleDeleteSession(mostRecentPastSession)}
                                    />
                                </div>
                            </div>
                        )}
                        {nextUpcomingSession && (
                            <div className="bg-surface border border-primary/30 rounded-lg p-4 flex flex-col">
                                <h3 className="text-sm font-semibold text-primary mb-3 uppercase tracking-wider">Next Upcoming Session</h3>
                                <div className="flex-grow">
                                    <SessionIndicator
                                        session={nextUpcomingSession}
                                        className="h-full"
                                        onClick={() => setSelectedSession(nextUpcomingSession)}
                                        onDelete={() => handleDeleteSession(nextUpcomingSession)}
                                    />
                                </div>
                            </div>
                        )}
                    </div>
                </div>
            )}

            {/* Upcoming Sessions List */}
            {Object.keys(upcomingSessionsByMonth).length > 0 && (
                <div className="mb-12">
                    <div
                        className="flex items-center justify-between mb-6 border-b border-border pb-2 cursor-pointer group"
                        onClick={() => setIsUpcomingCollapsed(!isUpcomingCollapsed)}
                    >
                        <h2 className="text-3xl font-bold text-text-primary group-hover:text-primary transition-colors">Upcoming Sessions</h2>
                        <div
                            className={`flex items-center justify-center w-8 h-8 rounded-full transition-all duration-300 ${isUpcomingCollapsed
                                    ? 'bg-surface-secondary text-text-secondary group-hover:bg-primary/20 group-hover:text-primary'
                                    : 'bg-primary text-white shadow-[0_0_10px_rgba(139,92,246,0.5)]'
                                }`}
                            style={{ transform: isUpcomingCollapsed ? 'rotate(0deg)' : 'rotate(180deg)' }}
                            aria-label={isUpcomingCollapsed ? "Expand upcoming sessions" : "Collapse upcoming sessions"}
                        >
                            <FaChevronDown className="w-4 h-4" />
                        </div>
                    </div>

                    {!isUpcomingCollapsed && MONTHS.map((month, index) => {
                        const monthSessions = upcomingSessionsByMonth[index] || [];
                        if (monthSessions.length === 0) return null;

                        return (
                            <div key={`upcoming-${month}`} className="mb-8">
                                <div className="flex items-baseline gap-2 md:gap-3 mb-4">
                                    <h3 className="text-2xl md:text-2xl font-bold text-text-primary">
                                        {month} {currentYear}
                                    </h3>
                                    <span className="text-xs md:text-sm text-text-secondary whitespace-nowrap">
                                        {monthSessions.length} session{monthSessions.length !== 1 ? 's' : ''}
                                    </span>
                                </div>
                                <div className="bg-surface-hover border border-border rounded-lg p-4">
                                    <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                                        {monthSessions.map(session => (
                                            <div key={session.id}>
                                                <SessionIndicator
                                                    session={session}
                                                    className="h-full"
                                                    onClick={() => setSelectedSession(session)}
                                                    onDelete={() => handleDeleteSession(session)}
                                                />
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}

            {/* Past Sessions List */}
            {Object.keys(pastSessionsByMonth).length > 0 && (
                <div className="mb-12">
                    <div
                        className="flex items-center justify-between mb-6 border-b border-border pb-2 cursor-pointer group"
                        onClick={() => setIsPastCollapsed(!isPastCollapsed)}
                    >
                        <h2 className="text-3xl font-bold text-text-primary group-hover:text-primary transition-colors">Past Sessions</h2>
                        <div
                            className={`flex items-center justify-center w-8 h-8 rounded-full transition-all duration-300 ${isPastCollapsed
                                    ? 'bg-surface-secondary text-text-secondary group-hover:bg-primary/20 group-hover:text-primary'
                                    : 'bg-primary text-white shadow-[0_0_10px_rgba(139,92,246,0.5)]'
                                }`}
                            style={{ transform: isPastCollapsed ? 'rotate(0deg)' : 'rotate(180deg)' }}
                            aria-label={isPastCollapsed ? "Expand past sessions" : "Collapse past sessions"}
                        >
                            <FaChevronDown className="w-4 h-4" />
                        </div>
                    </div>

                    {!isPastCollapsed && MONTHS.map((month, index) => {
                        const monthSessions = pastSessionsByMonth[index] || [];
                        if (monthSessions.length === 0) return null;

                        return (
                            <div key={`past-${month}`} className="mb-8">
                                <div className="flex items-baseline gap-2 md:gap-3 mb-4">
                                    <h3 className="text-2xl md:text-2xl font-bold text-text-primary">
                                        {month} {currentYear}
                                    </h3>
                                    <span className="text-xs md:text-sm text-text-secondary whitespace-nowrap">
                                        {monthSessions.length} session{monthSessions.length !== 1 ? 's' : ''}
                                    </span>
                                </div>
                                <div className="bg-surface-hover border border-border rounded-lg p-4">
                                    <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                                        {monthSessions.map(session => (
                                            <div key={session.id}>
                                                <SessionIndicator
                                                    session={session}
                                                    className="h-full"
                                                    onClick={() => setSelectedSession(session)}
                                                    onDelete={() => handleDeleteSession(session)}
                                                />
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}

            {/* Empty State when no sessions exist at all */}
            {Object.keys(upcomingSessionsByMonth).length === 0 && Object.keys(pastSessionsByMonth).length === 0 && (
                <div className="h-32 flex items-center justify-center text-text-secondary bg-surface-hover border border-border rounded-lg p-4">
                    No sessions scheduled yet.
                </div>
            )}

            {/* Session Modal */}
            {selectedSession && (
                <SessionModal
                    isOpen={!!selectedSession}
                    onClose={() => {
                        setSelectedSession(null);
                        setSelectedSessionTab('details');
                        setSelectedSessionSubTab('players');
                        setSessionNotice(null);
                        setHighlightUserId(null);
                    }}
                    session={selectedSession}
                    initialTab={selectedSessionTab}
                    initialSubTab={selectedSessionSubTab}
                    notificationNotice={sessionNotice}
                    highlightUserId={highlightUserId}
                    onDismissNotice={() => {
                        setSessionNotice(null);
                        setHighlightUserId(null);
                    }}
                    onUpdate={() => {
                        onRefresh();
                        // Don't close here, let the modal handle closing if needed (e.g. RSVP)
                        // This allows uploads to refresh data without closing the modal
                    }}
                />
            )}

            {sessionToDelete && (
                <DeleteSessionModal
                    isOpen={!!sessionToDelete}
                    onClose={() => setSessionToDelete(null)}
                    session={sessionToDelete}
                    onConfirm={(message) => performDeleteSession(sessionToDelete.id, message)}
                    isDeleting={isDeletingSession}
                />
            )}
        </div>
    );
}
