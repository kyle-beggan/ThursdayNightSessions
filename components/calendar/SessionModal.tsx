import { useState, useEffect } from 'react';
import dynamic from 'next/dynamic';
import ChatWindow from '@/components/chat/ChatWindow';
import type { RecommendedSong } from '@/components/songs/FindSongModal';

const FindSongModal = dynamic(() => import('@/components/songs/FindSongModal'), { ssr: false });
import { FaInfoCircle, FaComments, FaUserFriends, FaMicrophone, FaCamera, FaEye } from 'react-icons/fa';
import { useSession } from 'next-auth/react';
import { useConfirm } from '@/providers/ConfirmProvider';
import { useToast } from '@/hooks/useToast';
import Modal from '@/components/ui/Modal';
import Button from '@/components/ui/Button';
import { SessionWithDetails, SessionCommitment, Capability, Song, User } from '@/lib/types';
import CapabilityIcon from '@/components/ui/CapabilityIcon';
import { formatDate, formatTime, generateGoogleCalendarLink, downloadICSFile } from '@/lib/utils';
import { createClient } from '@/lib/supabase/client';
import SongPicker from '@/components/ui/SongPicker';
import PhotoGallery from '@/components/session/PhotoGallery';
import VisibilitySelector from '@/components/admin/VisibilitySelector';
import {
    cancelLocalSessionReminder,
    scheduleLocalSessionReminder,
    triggerHaptic,
} from '@/lib/native';

interface SessionModalProps {
    isOpen: boolean;
    onClose: () => void;
    session: SessionWithDetails;
    onUpdate: () => void;
    initialTab?: 'details' | 'chat';
    initialSubTab?: 'players' | 'recordings' | 'photos';
    notificationNotice?: string | null;
    highlightUserId?: string | null;
    onDismissNotice?: () => void;
}

