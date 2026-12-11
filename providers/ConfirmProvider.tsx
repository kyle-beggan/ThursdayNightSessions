'use client';

import React, { createContext, useContext, useState, useCallback, useMemo, useRef, ReactNode } from 'react';
import dynamic from 'next/dynamic';

const ConfirmDialog = dynamic(() => import('@/components/ui/ConfirmDialog'), { ssr: false });

interface ConfirmOptions {
    title?: string;
    message: string;
    confirmLabel?: string;
    cancelLabel?: string;
    variant?: 'danger' | 'primary';
}

interface ConfirmContextType {
    confirm: (options: ConfirmOptions) => Promise<boolean>;
}

const ConfirmContext = createContext<ConfirmContextType | undefined>(undefined);

export function ConfirmProvider({ children }: { children: ReactNode }) {
    const [dialogConfig, setDialogConfig] = useState<ConfirmOptions | null>(null);
    const [isOpen, setIsOpen] = useState(false);
    const resolverRef = useRef<((value: boolean) => void) | null>(null);

    const confirm = useCallback((options: ConfirmOptions) => {
        setDialogConfig(options);
        setIsOpen(true);
        return new Promise<boolean>((resolve) => {
            resolverRef.current = resolve;
        });
    }, []);

    const handleConfirm = useCallback(() => {
        resolverRef.current?.(true);
        resolverRef.current = null;
        setIsOpen(false);
    }, []);

    const handleCancel = useCallback(() => {
        resolverRef.current?.(false);
        resolverRef.current = null;
        setIsOpen(false);
    }, []);

    const value = useMemo(() => ({ confirm }), [confirm]);

    return (
        <ConfirmContext.Provider value={value}>
            {children}
            {dialogConfig && isOpen && (
                <ConfirmDialog
                    isOpen={isOpen}
                    title={dialogConfig.title}
                    message={dialogConfig.message}
                    confirmLabel={dialogConfig.confirmLabel}
                    cancelLabel={dialogConfig.cancelLabel}
                    variant={dialogConfig.variant}
                    onConfirm={handleConfirm}
                    onCancel={handleCancel}
                />
            )}
        </ConfirmContext.Provider>
    );
}

export function useConfirm() {
    const context = useContext(ConfirmContext);
    if (!context) {
        throw new Error('useConfirm must be used within a ConfirmProvider');
    }
    return context;
}
