'use client';

import { useState, useEffect, useCallback } from 'react';
import Modal from '@/components/ui/Modal';
import Button from '@/components/ui/Button';
import CapabilityIcon from '@/components/ui/CapabilityIcon';
import { Capability, SessionWithDetails } from '@/lib/types';

export interface RecommendedSong {
    title: string;
    artist: string;
    key: string;
    tempo: string;
    reason?: string;
    youtubeUrl: string;
}

interface FindSongModalProps {
    isOpen: boolean;
    onClose: () => void;
    initialSession?: SessionWithDetails | null;
    onAddSongs: (
        songs: RecommendedSong[],
        capabilityIds: string[],
        targetSession?: SessionWithDetails | null
    ) => Promise<void> | void;
}

const GENRE_OPTIONS = [
    'Any',
    'Classic Rock',
    '90s Alt / Grunge',
    'Funk / Soul',
    'Blues',
    'Indie / Modern Rock',
    'Acoustic / Folk',
    'Pop / Dance',
    'Jam Band',
];

function formatShortSessionDate(dateStr: string): string {
    return new Date(`${dateStr}T00:00:00`).toLocaleDateString('en-US', {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
    });
}

function extractSessionCapabilities(sess: SessionWithDetails): {
    ids: string[];
    names: string[];
    playerNames: string[];
} {
    const coveredMap = new Map<string, string>();
    const playerNames: string[] = [];

    for (const commitment of sess.commitments || []) {
        if (commitment.user?.name) {
            playerNames.push(commitment.user.name.split(' ')[0]);
        }
        const caps =
            commitment.capabilities && commitment.capabilities.length > 0
                ? commitment.capabilities
                : commitment.user?.capabilities || [];
        for (const cap of caps) {
            if (!cap?.id || !cap?.name) continue;
            if (cap.name.toLowerCase() === 'hanging out') continue;
            coveredMap.set(cap.id, cap.name);
        }
    }

    return {
        ids: [...coveredMap.keys()],
        names: [...coveredMap.values()],
        playerNames: [...new Set(playerNames)],
    };
}

