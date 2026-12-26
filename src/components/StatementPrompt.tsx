'use client';

import React, { useState } from 'react';
import { AlertTriangle, Loader2, Receipt, Sparkles } from 'lucide-react';
import type { StatementProblem } from '@/lib/statements/errors';
import type { AccountChoice, ParseOptions } from '@/lib/statements/types';

export interface StatementIssue {
  code: StatementProblem;
  message: string;
  accounts?: AccountChoice[];
}

interface StatementPromptProps {
  issue: StatementIssue;
  busy: boolean;
  onAnswer: (answer: ParseOptions) => void;
  /** Set when a model could read this file instead. */
  onUseAi?: () => void;
  /** Reads the file as a receipt, for when the wrong kind of document was picked. */
  onReadAsReceipt: () => void;
  /** Who reads receipts, so the user knows where the text goes. */
  receiptReader: string;
  /** Something to put right before the file is read. */
  warning?: string;
  /** What else the user can do when the file can't be read at all. */
  hint: string;
}

/** Says why a statement could not be read, and asks for whatever would help. */
export const StatementPrompt: React.FC<StatementPromptProps> = ({ issue, busy, onAnswer, onUseAi, onReadAsReceipt, receiptReader, warning, hint }) => {
  const [value, setValue] = useState('');
  const password = issue.code === 'password_needed' || issue.code === 'password_wrong';
  const year = issue.code === 'year_needed';
  const receipt = issue.code === 'looks_like_receipt';
  const unreadable = issue.code === 'no_text' || issue.code === 'table_not_found' || issue.code === 'looks_like_card';

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    onAnswer(year ? { year: Number(value) } : { password: value });
    setValue('');
  };

  return (
    <div
      role="alert"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '0.7rem',
        padding: '0.85rem 1rem',
        borderRadius: 'var(--radius-md)',
        border: '1px solid var(--border-default)',
        backgroundColor: 'var(--bg-subtle)',
        animation: 'fadeIn var(--transition-normal)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.5rem', fontSize: '0.88rem', color: 'var(--text-primary)' }}>
        <AlertTriangle size={16} style={{ color: 'var(--color-warning)', flexShrink: 0, marginTop: 2 }} />
        <span>{issue.message}</span>
      </div>

      {(password || year) && (
        <form onSubmit={submit} style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          <input
            className="form-input"
            aria-label={year ? 'Year the statement ends in' : 'PDF password'}
            type={year ? 'text' : 'password'}
            inputMode={year ? 'numeric' : undefined}
            pattern={year ? '20[0-9]{2}' : undefined}
            title={year ? 'Four digits, such as 2026' : undefined}
            maxLength={year ? 4 : 128}
            autoComplete="off"
            autoFocus
            value={value}
            onChange={e => setValue(e.target.value)}
            placeholder={year ? 'YYYY' : 'PDF password'}
            style={{ flex: '1 1 180px', maxWidth: 280 }}
          />
          <button className="btn-primary" type="submit" disabled={busy || !value}>
            {busy && <Loader2 size={16} className="animate-spin" />} {year ? 'Use this year' : 'Open statement'}
          </button>
        </form>
      )}
      {password && (
        <p style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
          The email your bank sent it with usually explains the password. We use it once to open the file and never store it.
        </p>
      )}

      {issue.accounts && (
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          {issue.accounts.map((account, i) => (
            <button key={i} className="btn-secondary" type="button" disabled={busy} onClick={() => onAnswer({ account: i })}>
              {account.label} · {account.transactions} transaction{account.transactions === 1 ? '' : 's'}
            </button>
          ))}
        </div>
      )}

      {receipt && (
        <>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <button className="btn-primary" type="button" disabled={busy} onClick={onReadAsReceipt}>
              {busy ? <Loader2 size={15} className="animate-spin" /> : <Receipt size={15} />} Read it as a receipt
            </button>
            {onUseAi && (
              <button className="btn-secondary" type="button" disabled={busy} onClick={onUseAi}>
                No, it&apos;s a statement
              </button>
            )}
          </div>
          <p style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>Receipts are read by {receiptReader}, which gets the text of this file.</p>
        </>
      )}

      {warning && <p style={{ fontSize: '0.85rem', color: 'var(--text-primary)' }}>{warning}</p>}

      {unreadable &&
        (onUseAi ? (
          <div>
            <button className="btn-secondary" type="button" disabled={busy} onClick={onUseAi}>
              <Sparkles size={15} /> Read with AI instead
            </button>
          </div>
        ) : (
          <p style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>{hint}</p>
        ))}
    </div>
  );
};
