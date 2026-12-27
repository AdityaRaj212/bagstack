'use client';

import React from 'react';
import { Loader2 } from 'lucide-react';
import { Meter } from './ui';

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
    <div role="status" className="notice">
      <Loader2 size={16} className="animate-spin" aria-hidden />
      <div className="stack stack-sm">
        <strong>Reading your {what} with AI</strong>
        {pages && pages.total > 0 && <Meter percent={(pages.read * 100) / pages.total} label="Pages read" />}
        <div>{step}</div>
        <div className="muted">Sent to {reader}. Keep this page open.</div>
      </div>
    </div>
  );
};