export default function FindSongModal({
    isOpen,
    onClose,
    initialSession = null,
    onAddSongs,
}: FindSongModalProps) {
    const [step, setStep] = useState<'capabilities' | 'results'>('capabilities');
    const [capabilities, setCapabilities] = useState<Capability[]>([]);
    const [selectedCapabilities, setSelectedCapabilities] = useState<string[]>([]);
    const [selectedCapabilityNames, setSelectedCapabilityNames] = useState<string[]>([]);
    const [selectedGenre, setSelectedGenre] = useState<string>('Any');
    const [isLoadingCaps, setIsLoadingCaps] = useState(false);

    // Target session context (either passed from Session Details or chosen via Quick-Load)
    const [upcomingSessions, setUpcomingSessions] = useState<SessionWithDetails[]>([]);
    const [targetSession, setTargetSession] = useState<SessionWithDetails | null>(initialSession);
    const [addToTargetSession, setAddToTargetSession] = useState<boolean>(true);
    const [isSaving, setIsSaving] = useState(false);

    // Recommendations state
    const [recommendations, setRecommendations] = useState<RecommendedSong[]>([]);
    const [seenTitles, setSeenTitles] = useState<string[]>([]);
    const [isSearching, setIsSearching] = useState(false);
    const [searchError, setSearchError] = useState<string | null>(null);
    const [selectedSongs, setSelectedSongs] = useState<Set<number>>(new Set());

    const applySessionLineup = useCallback((sess: SessionWithDetails) => {
        const { ids, names } = extractSessionCapabilities(sess);
        setSelectedCapabilities(ids);
        setSelectedCapabilityNames(names);
        setTargetSession(sess);
        setAddToTargetSession(true);
        setSearchError(null);
    }, []);

    const fetchInitialData = useCallback(async () => {
        setIsLoadingCaps(true);
        try {
            const [capsRes, sessionsRes] = await Promise.all([
                fetch('/api/capabilities'),
                initialSession
                    ? Promise.resolve(null)
                    : fetch('/api/sessions', { cache: 'no-store' }),
            ]);

            if (capsRes.ok) {
                const data = (await capsRes.json()) as Capability[];
                setCapabilities(data.filter((c) => c.name.toLowerCase() !== 'hanging out'));
            }

            if (sessionsRes && sessionsRes.ok) {
                const allSessions = (await sessionsRes.json()) as SessionWithDetails[];
                const todayStr = new Date().toISOString().split('T')[0];
                const withRsvps = allSessions
                    .filter((s) => s.date >= todayStr && (s.commitments?.length || 0) > 0)
                    .sort((a, b) => a.date.localeCompare(b.date))
                    .slice(0, 4);
                setUpcomingSessions(withRsvps);
            }
        } catch (error) {
            console.error('Error fetching capabilities/sessions', error);
        } finally {
            setIsLoadingCaps(false);
        }
    }, [initialSession]);

    useEffect(() => {
        if (isOpen) {
            void fetchInitialData();
            if (initialSession) {
                applySessionLineup(initialSession);
            }
        } else {
            setStep('capabilities');
            setSelectedCapabilities([]);
            setSelectedCapabilityNames([]);
            setSelectedGenre('Any');
            setTargetSession(null);
            setAddToTargetSession(true);
            setRecommendations([]);
            setSeenTitles([]);
            setSelectedSongs(new Set());
            setSearchError(null);
            setIsSaving(false);
        }
    }, [isOpen, initialSession, fetchInitialData, applySessionLineup]);

    const handleCapabilityToggle = (cap: Capability) => {
        // Keep initialSession context when launched from Session Details so users can tweak instruments
        // and still add straight to that session; only clear quick-loaded session if not launched from one.
        if (!initialSession) {
            setTargetSession(null);
        }
        if (selectedCapabilities.includes(cap.id)) {
            setSelectedCapabilities((prev) => prev.filter((c) => c !== cap.id));
            setSelectedCapabilityNames((prev) => prev.filter((n) => n !== cap.name));
        } else {
            setSelectedCapabilities((prev) => [...prev, cap.id]);
            setSelectedCapabilityNames((prev) => [...prev, cap.name]);
        }
    };

    const runSearch = async (appendMore = false) => {
        if (selectedCapabilityNames.length === 0 || isSearching) return;

        setIsSearching(true);
        setSearchError(null);

        try {
            // Also exclude songs already scheduled on the target session
            const sessionSongTitles = (targetSession?.songs || []).map((s) => s.song_name);
            const excludeTitles = [
                ...new Set([...(appendMore ? seenTitles : []), ...sessionSongTitles]),
            ];

            const res = await fetch('/api/songs/recommend', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    capabilities: selectedCapabilityNames,
                    genre: selectedGenre,
                    excludeTitles,
                }),
            });

            if (!res.ok) {
                const err = await res.json().catch(() => ({}));
                throw new Error(err.error || 'Failed to fetch recommendations');
            }

            const data = (await res.json()) as RecommendedSong[];
            const newLabels = data.map((s) => `${s.title} - ${s.artist}`);
            setSeenTitles((prev) => [...new Set([...prev, ...newLabels])]);
            setRecommendations(data);
            setSelectedSongs(new Set());
            setStep('results');
        } catch (error: unknown) {
            console.error('Search error:', error);
            const message = error instanceof Error ? error.message : 'Something went wrong finding songs.';
            setSearchError(message);
        } finally {
            setIsSearching(false);
        }
    };

    const toggleSongSelection = (index: number) => {
        const newSelected = new Set(selectedSongs);
        if (newSelected.has(index)) {
            newSelected.delete(index);
        } else {
            newSelected.add(index);
        }
        setSelectedSongs(newSelected);
    };

    const handleConfirmAdd = async () => {
        if (isSaving) return;
        const songsToAdd = recommendations.filter((_, index) => selectedSongs.has(index));
        if (songsToAdd.length === 0) return;

        setIsSaving(true);
        try {
            const sessionToAttach = targetSession && addToTargetSession ? targetSession : null;
            await onAddSongs(songsToAdd, selectedCapabilities, sessionToAttach);
            onClose();
        } finally {
            setIsSaving(false);
        }
    };

    const sessionSummary = targetSession ? extractSessionCapabilities(targetSession) : null;
    const formattedTargetDate = targetSession ? formatShortSessionDate(targetSession.date) : null;

    return (
        <Modal
            isOpen={isOpen}
            onClose={onClose}
            title={
                step === 'capabilities'
                    ? formattedTargetDate && initialSession
                        ? `Find Songs • ${formattedTargetDate}`
                        : 'Find Cover Songs by Instrument'
                    : formattedTargetDate && targetSession
                      ? `Recommended Songs • ${formattedTargetDate}`
                      : 'Recommended Cover Songs'
            }
            size="xl"
        >
            <div>
                {step === 'capabilities' ? (
                    <>
                        <p className="text-text-secondary text-sm mb-4">
                            Pick the instruments you have covered and AI will suggest cover songs tailored to your band.
                        </p>

                        {/* Session Lineup Banner when launched from Session Details */}
                        {initialSession && sessionSummary && (
                            <div className="mb-4 p-3 rounded-xl bg-primary/10 border border-primary/40">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="text-xs font-semibold uppercase tracking-wider text-primary">
                                        📅 Lineup Pre-Selected from {formattedTargetDate}
                                    </div>
                                    <span className="text-xs text-text-secondary">
                                        {sessionSummary.playerNames.length > 0
                                            ? `Players: ${sessionSummary.playerNames.join(', ')}`
                                            : 'No players RSVP’d yet — pick instruments below'}
                                    </span>
                                </div>
                            </div>
                        )}

                        {/* Quick-load from Upcoming Session RSVPs (when launched from Song Library) */}
                        {!initialSession && upcomingSessions.length > 0 && (
                            <div className="mb-4 p-3 rounded-xl bg-surface-secondary/50 border border-border">
                                <div className="text-xs font-semibold uppercase tracking-wider text-text-secondary mb-2">
                                    Quick-Load from Upcoming Session RSVPs
                                </div>
                                <div className="flex flex-wrap gap-2">
                                    {upcomingSessions.map((sess) => {
                                        const isLoaded = targetSession?.id === sess.id;
                                        const playerCount = sess.commitments?.length || 0;
                                        return (
                                            <button
                                                key={sess.id}
                                                type="button"
                                                onClick={() => applySessionLineup(sess)}
                                                className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                                                    isLoaded
                                                        ? 'bg-primary text-white border-primary'
                                                        : 'bg-surface text-text-primary border-border hover:border-primary/60 hover:bg-surface-hover'
                                                }`}
                                            >
                                                📅 {formatShortSessionDate(sess.date)} ({playerCount}{' '}
                                                {playerCount === 1 ? 'player' : 'players'})
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>
                        )}

                        {isLoadingCaps ? (
                            <div className="text-center py-8 text-text-secondary">Loading instruments...</div>
                        ) : (
                            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 max-h-[300px] overflow-y-auto mb-5 pr-1">
                                {capabilities.map((cap) => {
                                    const isSelected = selectedCapabilities.includes(cap.id);
                                    return (
                                        <div
                                            key={cap.id}
                                            onClick={() => handleCapabilityToggle(cap)}
                                            className={`
                                                cursor-pointer p-3 rounded-xl border transition-all duration-200 flex flex-col items-center justify-center text-center h-[92px] relative group
                                                ${isSelected
                                                    ? 'bg-primary/15 border-primary shadow-[0_0_15px_rgba(139,92,246,0.3)]'
                                                    : 'bg-surface border-border hover:border-primary/50 hover:bg-surface-hover hover:shadow-lg'
                                                }
                                            `}
                                        >
                                            {isSelected && (
                                                <div className="absolute top-2 right-2 flex items-center justify-center w-5 h-5 bg-primary text-white rounded-full text-xs font-bold">
                                                    ✓
                                                </div>
                                            )}
                                            <div className="absolute top-2 left-2 text-xl">
                                                <CapabilityIcon capability={cap} className="w-6 h-6" />
                                            </div>
                                            <div className="mt-4 font-medium text-text-primary capitalize text-sm">
                                                {cap.name}
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        )}

                        {/* Optional Genre / Vibe */}
                        <div className="mb-5">
                            <div className="text-xs font-semibold uppercase tracking-wider text-text-secondary mb-2">
                                Genre / Vibe (Optional)
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                                {GENRE_OPTIONS.map((genre) => (
                                    <button
                                        key={genre}
                                        type="button"
                                        onClick={() => setSelectedGenre(genre)}
                                        className={`px-2.5 py-1 rounded-full text-xs font-medium border transition-colors cursor-pointer ${
                                            selectedGenre === genre
                                                ? 'bg-primary text-white border-primary'
                                                : 'bg-surface text-text-secondary border-border hover:text-text-primary hover:border-primary/50'
                                        }`}
                                    >
                                        {genre}
                                    </button>
                                ))}
                            </div>
                        </div>

                        {searchError && (
                            <div className="mb-4 text-red-400 text-sm text-center bg-red-500/10 border border-red-500/30 p-2.5 rounded-lg">
                                {searchError}
                            </div>
                        )}

                        <div className="flex items-center justify-between pt-4 border-t border-border gap-3">
                            <Button onClick={onClose} variant="ghost" className="text-text-secondary">
                                Close
                            </Button>
                            <Button
                                onClick={() => void runSearch(false)}
                                disabled={selectedCapabilityNames.length === 0 || isSearching}
                                variant="primary"
                                className="min-w-[160px]"
                            >
                                {isSearching
                                    ? 'Finding Songs...'
                                    : `Find Songs${selectedCapabilityNames.length > 0 ? ` (${selectedCapabilityNames.length})` : ''}`}
                            </Button>
                        </div>
                    </>
                ) : (
                    <>
                        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                            <p className="text-text-secondary text-sm">
                                Matched for{' '}
                                <span className="text-text-primary font-medium capitalize">
                                    {selectedCapabilityNames.join(', ')}
                                </span>
                                {selectedGenre !== 'Any' ? ` • ${selectedGenre}` : ''}. Select songs to add:
                            </p>
                        </div>

                        {searchError && (
                            <div className="mb-4 text-red-400 text-sm text-center bg-red-500/10 border border-red-500/30 p-2.5 rounded-lg">
                                {searchError}
                            </div>
                        )}

                        <div className="space-y-3 max-h-[380px] overflow-y-auto mb-4 pr-1">
                            {recommendations.map((song, index) => {
                                const isSelected = selectedSongs.has(index);
                                return (
                                    <div
                                        key={`${song.title}-${song.artist}-${index}`}
                                        onClick={() => toggleSongSelection(index)}
                                        className={`
                                            flex items-start justify-between gap-3 p-3 rounded-xl border cursor-pointer transition-all
                                            ${isSelected
                                                ? 'bg-primary/15 border-primary'
                                                : 'bg-surface border-border hover:border-primary/40'
                                            }
                                        `}
                                    >
                                        <div className="flex items-start gap-3 min-w-0 flex-1">
                                            <div
                                                className={`
                                                    w-5 h-5 mt-0.5 rounded border flex items-center justify-center shrink-0
                                                    ${isSelected ? 'bg-primary border-primary' : 'border-text-secondary'}
                                                `}
                                            >
                                                {isSelected && <span className="text-white text-xs">✓</span>}
                                            </div>
                                            <div className="min-w-0 flex-1">
                                                <div className="font-semibold text-text-primary truncate">
                                                    {song.title}
                                                </div>
                                                <div className="text-sm text-text-secondary truncate">
                                                    {song.artist}
                                                </div>
                                                {song.reason && (
                                                    <div className="text-xs text-text-secondary/90 mt-1">
                                                        {song.reason}
                                                    </div>
                                                )}
                                            </div>
                                        </div>

                                        <div className="flex items-center gap-3 shrink-0 text-xs pt-0.5">
                                            <div className="text-text-secondary text-right">
                                                <div className="font-medium text-text-primary">{song.key || '-'}</div>
                                                <div>{song.tempo ? `${song.tempo} bpm` : '-'}</div>
                                            </div>
                                            <a
                                                href={song.youtubeUrl}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                onClick={(e) => e.stopPropagation()}
                                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-primary/15 text-primary hover:bg-primary/25 font-medium transition-colors"
                                            >
                                                ▶ Listen
                                            </a>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>

                        {/* Direct-to-session toggle when a session is in context */}
                        {targetSession && formattedTargetDate && (
                            <label className="flex items-center gap-2.5 mb-4 px-3 py-2.5 rounded-xl bg-primary/10 border border-primary/35 cursor-pointer select-none">
                                <input
                                    type="checkbox"
                                    checked={addToTargetSession}
                                    onChange={(e) => setAddToTargetSession(e.target.checked)}
                                    className="w-4 h-4 accent-primary rounded cursor-pointer"
                                />
                                <span className="text-xs md:text-sm text-text-primary font-medium">
                                    Add directly to{' '}
                                    <span className="text-primary font-semibold">{formattedTargetDate}</span>{' '}
                                    session <span className="text-text-secondary font-normal">(also saves to Song Library)</span>
                                </span>
                            </label>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-4 border-t border-border">
                            <div className="flex items-center gap-2">
                                <Button
                                    onClick={() => setStep('capabilities')}
                                    variant="ghost"
                                    className="text-text-secondary"
                                    disabled={isSearching || isSaving}
                                >
                                    Back
                                </Button>
                                <Button
                                    onClick={() => void runSearch(true)}
                                    variant="secondary"
                                    disabled={isSearching || isSaving}
                                >
                                    {isSearching ? 'Finding More...' : 'Find More'}
                                </Button>
                            </div>
                            <Button
                                onClick={() => void handleConfirmAdd()}
                                disabled={selectedSongs.size === 0 || isSearching || isSaving}
                                variant="primary"
                            >
                                {isSaving
                                    ? 'Adding...'
                                    : targetSession && addToTargetSession
                                      ? `Add to Session (${selectedSongs.size})`
                                      : `Add to Library (${selectedSongs.size})`}
                            </Button>
                        </div>
                    </>
                )}
            </div>
        </Modal>
    );
}
