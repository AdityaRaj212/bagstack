'use client';

import React from 'react';
import { Loader2 } from 'lucide-react';

export interface Progress {
  /** What is being read, e.g. "statement". */
  what: string;
  /** Left out when the whole file is read in one go. */
  pages?: { read: number; total: number };
}

/** Takes the place of the question while AI reads the file, so the user can see that something is happening. */
export const ReadingProgress: React.FC<{ progress: Progress; reader: string }> = ({ progress: { what, pages }, reader }) => {
  const done = pages !== undefined && pages.total > 0 && pages.read === pages.total;
  const step = !pages ? 'This can take up to a minute.'
    : !pages.total ? 'Opening the file…'
    : done ? 'All pages read. Checking the figures and choosing categories…'
    : `${pages.read} of ${pages.total} page${pages.total === 1 ? '' : 's'} read`;
  return (
    <div
      role="status"
      style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem', padding: '0.95rem 1rem', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-default)', backgroundColor: 'var(--bg-subtle)', animation: 'fadeIn var(--transition-normal)' }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.92rem', fontWeight: 600, color: 'var(--text-primary)' }}>
        <Loader2 size={16} className="animate-spin" style={{ color: 'var(--brand-primary)', flexShrink: 0 }} />
        Reading your {what} with AI
      </div>
      {pages && pages.total > 0 && (
        <div
          role="progressbar"
          aria-label="Pages read"
          aria-valuemin={0}
          aria-valuemax={pages.total}
          aria-valuenow={pages.read}
          style={{ height: 8, borderRadius: 4, backgroundColor: 'var(--bg-hover)', overflow: 'hidden' }}
        >
          <div style={{ width: `${Math.round((pages.read * 100) / pages.total)}%`, minWidth: 8, height: '100%', borderRadius: 4, backgroundColor: 'var(--brand-primary)', transition: 'width var(--transition-normal)' }} />
        </div>
      )}
      <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>{step}</div>
      <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>Sent to {reader}. Keep this page open.</div>
    </div>
  );
};