export default function SessionModal({
    isOpen,
    onClose,
    session,
    onUpdate,
    initialTab = 'details',
    initialSubTab = 'players',
    notificationNotice = null,
    highlightUserId = null,
    onDismissNotice,
}: SessionModalProps) {
    const toast = useToast();
    const { confirm } = useConfirm();
    const { data: sessionData } = useSession();
    const userId = sessionData?.user?.id;
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-ignore
    const userType = sessionData?.user?.userType;
    const isAdmin = userType === 'admin';
    const userCommitment = session.commitments?.find((c: SessionCommitment) => c.user_id === userId);
    const isCommitted = !!userCommitment;
    const [isCommitting, setIsCommitting] = useState(false);

    const [step, setStep] = useState<'details' | 'rsvp'>('details');
    const [rsvpStatus, setRsvpStatus] = useState<'confirmed' | 'maybe'>('confirmed');
    const [userCapabilities, setUserCapabilities] = useState<Capability[]>([]);
    const [selectedCapabilities, setSelectedCapabilities] = useState<string[]>([]);
    const [isLoadingCapabilities, setIsLoadingCapabilities] = useState(false);
    const [isUploading, setIsUploading] = useState(false);
    const [uploadError, setUploadError] = useState<string | null>(null);
    const [isFindSongModalOpen, setIsFindSongModalOpen] = useState(false);
    const [mainTab, setMainTab] = useState<'details' | 'chat'>(initialTab);

    useEffect(() => {
        if (isOpen) {
            setMainTab(initialTab);
            if (initialSubTab) {
                setSubTab(initialSubTab);
            } else if (notificationNotice || highlightUserId) {
                setSubTab('players');
            }
        }
    }, [isOpen, initialTab, initialSubTab, notificationNotice, highlightUserId]);
    const [subTab, setSubTab] = useState<'players' | 'recordings' | 'photos' | 'visibility'>('players');

    // Visibility State
    const [allUsers, setAllUsers] = useState<User[]>([]);
    const [isPublic, setIsPublic] = useState(session.is_public !== false);
    const [visibleUserIds, setVisibleUserIds] = useState<string[]>([]);

    const fetchUsers = async () => {
        try {
            const res = await fetch('/api/admin/users');
            if (res.ok) {
                const data = await res.json();
                const approvedUsers = data.filter((u: User) => u.status === 'approved');
                setAllUsers(approvedUsers);
                return approvedUsers as User[];
            }
        } catch (error) {
            console.error('Error fetching users:', error);
        }
        return [];
    };

    // Fetch users when modal opens
    useEffect(() => {
        if (isOpen && isAdmin) {
            fetchUsers();
        }
    }, [isOpen, isAdmin]);

    // Sync visibility state from the session prop
    useEffect(() => {
        if (isOpen) {
            setIsPublic(session.is_public !== false);
            const dbVisibility = (session as SessionWithDetails & { visibility?: { user_id: string }[] }).visibility || [];
            const explicitIds = dbVisibility.map((v) => v.user_id) || [];
            
            if (explicitIds.length > 0) {
                setVisibleUserIds(explicitIds);
            } else if (allUsers.length > 0) {
                const adminIds = allUsers.filter(u => u.user_type === 'admin').map(u => u.id);
                setVisibleUserIds(adminIds);
            }
        }
    }, [isOpen, session, allUsers]);

    const handleVisibilityChange = async (newIsPublic: boolean, newSelectedIds: string[]) => {
        setIsPublic(newIsPublic);
        setVisibleUserIds(newSelectedIds);

        try {
            const res = await fetch(`/api/sessions/${session.id}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    is_public: newIsPublic,
                    visible_user_ids: newSelectedIds
                })
            });

            if (res.ok) {
                toast.success('Visibility updated');
                onUpdate();
            } else {
                toast.error('Failed to update visibility');
            }
        } catch (error) {
            console.error('Error updating visibility:', error);
            toast.error('Failed to update visibility');
        }
    };

    // Admin Song Management State
    const [isPickerOpen, setIsPickerOpen] = useState(false);

    const fetchUserCapabilities = async () => {
        setIsLoadingCapabilities(true);
        try {
            const res = await fetch('/api/capabilities');
            if (res.ok) {
                const data = await res.json();
                setUserCapabilities(data || []);
                // If user has only one capability, pre-select it
                if (data?.length === 1) {
                    setSelectedCapabilities([data[0].id]);
                }
            }
        } catch (error) {
            console.error('Error fetching capabilities:', error);
        } finally {
            setIsLoadingCapabilities(false);
        }
    };

    const handleRsvpClick = () => {
        if (userCapabilities.length === 0) {
            fetchUserCapabilities();
        }
        setRsvpStatus('confirmed');
        setStep('rsvp');
    };

    const handleEditRsvp = () => {
        if (userCapabilities.length === 0) {
            fetchUserCapabilities();
        }
        if (userCommitment?.capabilities) {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const ids = userCommitment.capabilities.map((c: any) => c.id);
            setSelectedCapabilities(ids);
        }
        setRsvpStatus(userCommitment?.status || 'confirmed');
        setStep('rsvp');
    };

    const HANGING_OUT_ID = '117ce120-30a1-4cbc-97d3-32b8d2990616';
    const handleCapabilityToggle = async (capId: string) => {
        if (capId === HANGING_OUT_ID && !selectedCapabilities.includes(HANGING_OUT_ID)) {
            // Selecting Hanging Out
            const confirmed = await confirm({
                title: 'Hanging Out?',
                message: "If you're coming, it's implied that you're hanging out. You should only select 'Hanging Out' if that's all you intend to do.",
                confirmLabel: 'Confirm',
                variant: 'primary'
            });

            if (confirmed) {
                setSelectedCapabilities([HANGING_OUT_ID]);
            }
            return;
        }

        setSelectedCapabilities(prev => {
            if (prev.includes(capId)) {
                return prev.filter(id => id !== capId);
            } else {
                // If we're selecting something else, make sure Hanging Out is NOT selected
                // (Though with the UI changes below it should be disabled anyway)
                return [...prev.filter(id => id !== HANGING_OUT_ID), capId];
            }
        });
    };

    const [validationError, setValidationError] = useState<string | null>(null);

    const handleConfirmRsvp = async () => {
        if (!userId) return;

        setIsCommitting(true);
        setValidationError(null);
        try {
            const response = await fetch('/api/commitments', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    session_id: session.id,
                    user_id: userId,
                    capability_ids: selectedCapabilities,
                    status: rsvpStatus
                }),
            });

            if (response.ok) {
                void triggerHaptic('success');
                if (rsvpStatus === 'confirmed') {
                    const scheduled = await scheduleLocalSessionReminder({
                        id: session.id,
                        date: session.date,
                        start_time: session.start_time,
                        hoursBefore: 2,
                    });
                    if (scheduled) {
                        toast.success("RSVP confirmed! We'll remind you 2 hours before start time.");
                    }
                } else {
                    void cancelLocalSessionReminder(session.id);
                }
                onUpdate();
                handleClose();
            } else {
                const data = await response.json();
                setValidationError(data.error || 'Failed to confirm RSVP');
            }
        } catch (error) {
            console.error('Error confirming RSVP:', error);
            setValidationError('An unexpected error occurred');
        } finally {
            setIsCommitting(false);
        }
    };

    const handleCancelRsvp = async () => {
        if (!userId) return;

        setIsCommitting(true);
        try {
            const response = await fetch('/api/commitments', {
                method: 'DELETE',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    session_id: session.id,
                    user_id: userId,
                }),
            });

            if (response.ok) {
                void triggerHaptic('light');
                void cancelLocalSessionReminder(session.id);
                onUpdate();
                handleClose();
            }
        } catch (error) {
            console.error('Error cancelling RSVP:', error);
        } finally {
            setIsCommitting(false);
        }
    };

    const handleClose = () => {
        if (isFindSongModalOpen) return;
        setStep('details');
        setSelectedCapabilities([]);
        setIsPickerOpen(false);
        onClose();
    };

    const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
        if (!e.target.files || e.target.files.length === 0) return;
        const file = e.target.files[0];

        setIsUploading(true);
        setUploadError(null);

        try {
            const supabase = createClient();
            const fileExt = file.name.split('.').pop();
            const fileName = `${session.id}/${Date.now()}.${fileExt}`;

            // 1. Get signed upload URL from key API (bypassing RLS issues for Supabase Auth vs NextAuth)
            const signRes = await fetch('/api/recordings/sign', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ fileName, fileType: file.type })
            });

            if (!signRes.ok) throw new Error('Failed to get upload permission');
            const { token, path } = await signRes.json();

            // 2. Upload to Supabase using the signed URL/token
            const { error: uploadError } = await supabase.storage
                .from('recordings')
                .uploadToSignedUrl(path, token, file);

            if (uploadError) throw uploadError;

            // 3. Get public URL for saving
            const { data: { publicUrl } } = supabase.storage
                .from('recordings')
                .getPublicUrl(path);

            // 4. Save metadata to DB
            const res = await fetch('/api/recordings', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    session_id: session.id,
                    url: publicUrl,
                    title: file.name
                })
            });

            if (!res.ok) throw new Error('Failed to save metadata');

            void triggerHaptic('success');
            onUpdate();
        } catch (error) {
            console.error('Upload failed:', error);
            setUploadError('Failed to upload recording. Please try again.');
        } finally {
            setIsUploading(false);
            // Reset file input
            if (e.target) e.target.value = '';
        }
    };

    // --- Song Management ---
    const handleAddSong = async (song: Song) => {
        try {
            // Construct new songs list
            const currentSongs = session.songs || [];

            // Avoid duplicates? Or allow? Assuming unique by name for now based on API/Types
            if (currentSongs.find(s => s.id === song.id)) {
                toast.error('Song already in session');
                return;
            }

            const newSongs = [
                ...currentSongs.map(s => ({ song_name: s.song_name, song_url: s.song_url })),
                { song_name: song.title, song_url: song.resource_url }
            ];

            const res = await fetch(`/api/sessions/${session.id}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ songs: newSongs })
            });

            if (res.ok) {
                void triggerHaptic('success');
                toast.success('Song added to session');
                onUpdate();
                setIsPickerOpen(false);
            } else {
                toast.error('Failed to add song');
            }
        } catch (error) {
            console.error('Error adding song to session:', error);
            toast.error('Failed to add song');
        }
    };

    const handleAddRecommendedSongs = async (
        recommendedSongs: RecommendedSong[],
        capabilityIds: string[],
        targetSession?: SessionWithDetails | null
    ) => {
        try {
            // 1. Save each recommended song to the Song Library (with matched instrument requirements)
            await Promise.all(
                recommendedSongs.map((song) =>
                    fetch('/api/songs', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            title: song.title,
                            artist: song.artist,
                            key: song.key,
                            tempo: song.tempo,
                            resource_url: song.youtubeUrl,
                            capabilities: capabilityIds,
                        }),
                    })
                )
            );

            // 2. If user opted to add directly to this session, attach them to session_songs
            if (targetSession) {
                const currentSongs = session.songs || [];
                const existingNames = new Set(
                    currentSongs.map((s) => s.song_name.trim().toLowerCase())
                );
                const additions = recommendedSongs
                    .filter((s) => !existingNames.has(s.title.trim().toLowerCase()))
                    .map((s) => ({ song_name: s.title, song_url: s.youtubeUrl }));

                const newSongs = [
                    ...currentSongs.map((s) => ({ song_name: s.song_name, song_url: s.song_url })),
                    ...additions,
                ];

                const res = await fetch(`/api/sessions/${session.id}`, {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ songs: newSongs }),
                });

                if (res.ok) {
                    void triggerHaptic('success');
                    toast.success(
                        `Added ${recommendedSongs.length} ${recommendedSongs.length === 1 ? 'song' : 'songs'} to this session & Song Library!`
                    );
                    onUpdate();
                } else {
                    toast.error('Saved to Song Library, but failed to add to session.');
                }
            } else {
                toast.success(
                    `Added ${recommendedSongs.length} ${recommendedSongs.length === 1 ? 'song' : 'songs'} to Song Library!`
                );
            }
        } catch (error) {
            console.error('Error adding recommended songs:', error);
            toast.error('Failed to add recommended songs.');
        }
    };

    const handleRemoveSong = async (songName: string) => {
        if (!await confirm({
            title: 'Remove Song',
            message: `Are you sure you want to remove "${songName}" from this session?`,
            confirmLabel: 'Remove',
            variant: 'danger'
        })) return;

        try {
            const currentSongs = session.songs || [];
            const newSongs = currentSongs
                .filter(s => s.song_name !== songName)
                .map(s => ({ song_name: s.song_name, song_url: s.song_url }));

            const res = await fetch(`/api/sessions/${session.id}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ songs: newSongs })
            });

            if (res.ok) {
                toast.success('Song removed from session');
                onUpdate();
            } else {
                toast.error('Failed to remove song');
            }
        } catch (error) {
            console.error('Error removing song from session:', error);
            toast.error('Failed to remove song');
        }
    };

    const handleDeleteRecording = async (recordingId: string, title: string) => {
        if (!await confirm({
            title: 'Delete Recording',
            message: `Are you sure you want to delete recording "${title}"? This action cannot be undone.`,
            confirmLabel: 'Delete',
            variant: 'danger'
        })) return;

        try {
            const res = await fetch(`/api/recordings/${recordingId}`, {
                method: 'DELETE',
            });

            if (res.ok) {
                toast.success('Recording deleted');
                onUpdate();
            } else {
                const data = await res.json();
                console.error('Delete failed response:', data);
                toast.error(data.error || 'Failed to delete recording');
            }
        } catch (error) {
            console.error('Error deleting recording:', error);
            toast.error('Failed to delete recording');
        }
    };

    const handleDownload = async (url: string, filename: string) => {
        try {
            const response = await fetch(url);
            const blob = await response.blob();
            const blobUrl = window.URL.createObjectURL(blob);

            const link = document.createElement('a');
            link.href = blobUrl;
            link.download = filename;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            window.URL.revokeObjectURL(blobUrl);
        } catch (error) {
            console.error('Download failed:', error);
            window.open(url, '_blank');
        }
    };

    return (
        <>
        <Modal isOpen={isOpen} onClose={handleClose} title={step === 'details' ? "Session Details" : "Confirm RSVP"} size="xl" className="!p-5 h-[85vh] md:h-[80vh] flex flex-col">
            <div className="flex-1 flex flex-col min-h-0" onClick={(e) => e.stopPropagation()}>
                {step === 'details' && (
                    <div className="flex p-1 bg-surface-secondary/30 border border-border rounded-xl mb-6 shrink-0">
                        <button
                            type="button"
                            className={`flex-1 px-4 py-3 text-lg font-bold rounded-lg transition-all duration-300 flex items-center justify-center gap-2 ${mainTab === 'details'
                                ? 'bg-primary text-white shadow-[0_0_20px_rgba(139,92,246,0.4)] scale-[1.02]'
                                : 'text-text-secondary hover:text-text-primary hover:bg-surface-hover'
                                }`}
                            onClick={() => setMainTab('details')}
                        >
                            <FaInfoCircle className="w-4 h-4" />
                            Details
                        </button>
                        <button
                            type="button"
                            className={`flex-1 px-4 py-3 text-lg font-bold rounded-lg transition-all duration-300 flex items-center justify-center gap-2 ${mainTab === 'chat'
                                ? 'bg-primary text-white shadow-[0_0_20px_rgba(139,92,246,0.4)] scale-[1.02]'
                                : 'text-text-secondary hover:text-text-primary hover:bg-surface-hover'
                                }`}
                            onClick={() => setMainTab('chat')}
                        >
                            <FaComments className="w-4 h-4" />
                            Chat
                        </button>
                    </div>
                )}

                {step === 'details' ? (
                    <>
                        {mainTab === 'chat' ? (
                            <div className="flex-1 min-h-0">
                                <ChatWindow sessionId={session.id} className="h-full border-0" />
                            </div>
                        ) : (
                            <div className="space-y-4 overflow-y-auto flex-1 pr-2 min-h-0">
                                {notificationNotice && (
                                    <div className="flex items-start justify-between gap-3 rounded-xl border border-primary/50 bg-primary/15 px-3.5 py-2.5 text-sm text-text-primary shadow-sm">
                                        <div className="flex items-start gap-2 min-w-0">
                                            <span className="text-base leading-none mt-0.5 shrink-0" aria-hidden="true">🔔</span>
                                            <div className="min-w-0">
                                                <div className="text-[11px] font-semibold uppercase tracking-wide text-primary">
                                                    Session RSVP Update
                                                </div>
                                                <div className="font-medium text-text-primary break-words">
                                                    {notificationNotice}
                                                </div>
                                            </div>
                                        </div>
                                        {onDismissNotice && (
                                            <button
                                                type="button"
                                                onClick={onDismissNotice}
                                                aria-label="Dismiss notification"
                                                className="text-text-secondary hover:text-text-primary px-1 text-sm leading-none cursor-pointer shrink-0"
                                            >
                                                ✕
                                            </button>
                                        )}
                                    </div>
                                )}

                                {/* Date and Time */}
                                <div>
                                    <h4 className="text-base font-bold text-text-primary mb-1">Date & Time</h4>
                                    <p className="text-text-primary text-sm">
                                        {formatDate(session.date)} • {formatTime(session.start_time)} - {formatTime(session.end_time)} EST
                                    </p>
                                    <div className="flex gap-2 mt-2">
                                        <Button
                                            size="sm"
                                            variant="primary"
                                            className="text-xs h-7 px-2 flex items-center gap-1"
                                            onClick={() => window.open(generateGoogleCalendarLink(session), '_blank')}
                                        >
                                            <span className="text-sm">📅</span>
                                            Google
                                        </Button>
                                        <Button
                                            size="sm"
                                            variant="primary"
                                            className="text-xs h-7 px-2 flex items-center gap-1"
                                            onClick={() => downloadICSFile(session)}
                                        >
                                            <span className="text-sm">📥</span>
                                            iCal / Outlook
                                        </Button>
                                    </div>
                                </div>

                                {/* Songs */}
                                <div className="flex-1 min-h-[120px]">
                                    <div className="flex items-center justify-between mb-2 pt-[20px] gap-2">
                                        <h4 className="text-base font-bold text-text-primary">Songs</h4>
                                        {!isPickerOpen && (
                                            <div className="flex items-center gap-2">
                                                <button
                                                    type="button"
                                                    className="cursor-pointer inline-flex items-center justify-center rounded-lg font-medium transition-colors text-xs h-6 px-2 text-primary bg-surface border border-border hover:bg-primary/10"
                                                    onClick={() => setIsFindSongModalOpen(true)}
                                                >
                                                    ✨ Find Songs
                                                </button>
                                                {isAdmin && (
                                                    <button
                                                        type="button"
                                                        className="cursor-pointer inline-flex items-center justify-center rounded-lg font-medium transition-colors text-xs h-6 px-2 text-primary bg-surface border border-border hover:bg-primary/10"
                                                        onClick={() => setIsPickerOpen(true)}
                                                    >
                                                        + Add Song
                                                    </button>
                                                )}
                                            </div>
                                        )}
                                    </div>

                                    {/* Song Picker */}
                                    {isPickerOpen && (
                                        <div className="mb-4">
                                            <SongPicker
                                                onSelect={handleAddSong}
                                                onCancel={() => setIsPickerOpen(false)}
                                            />
                                        </div>
                                    )}

                                    {session.songs && session.songs.length > 0 ? (
                                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                            {session.songs.map((song) => (
                                                <div key={song.id || song.song_name} className="bg-primary/20 rounded-lg p-3 border border-border flex items-center justify-between gap-2 hover:bg-primary/30 hover:border-primary/50 transition-colors group relative">

                                                    {isAdmin && (
                                                        <button
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                handleRemoveSong(song.song_name);
                                                            }}
                                                            className="absolute -top-2 -right-2 w-5 h-5 bg-surface border border-border rounded-full text-xs text-text-secondary hover:text-red-500 hover:border-red-500 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center shadow-md z-10"
                                                            title="Remove song"
                                                        >
                                                            ✕
                                                        </button>
                                                    )}

                                                    <div className="min-w-0 flex-1">
                                                        <div className="font-medium text-text-primary mb-0.5 truncate text-sm" title={song.song_name}>{song.song_name}</div>
                                                        {song.song_artist && (
                                                            <div className="text-xs text-text-secondary truncate" title={song.song_artist}>{song.song_artist}</div>
                                                        )}
                                                    </div>
                                                    {song.song_url && (
                                                        <a
                                                            href={song.song_url}
                                                            target="_blank"
                                                            rel="noopener noreferrer"
                                                            className="shrink-0"
                                                        >
                                                            <Button variant="primary" className="w-8 h-8 p-0 flex items-center justify-center rounded-full flex-shrink-0">
                                                                <span className="text-xs">▶</span>
                                                            </Button>
                                                        </a>
                                                    )}
                                                </div>
                                            ))}
                                        </div>
                                    ) : (
                                        !isPickerOpen && <p className="text-text-secondary italic text-xs">Songs TBD</p>
                                    )}
                                </div>

                                {/* Tabs for Details */}
                                <div className="flex gap-2 p-1 bg-surface-secondary/30 border border-border rounded-xl mb-4 shrink-0 overflow-x-auto">
                                    <button
                                        type="button"
                                        className={`flex-1 min-w-0 md:min-w-[100px] px-2 md:px-3 py-2 text-xs md:text-sm font-bold rounded-lg transition-all duration-300 flex items-center justify-center gap-1.5 md:gap-2 ${subTab === 'players'
                                            ? 'bg-primary text-white shadow-[0_0_20px_rgba(139,92,246,0.4)] scale-[1.02]'
                                            : 'text-text-secondary hover:text-text-primary hover:bg-surface-hover'
                                            }`}
                                        onClick={() => setSubTab('players')}
                                    >
                                        <FaUserFriends className="w-3.5 h-3.5" />
                                        Players ({session.commitments?.length || 0})
                                    </button>
                                    <button
                                        type="button"
                                        className={`flex-1 min-w-0 md:min-w-[100px] px-2 md:px-3 py-2 text-xs md:text-sm font-bold rounded-lg transition-all duration-300 flex items-center justify-center gap-1.5 md:gap-2 ${subTab === 'recordings'
                                            ? 'bg-primary text-white shadow-[0_0_20px_rgba(139,92,246,0.4)] scale-[1.02]'
                                            : 'text-text-secondary hover:text-text-primary hover:bg-surface-hover'
                                            }`}
                                        onClick={() => setSubTab('recordings')}
                                    >
                                        <FaMicrophone className="w-3.5 h-3.5" />
                                        Recordings ({session.recordings?.length || 0})
                                    </button>
                                    <button
                                        type="button"
                                        className={`flex-1 min-w-0 md:min-w-[100px] px-2 md:px-3 py-2 text-xs md:text-sm font-bold rounded-lg transition-all duration-300 flex items-center justify-center gap-1.5 md:gap-2 ${subTab === 'photos'
                                            ? 'bg-primary text-white shadow-[0_0_20px_rgba(139,92,246,0.4)] scale-[1.02]'
                                            : 'text-text-secondary hover:text-text-primary hover:bg-surface-hover'
                                            }`}
                                        onClick={() => setSubTab('photos')}
                                    >
                                        <FaCamera className="w-3.5 h-3.5" />
                                        Photos ({session.photos?.length || 0})
                                    </button>
                                    {isAdmin && (
                                        <button
                                            type="button"
                                            className={`flex-1 min-w-0 md:min-w-[100px] px-2 md:px-3 py-2 text-xs md:text-sm font-bold rounded-lg transition-all duration-300 flex items-center justify-center gap-1.5 md:gap-2 ${subTab === 'visibility'
                                                ? 'bg-primary text-white shadow-[0_0_20px_rgba(139,92,246,0.4)] scale-[1.02]'
                                                : 'text-text-secondary hover:text-text-primary hover:bg-surface-hover'
                                                }`}
                                            onClick={() => setSubTab('visibility')}
                                        >
                                            <FaEye className="w-3.5 h-3.5" />
                                            Visibility
                                        </button>
                                    )}
                                </div>

                                {/* Committed Players */}
                                {subTab === 'players' && (
                                    <div>
                                        {(() => {
                                            const confirmed = session.commitments?.filter(c => !c.status || c.status === 'confirmed') || [];
                                            const maybe = session.commitments?.filter(c => c.status === 'maybe') || [];

                                            const renderPlayerCard = (commitment: SessionWithDetails['commitments'][0]) => {
                                                const isHighlighted = Boolean(highlightUserId && commitment.user_id === highlightUserId);
                                                return (
                                                    <div
                                                        key={commitment.id}
                                                        className={`rounded-lg p-2 transition-all duration-200 group flex flex-col items-center text-center ${
                                                            isHighlighted
                                                                ? 'bg-primary/30 border-2 border-primary ring-2 ring-primary/40 shadow-[0_0_20px_rgba(139,92,246,0.45)]'
                                                                : 'bg-primary/20 border border-primary/20 hover:bg-primary/30 hover:border-primary/50 hover:shadow-[0_0_15px_rgba(139,92,246,0.5)]'
                                                        }`}
                                                    >
                                                        {isHighlighted && (
                                                            <span className="mb-1 inline-block rounded-full bg-primary px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">
                                                                New RSVP
                                                            </span>
                                                        )}
                                                        <div className="font-medium text-text-primary mb-1 w-full truncate text-sm">
                                                            {commitment.user?.name}
                                                        </div>
                                                        <div className="flex flex-wrap gap-1 justify-center">
                                                            {(commitment.capabilities || []).map((cap) => (
                                                                <span
                                                                    key={cap.id}
                                                                    className="inline-flex items-center gap-1 px-2 py-0.5 bg-primary/20 text-primary text-xs rounded-full"
                                                                >
                                                                    <CapabilityIcon capability={cap} className="w-3 h-3" />
                                                                    <span className="capitalize">{cap.name}</span>
                                                                </span>
                                                            ))}
                                                        </div>
                                                    </div>
                                                );
                                            };

                                            return (
                                                <div className="space-y-6">
                                                    {/* Definitely In Section */}
                                                    <div>
                                                        <h4 className="text-base font-bold text-text-primary mb-2 flex items-center gap-2">
                                                            Definitely In
                                                            <span className="text-xs font-normal text-text-secondary bg-surface-tertiary px-2 py-0.5 rounded-full">
                                                                {confirmed.length}
                                                            </span>
                                                        </h4>
                                                        {confirmed.length > 0 ? (
                                                            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                                                                {confirmed.map(renderPlayerCard)}
                                                            </div>
                                                        ) : (
                                                            <p className="text-text-secondary text-xs italic">No confirmed players yet.</p>
                                                        )}
                                                    </div>

                                                    {/* Maybe Section */}
                                                    {maybe.length > 0 && (
                                                        <div className="pt-2 border-t border-border/30">
                                                            <h4 className="text-base font-bold text-yellow-500 mb-2 flex items-center gap-2">
                                                                Maybe
                                                                <span className="text-xs font-normal text-text-secondary bg-surface-tertiary px-2 py-0.5 rounded-full">
                                                                    {maybe.length}
                                                                </span>
                                                            </h4>
                                                            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                                                                {maybe.map(renderPlayerCard)}
                                                            </div>
                                                        </div>
                                                    )}
                                                </div>
                                            );
                                        })()}
                                    </div>
                                )}

                                {/* Recordings */}
                                {subTab === 'recordings' && (
                                    <div className="flex-1 min-h-[100px]">
                                        <div className="flex items-center justify-between mb-2 pt-[20px]">
                                            <h4 className="text-base font-bold text-text-primary">
                                                Recordings ({session.recordings?.length || 0})
                                            </h4>
                                            {isAdmin && (
                                                <div className="relative">
                                                    <input
                                                        type="file"
                                                        accept="audio/*,video/*"
                                                        onChange={handleFileUpload}
                                                        disabled={isUploading}
                                                        className="hidden"
                                                        id="recording-upload"
                                                    />
                                                    <label
                                                        htmlFor="recording-upload"
                                                        className={`
                                            cursor-pointer inline-flex items-center justify-center rounded-lg font-medium transition-colors
                                            text-xs h-6 px-2 text-primary bg-surface border border-border hover:bg-primary/10
                                            ${isUploading ? 'opacity-50 cursor-not-allowed' : ''}
                                        `}
                                                    >
                                                        {isUploading ? (
                                                            <span className="flex items-center gap-2">
                                                                <svg className="animate-spin h-4 w-4 text-text-primary" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                                                                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                                                                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                                                                </svg>
                                                                <span>Uploading...</span>
                                                            </span>
                                                        ) : (
                                                            '+ Add Recording'
                                                        )}
                                                    </label>
                                                </div>
                                            )}
                                        </div>

                                        {uploadError && (
                                            <div className="text-red-500 text-xs mb-2">{uploadError}</div>
                                        )}

                                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                            {session.recordings && session.recordings.length > 0 ? (
                                                session.recordings.map((rec) => (
                                                    <div key={rec.id} className="bg-primary/20 rounded-lg p-3 border border-border flex items-center justify-between gap-2 hover:bg-primary/30 hover:border-primary/50 transition-colors group relative">
                                                        {isAdmin && (
                                                            <button
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    handleDeleteRecording(rec.id, rec.title);
                                                                }}
                                                                className="absolute -top-2 -right-2 w-5 h-5 bg-surface border border-border rounded-full text-xs text-text-secondary hover:text-red-500 hover:border-red-500 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center shadow-md z-10"
                                                                title="Delete recording"
                                                            >
                                                                ✕
                                                            </button>
                                                        )}
                                                        <div className="font-medium text-text-primary truncate mb-0 text-xs min-w-0 flex-1" title={rec.title}>
                                                            {rec.title}
                                                        </div>
                                                        <div className="flex gap-2 shrink-0">
                                                            <a
                                                                href={rec.url}
                                                                target="_blank"
                                                                rel="noopener noreferrer"
                                                            >
                                                                <Button variant="primary" className="w-8 h-8 p-0 flex items-center justify-center rounded-full flex-shrink-0" title="Play">
                                                                    <span className="text-xs">▶</span>
                                                                </Button>
                                                            </a>
                                                            <Button
                                                                variant="primary"
                                                                className="w-8 h-8 p-0 flex items-center justify-center rounded-full flex-shrink-0"
                                                                onClick={() => handleDownload(rec.url, rec.title)}
                                                                title="Download"
                                                            >
                                                                <span className="text-xs">⬇</span>
                                                            </Button>
                                                        </div>
                                                    </div>
                                                ))
                                            ) : (
                                                <div className="col-span-1 md:col-span-3 text-center py-8 bg-surface rounded-xl border border-border border-dashed">
                                                    <p className="text-text-secondary text-sm">No recordings yet.</p>
                                                    <p className="text-text-tertiary text-xs mt-1">Upload a recording to share the memory!</p>
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                )}

                                {/* Photo Gallery */}
                                {subTab === 'photos' && (
                                    <div className="flex-1 min-h-[100px] border-t border-border/50 pt-4 mt-2">
                                        <PhotoGallery sessionId={session.id} onUpdate={onUpdate} />
                                    </div>
                                )}

                                {/* Session Visibility */}
                                {subTab === 'visibility' && isAdmin && (
                                    <div className="flex-1 min-h-[100px] border-t border-border/50 pt-4 mt-2">
                                        <VisibilitySelector
                                            users={allUsers}
                                            selectedUserIds={visibleUserIds}
                                            isPublic={isPublic}
                                            onChange={handleVisibilityChange}
                                        />
                                    </div>
                                )}
                            </div>
                        )}
                        <div className="flex justify-center gap-3 pt-4 border-t border-border mt-auto shrink-0">
                            {isCommitted ? (
                                <>
                                    <Button
                                        onClick={handleEditRsvp}
                                        type="button"
                                        variant="secondary"
                                        disabled={isCommitting}
                                        className="w-[150px]"
                                    >
                                        Edit RSVP
                                    </Button>
                                    <Button
                                        onClick={handleCancelRsvp}
                                        type="button"
                                        variant="danger"
                                        disabled={isCommitting}
                                        className="w-[150px]"
                                    >
                                        {isCommitting ? 'Cancelling...' : 'Cancel RSVP'}
                                    </Button>
                                </>
                            ) : (
                                <Button
                                    onClick={handleRsvpClick}
                                    type="button"
                                    variant="primary"
                                    disabled={isCommitting}
                                    className="w-[150px]"
                                >
                                    RSVP
                                </Button>
                            )}
                            <Button
                                onClick={handleClose}
                                type="button"
                                variant="ghost"
                                className="w-[150px] bg-surface-secondary hover:bg-surface-hover text-text-primary border border-border"
                            >
                                Close
                            </Button>
                        </div>
                    </>
                ) : (
                    <>
                        {/* RSVP Step Content - Wrapped in scroll view */}
                        <div className="flex-1 overflow-y-auto min-h-0">
                            <div className="bg-surface/50 rounded-lg p-4 mb-4">
                                <p className="text-text-primary mb-4">
                                    Are you definitely in or just a maybe?
                                </p>
                                <div className="flex gap-3 mb-6">
                                    <button
                                        type="button"
                                        onClick={() => setRsvpStatus('confirmed')}
                                        className={`flex-1 py-3 px-4 rounded-lg font-bold border transition-all ${rsvpStatus === 'confirmed'
                                            ? 'bg-primary text-white border-primary shadow-[0_0_15px_rgba(139,92,246,0.4)]'
                                            : 'bg-surface-secondary text-text-secondary border-transparent hover:bg-surface-tertiary'
                                            }`}
                                    >
                                        Definitely In
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setRsvpStatus('maybe')}
                                        className={`flex-1 py-3 px-4 rounded-lg font-bold border transition-all ${rsvpStatus === 'maybe'
                                            ? 'bg-yellow-500/20 text-yellow-500 border-yellow-500 shadow-[0_0_15px_rgba(234,179,8,0.2)]'
                                            : 'bg-surface-secondary text-text-secondary border-transparent hover:bg-surface-tertiary'
                                            }`}
                                    >
                                        Maybe
                                    </button>
                                </div>

                                <p className="text-text-primary mb-4">
                                    What will you be playing/doing for this session?
                                </p>

                                {isLoadingCapabilities ? (
                                    <div className="text-center py-4 text-text-secondary">Loading capabilities...</div>
                                ) : (
                                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                                        {userCapabilities.map(cap => {
                                            const isSelected = selectedCapabilities.includes(cap.id);
                                            const isHangingOutSelected = selectedCapabilities.includes(HANGING_OUT_ID);
                                            const isDisabled = isHangingOutSelected && cap.id !== HANGING_OUT_ID;

                                            return (
                                                <div
                                                    key={cap.id}
                                                    onClick={() => !isDisabled && handleCapabilityToggle(cap.id)}
                                                    className={`
                                                cursor-pointer flex items-center gap-2 p-3 rounded-lg border transition-colors relative group min-h-[48px]
                                                ${isSelected
                                                            ? 'bg-primary/10 border-primary'
                                                            : 'bg-surface-secondary border-transparent hover:bg-surface-tertiary'
                                                        }
                                                ${isDisabled ? 'opacity-50 cursor-not-allowed grayscale' : ''}
                                            `}
                                                >
                                                    <div className="w-5 h-5 flex items-center justify-center">
                                                        <CapabilityIcon capability={cap} className="w-5 h-5" />
                                                    </div>
                                                    <span className="text-sm font-medium text-text-primary capitalize">{cap.name}</span>
                                                    {isSelected && (
                                                        <div className="ml-auto flex items-center justify-center w-5 h-5 text-primary text-xs font-bold">
                                                            ✓
                                                        </div>
                                                    )}
                                                </div>
                                            );
                                        })}

                                        {userCapabilities.length === 0 && (
                                            <p className="text-text-secondary text-sm col-span-full text-center py-4 italic">
                                                No capabilities found.
                                            </p>
                                        )}
                                    </div>
                                )}
                            </div>

                            {validationError && (
                                <div className="text-red-500 text-sm text-center mb-2">
                                    {validationError}
                                </div>
                            )}
                        </div>

                        {/* Sticky Footer */}
                        <div className="flex justify-center gap-3 pt-4 border-t border-border mt-auto shrink-0">
                            <Button
                                onClick={handleConfirmRsvp}
                                type="button"
                                variant="primary"
                                disabled={isCommitting || selectedCapabilities.length === 0}
                                className="w-[150px]"
                            >
                                {isCommitting ? 'Confirming...' : 'Confirm RSVP'}
                            </Button>
                            <Button
                                onClick={() => setStep('details')}
                                type="button"
                                variant="ghost"
                                disabled={isCommitting}
                                className="w-[150px] bg-surface-secondary hover:bg-surface-hover text-text-primary border border-border"
                            >
                                Back
                            </Button>
                        </div>
                    </>
                )
                }
            </div >
        </Modal >
        {isFindSongModalOpen && (
            <FindSongModal
                isOpen={isFindSongModalOpen}
                onClose={() => setIsFindSongModalOpen(false)}
                initialSession={session}
                onAddSongs={handleAddRecommendedSongs}
            />
        )}
        </>
    );
}
