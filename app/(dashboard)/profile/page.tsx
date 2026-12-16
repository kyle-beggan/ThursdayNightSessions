'use client';

import { useState, useEffect } from 'react';
import { useSession, signOut } from 'next-auth/react';
import { FaUser, FaMusic } from 'react-icons/fa';
import { useToast } from '@/hooks/useToast';
import { useConfirm } from '@/providers/ConfirmProvider';
import { unregisterNativePush } from '@/lib/native';
import Button from '@/components/ui/Button';
import Input from '@/components/ui/Input';
import Link from 'next/link';
import StatusBadge from '@/components/admin/StatusBadge';
import Image from 'next/image';
import CapabilityIcon from '@/components/ui/CapabilityIcon';
import { formatPhoneNumber } from '@/lib/utils';

type User = {
    id: string;
    name: string;
    email: string;
    phone: string;
    text_opt_in?: boolean;
    image?: string;
    status: 'pending' | 'approved' | 'rejected';
    user_type: 'admin' | 'user';
    created_at: string;
    capabilities: { id: string; name: string; icon?: string }[];
};

type Capability = {
    id: string;
    name: string;
    icon?: string;
};

export default function ProfilePage() {
    const toast = useToast();
    const { confirm } = useConfirm();
    const { data: session, update: updateSession } = useSession();
    const [isDeletingAccount, setIsDeletingAccount] = useState(false);
    const [user, setUser] = useState<User | null>(null);
    const [blockedUsers, setBlockedUsers] = useState<{ id: string; name: string; blocked_at: string }[]>([]);
    const [allCapabilities, setAllCapabilities] = useState<Capability[]>([]);
    const [loading, setLoading] = useState(true);
    const [isEditing, setIsEditing] = useState(false);
    const [isSaving, setIsSaving] = useState(false);
    const [activeTab, setActiveTab] = useState<'details' | 'capabilities' | 'avatar'>('details');

    const [uploading, setUploading] = useState(false);

    // Form state
    const [formData, setFormData] = useState({
        name: '',
        email: '',
        phone: '',
        image: '',
        text_opt_in: false,
        selectedCapabilities: [] as string[]
    });

    const isProfileIncomplete = user
        ? (user.status === 'approved' && (!user.phone || user.phone.length < 10))
        : (session?.user?.status === 'approved' && (!session?.user?.phone || session.user.phone.length < 10));

    useEffect(() => {
        if (session) {
            fetchProfile();
            fetchCapabilities();
            fetchBlockedUsers();
        }
    }, [session]);

    // Force Edit Mode if profile is incomplete
    useEffect(() => {
        if (isProfileIncomplete && user) {
            setIsEditing(true);
            setFormData(prev => ({
                ...prev,
                name: user.name,
                email: user.email,
                phone: user.phone || '', // Should be empty but ensures state sync
                text_opt_in: user.text_opt_in || false,
                selectedCapabilities: user.capabilities.map(c => c.id)
            }));
        }
    }, [isProfileIncomplete, user]);


    const fetchProfile = async () => {
        try {
            const response = await fetch('/api/profile');
            if (response.ok) {
                const data = await response.json();
                setUser(data);
                setFormData({
                    name: data.name,
                    email: data.email,
                    phone: data.phone,
                    image: data.image || '',
                    text_opt_in: data.text_opt_in || false,
                    selectedCapabilities: data.capabilities.map((c: Capability) => c.id)
                });
            }
        } catch (error) {
            console.error('Error fetching profile:', error);
        } finally {
            setLoading(false);
        }
    };

    const fetchBlockedUsers = async () => {
        try {
            const response = await fetch('/api/moderation/block');
            if (response.ok) {
                const data = await response.json();
                setBlockedUsers(Array.isArray(data) ? data : []);
            }
        } catch (error) {
            console.error('Error fetching blocked users:', error);
        }
    };

    const handleUnblockUser = async (blockedUserId: string, name: string) => {
        try {
            const res = await fetch(`/api/moderation/block?blockedUserId=${encodeURIComponent(blockedUserId)}`, {
                method: 'DELETE',
            });
            if (res.ok) {
                setBlockedUsers((prev) => prev.filter((u) => u.id !== blockedUserId));
                toast.success(`Unblocked ${name}.`);
            } else {
                toast.error('Failed to unblock user.');
            }
        } catch {
            toast.error('An error occurred while unblocking user.');
        }
    };

    const fetchCapabilities = async () => {
        try {
            const response = await fetch('/api/capabilities');
            if (response.ok) {
                const data = await response.json();
                // Filter out 'hanging out' capability
                const filteredCaps = data.filter((c: Capability) => c.name.toLowerCase() !== 'hanging out');
                setAllCapabilities(filteredCaps);
            }
        } catch (error) {
            console.error('Error fetching capabilities:', error);
        }
    };

    const handleDeleteAccount = async () => {
        const confirmed = await confirm({
            title: 'Delete Account Permanently',
            message:
                'This will permanently delete your Sleepy Hollows account, profile, RSVPs, and push notification preferences. This action cannot be undone.',
            confirmLabel: 'Delete My Account',
            variant: 'danger',
        });

        if (!confirmed) return;

        setIsDeletingAccount(true);
        try {
            await unregisterNativePush();
            const res = await fetch('/api/profile', { method: 'DELETE' });
            if (res.ok) {
                toast.success('Your account has been deleted.');
                await signOut({ callbackUrl: '/login' });
            } else {
                const data = await res.json().catch(() => ({}));
                toast.error(data.error || 'Failed to delete account');
            }
        } catch (error) {
            console.error('Error deleting account:', error);
            toast.error('An error occurred while deleting your account');
        } finally {
            setIsDeletingAccount(false);
        }
    };

    const handleEdit = () => {
        setIsEditing(true);
    };

    const handleCancel = () => {
        if (user) {
            setFormData({
                name: user.name,
                email: user.email,
                phone: user.phone,
                image: user.image || '',
                text_opt_in: user.text_opt_in || false,
                selectedCapabilities: user.capabilities.map(c => c.id)
            });
        }
        setIsEditing(false);
    };

    const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
        if (!e.target.files || e.target.files.length === 0) {
            return;
        }

        const file = e.target.files[0];
        setUploading(true);

        try {
            // 1. Upload the image
            const formData = new FormData();
            formData.append('file', file);

            const uploadResponse = await fetch('/api/profile/upload', {
                method: 'POST',
                body: formData
            });

            if (!uploadResponse.ok) {
                const errorData = await uploadResponse.json();
                throw new Error(errorData.error || 'Upload failed');
            }

            const data = await uploadResponse.json();
            const imageUrl = data.url;

            // 2. Immediately update the user profile with the new image URL
            const updateResponse = await fetch('/api/profile', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ image: imageUrl })
            });

            if (!updateResponse.ok) {
                throw new Error('Failed to update profile with new avatar');
            }

            // 3. Update local state and reload to refresh session/header
            setFormData(prev => ({ ...prev, image: imageUrl }));
            setUser(prev => prev ? { ...prev, image: imageUrl } : null);

            // Force reload to ensure Header and Session update immediately
            window.location.reload();

        } catch (error) {
            console.error('Error uploading avatar:', error);
            toast.error('Error updating avatar. Please try again.');
        } finally {
            setUploading(false);
        }
    };

    const handleSave = async () => {
        if (!formData.phone) {
            toast.error('Phone number is required');
            return;
        }

        setIsSaving(true);
        try {
            const response = await fetch('/api/profile', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    name: formData.name,
                    email: formData.email,
                    phone: formData.phone,
                    image: formData.image,
                    text_opt_in: formData.text_opt_in,
                    capabilities: formData.selectedCapabilities
                })
            });

            if (response.ok) {
                await updateSession(); // Refresh session to get updated 'phone'
                setIsEditing(false);
                toast.success('Profile updated successfully');

                // Redirect if this was a forced completion
                if (isProfileIncomplete) {
                    window.location.href = '/dashboard';
                }
            } else {
                toast.error('Failed to update profile');
            }
        } catch (error) {
            console.error('Error updating profile:', error);
            toast.error('Failed to update profile');
        } finally {
            setIsSaving(false);
        }
    };

    const toggleCapability = (capId: string) => {
        if (!isEditing) return;
        setFormData(prev => ({
            ...prev,
            selectedCapabilities: prev.selectedCapabilities.includes(capId)
                ? prev.selectedCapabilities.filter(id => id !== capId)
                : [...prev.selectedCapabilities, capId]
        }));
    };

    if (loading) {
        return (
            <div className="flex items-center justify-center h-64">
                <p className="text-text-secondary">Loading profile...</p>
            </div>
        );
    }

    if (!user) {
        return (
            <div className="flex items-center justify-center h-64">
                <p className="text-text-secondary">Failed to load profile</p>
            </div>
        );
    }

    return (
        <div className="max-w-4xl mx-auto space-y-6">
            {isProfileIncomplete && (
                <div className="bg-yellow-500/10 border border-yellow-500/20 p-4 rounded-lg mb-6">
                    <h3 className="text-lg font-semibold text-yellow-500 mb-1">Action Required</h3>
                    <p className="text-text-secondary">You must add a phone number to your profile to continue using the application.</p>
                </div>
            )}

            <div className="flex items-center justify-between">
                <div>
                    <h1 className="text-3xl font-bold text-text-primary mb-2">My Profile</h1>
                    <p className="text-text-secondary">Manage your personal information and capabilities</p>
                </div>
                {!isEditing && !isProfileIncomplete && (
                    <Button onClick={handleEdit} variant="primary">
                        Edit Profile
                    </Button>
                )}
                {isEditing && (
                    <div className="flex gap-3">
                        {!isProfileIncomplete && (
                            <Button onClick={handleCancel} variant="ghost" disabled={isSaving}>
                                Cancel
                            </Button>
                        )}
                        <Button
                            onClick={handleSave}
                            variant="primary"
                            disabled={isSaving || !formData.phone}
                        >
                            {isSaving ? 'Saving...' : 'Save Changes'}
                        </Button>
                    </div>
                )}
            </div>

            {/* Current Avatar Header (Always visible) */}
            <div className="flex items-center gap-4 bg-surface/50 border border-border rounded-lg p-4">
                <div className="w-16 h-16 rounded-full bg-surface-secondary overflow-hidden border-2 border-primary/20 relative group">
                    {formData.image ? (
                        <Image
                            src={formData.image}
                            alt="Avatar"
                            width={64}
                            height={64}
                            className="w-full h-full object-cover"
                            unoptimized={formData.image.includes('supabase.co')}
                        />
                    ) : (
                        <div className="w-full h-full flex items-center justify-center text-2xl">
                            👤
                        </div>
                    )}

                    {isEditing && (
                        <label className="absolute inset-0 bg-black/50 flex items-center justify-center cursor-pointer opacity-0 group-hover:opacity-100 transition-opacity">
                            <span className="text-white text-xs font-bold text-center p-1">
                                {uploading ? 'Uploading...' : 'Click to Upload'}
                            </span>
                            <input
                                type="file"
                                accept="image/*"
                                className="hidden"
                                onChange={handleImageUpload}
                                disabled={uploading}
                            />
                        </label>
                    )}
                </div>
                <div>
                    <h2 className="text-lg font-bold text-text-primary">{formData.name || user.name}</h2>
                    <p className="text-sm text-text-secondary">{formData.email || user.email}</p>
                </div>
            </div>

            {/* Tabs */}
            <div className="flex p-1 bg-surface-secondary/30 border border-border rounded-xl mb-6">
                <button
                    onClick={() => setActiveTab('details')}
                    className={`flex-1 px-4 py-3 text-lg font-bold rounded-lg transition-all duration-300 flex items-center justify-center gap-2 ${activeTab === 'details'
                        ? 'bg-primary text-white shadow-[0_0_20px_rgba(139,92,246,0.4)] scale-[1.02]'
                        : 'text-text-secondary hover:text-text-primary hover:bg-surface-hover'
                        }`}
                >
                    <FaUser className="w-4 h-4" />
                    Profile Details
                </button>
                <button
                    onClick={() => setActiveTab('capabilities')}
                    className={`flex-1 px-4 py-3 text-lg font-bold rounded-lg transition-all duration-300 flex items-center justify-center gap-2 ${activeTab === 'capabilities'
                        ? 'bg-primary text-white shadow-[0_0_20px_rgba(139,92,246,0.4)] scale-[1.02]'
                        : 'text-text-secondary hover:text-text-primary hover:bg-surface-hover'
                        }`}
                >
                    <FaMusic className="w-4 h-4" />
                    Capabilities
                </button>
            </div>

            {/* Tab Content */}
            <div className="bg-surface border border-border rounded-lg p-6 min-h-[400px]">

                {/* Details Tab */}
                {activeTab === 'details' && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-x-12 gap-y-6">
                        {/* Left Column */}
                        <div className="space-y-6">
                            <div>
                                <label className="block text-sm font-medium text-text-secondary mb-2">Name</label>
                                {isEditing ? (
                                    <Input
                                        type="text"
                                        value={formData.name}
                                        onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                                        required
                                    />
                                ) : (
                                    <p className="text-text-primary font-medium">{user.name}</p>
                                )}
                            </div>
                            <div>
                                <label className="block text-sm font-medium text-text-secondary mb-2">Email</label>
                                {isEditing ? (
                                    <Input
                                        type="email"
                                        value={formData.email}
                                        onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                                        required
                                    />
                                ) : (
                                    <p className="text-text-primary font-medium">{user.email}</p>
                                )}
                            </div>
                            <div>
                                <label className="block text-sm font-medium text-text-secondary mb-2">Phone</label>
                                {isEditing ? (
                                    <Input
                                        type="tel"
                                        value={formData.phone}
                                        onChange={(e) => setFormData({ ...formData, phone: formatPhoneNumber(e.target.value) })}
                                        required
                                        placeholder="555-555-5555"
                                        maxLength={12}
                                    />
                                ) : (
                                    <p className="text-text-primary font-medium">{user.phone}</p>
                                )}
                                <div className="mt-4 p-4 bg-surface-secondary/50 rounded-lg border border-border/50">
                                    <div className="flex items-center justify-between mb-4">
                                        <div className="space-y-1">
                                            <p className="text-sm font-bold text-text-primary">SMS Notifications</p>
                                            <p className={`text-sm font-medium ${user.text_opt_in ? 'text-green-500' : 'text-text-secondary'}`}>
                                                Status: {user.text_opt_in ? 'Opted In' : 'Not Opted In'}
                                            </p>
                                        </div>
                                        <Link
                                            href="/sms-opt-in"
                                            className="px-4 py-2 bg-primary/10 hover:bg-primary/20 text-primary text-xs font-bold rounded-lg transition-colors border border-primary/20"
                                        >
                                            Manage SMS
                                        </Link>
                                    </div>
                                    <p className="text-[10px] text-text-secondary leading-relaxed italic">
                                        By providing your mobile phone number, you consent to receive informational text messages from Sleepy Hollows. Message and data rates may apply. Reply STOP to opt out.
                                    </p>
                                </div>

                                <div className="mt-3 text-center">
                                    <p className="text-xs text-text-tertiary font-medium">
                                        <Link href="/privacy" className="hover:text-primary transition-colors">Privacy</Link>
                                        <span className="mx-2">|</span>
                                        <Link href="/terms" className="hover:text-primary transition-colors">Terms and Conditions</Link>
                                    </p>
                                </div>
                            </div>
                        </div>

                        {/* Right Column */}
                        <div className="space-y-6">
                            <div>
                                <label className="block text-sm font-medium text-text-secondary mb-2">Status</label>
                                <StatusBadge status={user.status} />
                            </div>
                            <div>
                                <label className="block text-sm font-medium text-text-secondary mb-2">Account Type</label>
                                <p className="text-text-primary font-medium capitalize">{user.user_type}</p>
                            </div>
                            <div>
                                <label className="block text-sm font-medium text-text-secondary mb-2">Member Since</label>
                                <p className="text-text-primary font-medium">
                                    {new Date(user.created_at).toLocaleDateString('en-US', {
                                        year: 'numeric',
                                        month: 'long',
                                        day: 'numeric'
                                    })}
                                </p>
                            </div>

                            <div className="pt-6 border-t border-border">
                                <h3 className="text-sm font-semibold text-text-primary mb-2">Blocked Users</h3>
                                {blockedUsers.length === 0 ? (
                                    <p className="text-xs text-text-secondary">
                                        You haven&apos;t blocked any users.
                                    </p>
                                ) : (
                                    <div className="space-y-2">
                                        {blockedUsers.map((bu) => (
                                            <div
                                                key={bu.id}
                                                className="flex items-center justify-between p-2.5 rounded-lg bg-surface-secondary/50 border border-border"
                                            >
                                                <span className="text-sm text-text-primary font-medium truncate">
                                                    {bu.name}
                                                </span>
                                                <Button
                                                    type="button"
                                                    variant="ghost"
                                                    onClick={() => handleUnblockUser(bu.id, bu.name)}
                                                    className="text-xs px-2.5 py-1 h-auto text-primary hover:text-primary-hover"
                                                >
                                                    Unblock
                                                </Button>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>

                            <div className="pt-6 border-t border-border">
                                <h3 className="text-sm font-semibold text-red-400 mb-2">Danger Zone</h3>
                                <p className="text-xs text-text-secondary mb-3">
                                    Permanently delete your account and personal information from Sleepy Hollows Studios.
                                </p>
                                <Button
                                    type="button"
                                    variant="ghost"
                                    onClick={handleDeleteAccount}
                                    disabled={isDeletingAccount}
                                    className="text-red-400 hover:text-red-300 border border-red-500/30 hover:bg-red-500/10 text-xs"
                                >
                                    {isDeletingAccount ? 'Deleting Account...' : 'Delete Account'}
                                </Button>
                            </div>
                        </div>
                    </div>
                )}

                {/* Capabilities Tab */}
                {activeTab === 'capabilities' && (
                    <div className="space-y-4">
                        <div className="flex justify-between items-center mb-4">
                            <h2 className="text-lg font-semibold text-text-primary">Assigned Instruments & Skills</h2>
                            <p className="text-xs text-text-secondary">
                                {isEditing ? 'Tap to select/deselect' : `${user.capabilities.length} selected`}
                            </p>
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                            {(isEditing ? allCapabilities : user.capabilities).map(cap => {
                                const isSelected = isEditing
                                    ? formData.selectedCapabilities.includes(cap.id)
                                    : true; // In view mode, we iterate over user.capabilities which are all selected by definition

                                const content = (
                                    <>
                                        <div className="w-5 h-5 flex items-center justify-center">
                                            <CapabilityIcon capability={cap} className="w-5 h-5" />
                                        </div>
                                        <span className="text-sm font-medium text-text-primary capitalize">{cap.name}</span>
                                        {isSelected && isEditing && (
                                            <div className="ml-auto flex items-center justify-center w-5 h-5 text-primary text-xs font-bold">
                                                ✓
                                            </div>
                                        )}
                                    </>
                                );

                                const baseClasses = `flex items-center gap-2 p-3 rounded-lg border transition-colors relative group min-h-[48px]`;
                                const selectedClasses = isSelected
                                    ? 'bg-primary/10 border-primary'
                                    : isEditing
                                        ? 'bg-surface-secondary border-transparent hover:bg-surface-tertiary opacity-60 hover:opacity-100'
                                        : 'bg-surface-secondary border-border'; // Fallback / View Mode

                                return (
                                    <div
                                        key={cap.id}
                                        onClick={() => isEditing && toggleCapability(cap.id)}
                                        className={`${baseClasses} ${selectedClasses} ${isEditing ? 'cursor-pointer' : ''}`}
                                    >
                                        {content}
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}
