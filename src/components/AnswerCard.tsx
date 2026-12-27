'use client';

import React from 'react';
import type { AnswerRow, AnswerView } from '@/lib/ai/answer-view';
import { MoneyDisplay } from './MoneyDisplay';

/** An answer about the user's money: the figure first, then the rows behind it. */
export const AnswerCard: React.FC<{ view: AnswerView }> = ({ view }) => {
  const { title, period, amount, note, currency, sections } = view;
  return (
    <div className="stack">
      <div>
        <div className="secondary">{title}</div>
        {amount !== undefined && <MoneyDisplay amount={amount} currency={currency} className="answer-amount" />}
        {note && <div className="secondary">{note}</div>}
        {period && <div className="small muted">{period}</div>}
      </div>

      {sections.map((section, i) => (
        <div key={i}>
          {section.title && (
            <div className="spread strong" style={{ paddingBottom: '0.375rem', borderBottom: '1px solid var(--border-default)' }}>
              <span>{section.title}</span>
              {section.total !== undefined && <MoneyDisplay amount={section.total} currency={currency} />}
            </div>
          )}
          <ul className="answer-rows">
            {section.rows.map((row, n) => <Row key={n} row={row} currency={currency} />)}
          </ul>
        </div>
      ))}
    </div>
  );
};

const Row: React.FC<{ row: AnswerRow; currency: string }> = ({ row, currency }) => (
  <li>
    <div className="spread" style={{ alignItems: 'baseline' }}>
      <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{row.label}</span>
      <MoneyDisplay amount={row.amount} currency={currency} showSign={row.signed} tone={row.signed ? 'flow' : 'none'} className="strong" />
    </div>
    {row.bar !== undefined && (
      <div aria-hidden="true" className="meter" style={{ margin: '0.3125rem 0 0.1875rem' }}>
        <span style={{ width: `${row.bar}%`, minWidth: row.amount > 0 ? 4 : 0 }} />
      </div>
    )}
    {row.detail && <div className="small muted">{row.detail}</div>}
  </li>
);
