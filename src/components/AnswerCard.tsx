'use client';

import React from 'react';
import type { AnswerRow, AnswerView } from '@/lib/ai/answer-view';
import { MoneyDisplay } from './MoneyDisplay';

/** An answer about the user's money: the figure first, then the rows behind it. */
export const AnswerCard: React.FC<{ view: AnswerView }> = ({ view }) => {
  const { title, period, amount, note, currency, sections } = view;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.1rem' }}>
      <div>
        <div style={{ fontSize: '0.95rem', fontWeight: 600, color: 'var(--text-primary)' }}>{title}</div>
        {amount !== undefined && (
          <div style={{ marginTop: '0.15rem', color: 'var(--text-primary)', overflowWrap: 'anywhere' }}>
            <MoneyDisplay amount={amount} currency={currency} size="2xl" weight="bold" />
          </div>
        )}
        {note && <div style={{ marginTop: '0.1rem', fontSize: '0.88rem', color: 'var(--text-secondary)' }}>{note}</div>}
        {period && <div style={{ marginTop: '0.2rem', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>{period}</div>}
      </div>

      {sections.map((section, i) => (
        <div key={i}>
          {section.title && (
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: '1rem', paddingBottom: '0.4rem', borderBottom: '1px solid var(--border-default)', fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
              <span>{section.title}</span>
              {section.total !== undefined && <MoneyDisplay amount={section.total} currency={currency} size="sm" />}
            </div>
          )}
          <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {section.rows.map((row, n) => (
              <Row key={n} row={row} currency={currency} />
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
};

const Row: React.FC<{ row: AnswerRow; currency: string }> = ({ row, currency }) => (
  <li style={{ padding: '0.5rem 0' }}>
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '1rem' }}>
      <span style={{ minWidth: 0, fontSize: '0.92rem', color: 'var(--text-primary)', overflowWrap: 'anywhere' }}>{row.label}</span>
      <span style={{ flexShrink: 0, color: 'var(--text-primary)' }}>
        <MoneyDisplay amount={row.amount} currency={currency} size="sm" showSign={row.signed} colored={row.signed} />
      </span>
    </div>
    {row.bar !== undefined && (
      <div aria-hidden="true" style={{ height: 8, margin: '0.35rem 0 0.2rem', borderRadius: 4, backgroundColor: 'var(--bg-hover)' }}>
        <div style={{ width: `${row.bar}%`, minWidth: row.amount > 0 ? 4 : 0, height: '100%', borderRadius: 4, backgroundColor: 'var(--brand-primary)' }} />
      </div>
    )}
    {row.detail && <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>{row.detail}</div>}
  </li>
);
