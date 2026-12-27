'use client';

import React from 'react';
import { useApp } from '@/context/AppContext';
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';

export const ToastContainer = () => {
  const { toasts, removeToast } = useApp();

  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map(toast => (
        <div key={toast.id} className="toast">
          {toast.type === 'error' ? (
            <AlertTriangle size={17} className="negative" aria-label="Error" />
          ) : toast.type === 'info' ? (
            <Info size={17} className="muted" aria-hidden />
          ) : (
            <CheckCircle2 size={17} className="income" aria-hidden />
          )}
          <div>{toast.message}</div>
          {toast.undoAction && (
            <button
              type="button"
              className="btn-secondary btn-sm"
              onClick={async () => {
                await toast.undoAction!();
                removeToast(toast.id);
              }}
            >
              Undo
            </button>
          )}
          <button type="button" className="btn-icon" onClick={() => removeToast(toast.id)} aria-label="Dismiss">
            <X size={15} />
          </button>
        </div>
      ))}
    </div>
  );
};
