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
    onAddSongs: (songs: RecommendedSong[], capabilityIds: string[]) => void;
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

export default function FindSongModal({ isOpen, onClose, onAddSongs }: FindSongModalProps) {
    const [step, setStep] = useState<'capabilities' | 'results'>('capabilities');
    const [capabilities, setCapabilities] = useState<Capability[]>([]);
    const [selectedCapabilities, setSelectedCapabilities] = useState<string[]>([]);
    const [selectedCapabilityNames, setSelectedCapabilityNames] = useState<string[]>([]);
    const [selectedGenre, setSelectedGenre] = useState<string>('Any');
    const [isLoadingCaps, setIsLoadingCaps] = useState(false);

    // Upcoming sessions with RSVP'd instruments for 1-click lineup loading
    const [upcomingSessions, setUpcomingSessions] = useState<SessionWithDetails[]>([]);
    const [loadedSessionId, setLoadedSessionId] = useState<string | null>(null);

    // Recommendations state
    const [recommendations, setRecommendations] = useState<RecommendedSong[]>([]);
    const [seenTitles, setSeenTitles] = useState<string[]>([]);
    const [isSearching, setIsSearching] = useState(false);
    const [searchError, setSearchError] = useState<string | null>(null);
    const [selectedSongs, setSelectedSongs] = useState<Set<number>>(new Set());

    const fetchInitialData = useCallback(async () => {
        setIsLoadingCaps(true);
        try {
            const [capsRes, sessionsRes] = await Promise.all([
                fetch('/api/capabilities'),
                fetch('/api/sessions', { cache: 'no-store' }),
            ]);

            if (capsRes.ok) {
                const data = (await capsRes.json()) as Capability[];
                setCapabilities(data.filter((c) => c.name.toLowerCase() !== 'hanging out'));
            }

            if (sessionsRes.ok) {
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
    }, []);

    useEffect(() => {
        if (isOpen) {
            void fetchInitialData();
        } else {
            setStep('capabilities');
            setSelectedCapabilities([]);
            setSelectedCapabilityNames([]);
            setSelectedGenre('Any');
            setLoadedSessionId(null);
            setRecommendations([]);
            setSeenTitles([]);
            setSelectedSongs(new Set());
            setSearchError(null);
        }
    }, [isOpen, fetchInitialData]);

    const handleCapabilityToggle = (cap: Capability) => {
        setLoadedSessionId(null);
        if (selectedCapabilities.includes(cap.id)) {
            setSelectedCapabilities((prev) => prev.filter((c) => c !== cap.id));
            setSelectedCapabilityNames((prev) => prev.filter((n) => n !== cap.name));
        } else {
            setSelectedCapabilities((prev) => [...prev, cap.id]);
            setSelectedCapabilityNames((prev) => [...prev, cap.name]);
        }
    };

    const handleLoadSessionLineup = (sess: SessionWithDetails) => {
        const coveredMap = new Map<string, string>();
        for (const commitment of sess.commitments || []) {
            for (const cap of commitment.capabilities || []) {
                if (cap.name.toLowerCase() === 'hanging out') continue;
                coveredMap.set(cap.id, cap.name);
            }
        }
        setSelectedCapabilities([...coveredMap.keys()]);
        setSelectedCapabilityNames([...coveredMap.values()]);
        setLoadedSessionId(sess.id);
        setSearchError(null);
    };

    const runSearch = async (appendMore = false) => {
        if (selectedCapabilityNames.length === 0 || isSearching) return;

        setIsSearching(true);
        setSearchError(null);

        try {
            const res = await fetch('/api/songs/recommend', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    capabilities: selectedCapabilityNames,
                    genre: selectedGenre,
                    excludeTitles: appendMore ? seenTitles : [],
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

    const handleConfirmAdd = () => {
        const songsToAdd = recommendations.filter((_, index) => selectedSongs.has(index));
        onAddSongs(songsToAdd, selectedCapabilities);
        onClose();
    };

    return (
        <Modal
            isOpen={isOpen}
            onClose={onClose}
            title={step === 'capabilities' ? 'Find Cover Songs by Instrument' : 'Recommended Cover Songs'}
            size="xl"
        >
            <div>
                {step === 'capabilities' ? (
                    <>
                        <p className="text-text-secondary text-sm mb-4">
                            Pick the instruments you have covered (or load a lineup from an upcoming session) and AI will suggest cover songs tailored to your band.
                        </p>

                        {/* Quick-load from Upcoming Session RSVPs */}
                        {upcomingSessions.length > 0 && (
                            <div className="mb-4 p-3 rounded-xl bg-surface-secondary/50 border border-border">
                                <div className="text-xs font-semibold uppercase tracking-wider text-text-secondary mb-2">
                                    Quick-Load from Upcoming Session RSVPs
                                </div>
                                <div className="flex flex-wrap gap-2">
                                    {upcomingSessions.map((sess) => {
                                        const isLoaded = loadedSessionId === sess.id;
                                        const playerCount = sess.commitments?.length || 0;
                                        return (
                                            <button
                                                key={sess.id}
                                                type="button"
                                                onClick={() => handleLoadSessionLineup(sess)}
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
                                {selectedGenre !== 'Any' ? ` • ${selectedGenre}` : ''}. Select songs to add to the library:
                            </p>
                        </div>

                        {searchError && (
                            <div className="mb-4 text-red-400 text-sm text-center bg-red-500/10 border border-red-500/30 p-2.5 rounded-lg">
                                {searchError}
                            </div>
                        )}

                        <div className="space-y-3 max-h-[420px] overflow-y-auto mb-6 pr-1">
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

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-4 border-t border-border">
                            <div className="flex items-center gap-2">
                                <Button
                                    onClick={() => setStep('capabilities')}
                                    variant="ghost"
                                    className="text-text-secondary"
                                    disabled={isSearching}
                                >
                                    Back
                                </Button>
                                <Button
                                    onClick={() => void runSearch(true)}
                                    variant="secondary"
                                    disabled={isSearching}
                                >
                                    {isSearching ? 'Finding More...' : 'Find More'}
                                </Button>
                            </div>
                            <Button
                                onClick={handleConfirmAdd}
                                disabled={selectedSongs.size === 0 || isSearching}
                                variant="primary"
                            >
                                Add Selected ({selectedSongs.size})
                            </Button>
                        </div>
                    </>
                )}
            </div>
        </Modal>
    );
}
