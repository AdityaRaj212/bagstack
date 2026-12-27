'use client';

import React from 'react';
import { Loader2 } from 'lucide-react';
import { Modal } from './ui';

export interface ConfirmDialogProps {
  isOpen: boolean;
  title: string;
  message: string;
  details?: string;
  confirmText?: string;
  cancelText?: string;
  variant?: 'danger' | 'warning' | 'info';
  isLoading?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  isOpen,
  title,
  message,
  details,
  confirmText = 'Confirm',
  cancelText = 'Cancel',
  variant = 'danger',
  isLoading = false,
  onConfirm,
  onCancel,
}) => {
  if (!isOpen) return null;

  return (
    <Modal
      title={title}
      size="sm"
      role="alertdialog"
      busy={isLoading}
      onClose={onCancel}
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onCancel} disabled={isLoading}>{cancelText}</button>
          {/* Focused on opening: Enter confirms, unless the user has moved to Cancel */}
          <button type="button" autoFocus className={variant === 'danger' ? 'btn-danger' : 'btn-primary'} onClick={onConfirm} disabled={isLoading}>
            {isLoading && <Loader2 size={16} className="animate-spin" />}
            {isLoading ? 'Working…' : confirmText}
          </button>
        </>
      }
    >
      <p>{message}</p>
      {details && <p className="muted small" style={{ marginTop: '0.5rem' }}>{details}</p>}
    </Modal>
  );
};
