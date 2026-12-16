'use client';

import { useState } from 'react';
import Modal from '@/components/ui/Modal';
import Button from '@/components/ui/Button';
import { useToast } from '@/hooks/useToast';

export type ReportContentType =
    | 'chat_message'
    | 'song_comment'
    | 'recording_comment'
    | 'photo'
    | 'feedback';

interface ReportContentModalProps {
    isOpen: boolean;
    onClose: () => void;
    contentType: ReportContentType;
    contentId: string;
    reportedUserId?: string;
    reportedUserName?: string;
    onUserBlocked?: (blockedUserId: string) => void;
}

const REPORT_REASONS = [
    'Harassment or bullying',
    'Hate speech or offensive content',
    'Spam or unwanted content',
    'Inappropriate photo or media',
    'Other',
];

export default function ReportContentModal({
    isOpen,
    onClose,
    contentType,
    contentId,
    reportedUserId,
    reportedUserName,
    onUserBlocked,
}: ReportContentModalProps) {
    const toast = useToast();
    const [reason, setReason] = useState(REPORT_REASONS[0]);
    const [details, setDetails] = useState('');
    const [alsoBlock, setAlsoBlock] = useState(false);
    const [isSubmitting, setIsSubmitting] = useState(false);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setIsSubmitting(true);
        try {
            const res = await fetch('/api/moderation/report', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    contentType,
                    contentId,
                    reportedUserId,
                    reason,
                    details,
                    alsoBlock,
                }),
            });

            if (res.ok) {
                if (alsoBlock && reportedUserId) {
                    onUserBlocked?.(reportedUserId);
                    toast.success(
                        `Report submitted and ${reportedUserName || 'user'} blocked. Organizers review reports within 24 hours.`
                    );
                } else {
                    toast.success('Report submitted. Organizers will review this within 24 hours.');
                }
                setDetails('');
                setAlsoBlock(false);
                onClose();
            } else {
                const data = await res.json().catch(() => ({}));
                toast.error(data.error || 'Failed to submit report.');
            }
        } catch {
            toast.error('An error occurred while submitting the report.');
        } finally {
            setIsSubmitting(false);
        }
    };

    return (
        <Modal isOpen={isOpen} onClose={onClose} title="Report Content" size="md">
            <form onSubmit={handleSubmit} className="space-y-4">
                <p className="text-sm text-text-secondary">
                    Sleepy Hollows has zero tolerance for objectionable content or abusive behavior. Reports are reviewed by organizers within 24 hours.
                </p>

                <div className="space-y-2">
                    <label className="block text-sm font-medium text-text-primary">
                        Reason for reporting
                    </label>
                    <div className="space-y-2">
                        {REPORT_REASONS.map((r) => (
                            <label
                                key={r}
                                className={`flex items-center gap-3 p-2.5 rounded-lg border cursor-pointer transition-colors ${
                                    reason === r
                                        ? 'border-primary bg-primary/10 text-text-primary'
                                        : 'border-border bg-surface-secondary/50 text-text-secondary hover:text-text-primary'
                                }`}
                            >
                                <input
                                    type="radio"
                                    name="report-reason"
                                    value={r}
                                    checked={reason === r}
                                    onChange={() => setReason(r)}
                                    className="accent-primary"
                                />
                                <span className="text-sm">{r}</span>
                            </label>
                        ))}
                    </div>
                </div>

                <div>
                    <label className="block text-sm font-medium text-text-primary mb-1">
                        Additional details <span className="text-text-secondary font-normal">(optional)</span>
                    </label>
                    <textarea
                        value={details}
                        onChange={(e) => setDetails(e.target.value)}
                        rows={3}
                        placeholder="Provide any extra context..."
                        className="w-full p-2.5 bg-background border border-border rounded-lg text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-primary resize-none"
                    />
                </div>

                {reportedUserId && (
                    <label className="flex items-start gap-2.5 p-3 rounded-lg bg-red-500/10 border border-red-500/20 cursor-pointer">
                        <input
                            type="checkbox"
                            checked={alsoBlock}
                            onChange={(e) => setAlsoBlock(e.target.checked)}
                            className="mt-0.5 accent-red-500"
                        />
                        <span className="text-xs text-text-primary leading-relaxed">
                            Also block <strong>{reportedUserName || 'this user'}</strong> — immediately hides all their messages, comments, and photos.
                        </span>
                    </label>
                )}

                <div className="flex justify-end gap-2 pt-2">
                    <Button type="button" variant="ghost" onClick={onClose} disabled={isSubmitting}>
                        Cancel
                    </Button>
                    <Button
                        type="submit"
                        variant="primary"
                        disabled={isSubmitting}
                        className="bg-red-600 hover:bg-red-700"
                    >
                        {isSubmitting ? 'Submitting...' : 'Submit Report'}
                    </Button>
                </div>
            </form>
        </Modal>
    );
}
