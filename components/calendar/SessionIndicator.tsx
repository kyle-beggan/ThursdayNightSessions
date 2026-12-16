'use client';

import { memo, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { useSession } from 'next-auth/react';
import { SessionWithDetails } from '@/lib/types';
import { format } from 'date-fns';
import CapabilityIcon from '@/components/ui/CapabilityIcon';
import { useToast } from '@/hooks/useToast';

const CandidateListModal = dynamic(() => import('./CandidateListModal'), { ssr: false });
const RemindPreviewModal = dynamic(() => import('./RemindPreviewModal'), { ssr: false });

interface SessionIndicatorProps {
    session: SessionWithDetails;
    onClick: () => void;
    className?: string;
    onDelete?: () => void;
}



const toProperCase = (str: string) => {
    return str.replace(/\w\S*/g, (txt) => {
        return txt.charAt(0).toUpperCase() + txt.substr(1).toLowerCase();
    });
};

const SessionIndicator = memo(function SessionIndicator({ session, onClick, className, onDelete }: SessionIndicatorProps) {
    const { data: authSession } = useSession();
    const toast = useToast();

    const [candidateModal, setCandidateModal] = useState<{ isOpen: boolean; capabilityId: string | null; capabilityName: string | null }>({
        isOpen: false,
        capabilityId: null,
        capabilityName: null,
    });
    const [isRemindModalOpen, setIsRemindModalOpen] = useState(false);
    const [isSendingRemind, setIsSendingRemind] = useState(false);

    const committedCount = session.commitments?.length || 0;
    const isAdmin = authSession?.user?.userType === 'admin';

    const presentCapabilityIds = useMemo(
        () => new Set(session.commitments?.flatMap(c => c.capabilities?.map(cap => cap.id)) || []),
        [session.commitments]
    );

    const handleRemindClick = (e: React.MouseEvent) => {
        e.stopPropagation();
        setIsRemindModalOpen(true);
    };

    const handleSendRemind = async (message: string) => {
        setIsSendingRemind(true);
        try {
            const res = await fetch('/api/notify/remind', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    sessionId: session.id,
                    message: message
                })
            });

            const data = await res.json();

            if (res.ok) {
                if (data.sentCount > 0) {
                    toast.success(`Sent text to ${data.sentCount} players!`);
                } else {
                    toast.info(data.message || 'No texts sent (no valid phone numbers found).');
                }
                setIsRemindModalOpen(false);
            } else {
                toast.error(data.error || 'Failed to send text.');
                if (data.details) console.error(data.details);
            }
        } catch (error) {
            console.error('Error sending text:', error);
            toast.error('An error occurred while sending text.');
        } finally {
            setIsSendingRemind(false);
        }
    };

    const handleMissingCapabilityClick = (e: React.MouseEvent, capId: string, capName: string) => {
        e.stopPropagation(); // Prevent opening session details
        setCandidateModal({
            isOpen: true,
            capabilityId: capId,
            capabilityName: capName,
        });
    };

    const handleDeleteClick = (e: React.MouseEvent) => {
        e.stopPropagation();
        e.preventDefault();
        if (onDelete) {
            onDelete();
        }
    };

    const userCommitment = session.commitments?.find(c => c.user_id === authSession?.user?.id);

    // Determine color based on RSVP status
    let statusClasses = 'bg-primary/20 border-primary/20 hover:bg-primary/30 hover:border-primary/50'; // Default purple

    if (userCommitment) {
        if (userCommitment.status === 'maybe') {
            statusClasses = 'bg-orange-500/20 border-orange-500/20 hover:bg-orange-500/30 hover:border-orange-500/50';
        } else {
            // Confirmed or default (null/undefined assumes confirmed in legacy)
            statusClasses = 'bg-green-500/20 border-green-500/20 hover:bg-green-500/30 hover:border-green-500/50';
        }
    }

    return (
        <>
            <div
                className={`relative h-full group ${className || ''}`}
            >
                {isAdmin && onDelete && (
                    <button
                        onClick={handleDeleteClick}
                        className="absolute -top-1.5 -right-1.5 z-20 bg-red-600 hover:bg-red-700 text-white rounded-full p-1 shadow-md opacity-0 group-hover:opacity-100 transition-opacity duration-200 cursor-pointer"
                        title="Delete Session"
                    >
                        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M6 18L18 6M6 6l12 12" />
                        </svg>
                    </button>
                )}

                <button
                    onClick={onClick}
                    className={`w-full h-full text-left p-3 border rounded-lg transition-all duration-200 flex flex-col group ${statusClasses}`}
                >
                    <div className="flex items-center justify-between mb-2 gap-2">
                        <div className="text-xl font-bold text-text-primary flex items-center gap-2 min-w-0">
                            <span className="truncate">
                                {format(new Date(session.date + 'T00:00:00'), 'MMMM d')} <span className="text-sm font-normal text-text-secondary">({format(new Date(session.date + 'T00:00:00'), 'EEE')})</span>
                            </span>
                            {(session.newMessageCount || 0) > 0 && (
                                <span
                                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-primary text-white text-[10px] font-bold shrink-0"
                                    title={`${session.newMessageCount} unread chat message${session.newMessageCount === 1 ? '' : 's'}`}
                                >
                                    💬 {session.newMessageCount! > 9 ? '9+' : session.newMessageCount}
                                </span>
                            )}
                        </div>
                        <div className="text-lg font-bold text-primary shrink-0">
                            {format(new Date(`2000-01-01T${session.start_time}`), 'h:mm a')}
                        </div>
                    </div>

                    <div className="mb-3">
                        {session.songs && session.songs.length > 0 ? (
                            <div className="space-y-0.5">
                                {session.songs.slice(0, 3).map((song, i) => (
                                    <div key={song.id || i} className="flex flex-col gap-0.5">
                                        <div className="flex gap-1.5 items-start min-w-0">
                                            <span className="text-[10px] bg-white text-black rounded px-1 py-0.5 mt-0.5 shrink-0 not-italic">🎵</span>
                                            <div className="flex-1 min-w-0">
                                                <div className="text-sm text-text-primary font-medium truncate leading-tight">
                                                    {song.song_name}
                                                </div>
                                                {song.song_artist && (
                                                    <div className="text-xs text-text-secondary truncate leading-tight mt-0.5">
                                                        {song.song_artist}
                                                    </div>
                                                )}
                                            </div>
                                            {/* Text Button (First Song Only) */}
                                            {i === 0 && (
                                                <div
                                                    onClick={handleRemindClick}
                                                    className="shrink-0 ml-2 px-2 py-0.5 bg-purple-600 hover:bg-purple-700 text-white text-[10px] font-bold uppercase rounded cursor-pointer transition-colors"
                                                    title="Send text message to all RSVP'd players"
                                                >
                                                    Text
                                                </div>
                                            )}
                                        </div>
                                        {/* Song Capabilities */}
                                        {song.capabilities && song.capabilities.length > 0 && (
                                            <div className="flex flex-wrap gap-0.5 ml-0 mt-1 mb-[10px]">
                                                {song.capabilities.map((cap, capIdx) => {
                                                    const isMissing = !presentCapabilityIds.has(cap.id);
                                                    return (
                                                        <div
                                                            key={cap.id || capIdx}
                                                            title={isMissing ? `${toProperCase(cap.name)} (Missing) - Click to find candidates` : toProperCase(cap.name)}
                                                            onClick={(e) => isMissing && handleMissingCapabilityClick(e, cap.id, toProperCase(cap.name))}
                                                            className={`
                                                                flex items-center justify-center
                                                                w-6 h-6 rounded-[3px] 
                                                                bg-surface-secondary/50 text-text-secondary
                                                                ${isMissing ? 'border-b-2 border-red-500 shadow-none cursor-pointer hover:bg-red-500/10' : 'border border-border/50'}
                                                            `}
                                                        >
                                                            <CapabilityIcon capability={cap} className="w-4 h-4" />
                                                        </div>
                                                    );
                                                })}
                                            </div>
                                        )}
                                    </div>
                                ))}
                                {session.songs.length > 3 && (
                                    <div className="text-[10px] text-text-secondary pl-4 opacity-75">
                                        +{session.songs.length - 3} more songs
                                    </div>
                                )}
                            </div>
                        ) : (
                            <div className="text-xs text-text-secondary/60 italic flex items-center gap-1.5">
                                <span className="text-[10px] bg-white text-black rounded px-1 py-0.5 not-italic">🎵</span> Songs TBD
                                {committedCount > 0 && (
                                    <div
                                        onClick={handleRemindClick}
                                        className="ml-auto px-2 py-0.5 bg-purple-600 hover:bg-purple-700 text-white text-[10px] font-bold uppercase rounded cursor-pointer transition-colors not-italic"
                                        title="Send text message to all RSVP'd players"
                                    >
                                        Text
                                    </div>
                                )}
                            </div>
                        )}
                    </div>

                    {/* Player list with capability icons */}
                    {committedCount > 0 ? (
                        <div className="space-y-1">
                            {session.commitments.slice(0, 10).map((commitment) => (
                                <div key={commitment.user_id} className="flex items-center gap-1 text-xs text-text-primary">
                                    <span className="truncate flex-1">
                                        {commitment.user.name}
                                        {commitment.status === 'maybe' && (
                                            <span className="ml-1 text-[10px] text-orange-500 font-medium">
                                                (Maybe)
                                            </span>
                                        )}
                                    </span>
                                    <div className="flex gap-0.5">
                                        {(commitment.capabilities || []).slice(0, 6).map((cap, idx) => (
                                            <span key={idx} title={toProperCase(cap.name)}>
                                                <CapabilityIcon capability={cap} className="w-4 h-4" />
                                            </span>
                                        ))}
                                    </div>
                                </div>
                            ))}
                            {committedCount > 10 && (
                                <div className="text-xs text-text-secondary">
                                    +{committedCount - 10} more
                                </div>
                            )}
                        </div>
                    ) : (
                        <div className="text-xs text-text-secondary">No commitments</div>
                    )}
                </button>

                {/* Tooltip */}

            </div>

            {candidateModal.isOpen && (
                <CandidateListModal
                    isOpen={candidateModal.isOpen}
                    capabilityId={candidateModal.capabilityId}
                    capabilityName={candidateModal.capabilityName}
                    onClose={() => setCandidateModal(prev => ({ ...prev, isOpen: false }))}
                    sessionDetails={{
                        dateFormatted: format(new Date(session.date + 'T00:00:00'), 'MMMM d, yyyy'),
                        timeFormatted: format(new Date(`2000-01-01T${session.start_time}`), 'h:mm a'),
                        songCount: session.songs?.length || 0,
                    }}
                />
            )}
            {isRemindModalOpen && (
                <RemindPreviewModal
                    isOpen={isRemindModalOpen}
                    onClose={() => setIsRemindModalOpen(false)}
                    session={session}
                    onSend={handleSendRemind}
                    isSending={isSendingRemind}
                />
            )}
        </>
    );
});

export default SessionIndicator;
