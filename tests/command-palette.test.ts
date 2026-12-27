import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { renderToString } from 'react-dom/server';

const app = vi.hoisted(() => ({ isCommandPaletteOpen: false }));
vi.mock('../src/context/AppContext', () => ({ useApp: () => app }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

import { resultEntries } from '../src/components/CommandPalette';

const text = (node: React.ReactNode) => renderToString(React.createElement(React.Fragment, null, node)).replace(/<[^>]+>/g, '');

describe('Search results in the command palette', () => {
  const results = {
    accounts: [{ id: 'a1', name: 'Savings', type: 'savings' }, { id: '', name: 'No id' }],
    transactions: [
      { id: 't1', merchant_name: 'Swiggy & Co', amount: 85000, type: 'expense', currency: 'INR', date: '2026-10-05', account_name: 'Savings' },
      { id: 't2', merchant_name: 'Employer', amount: 12000000, type: 'income', currency: 'INR', date: '2026-10-01', account_name: 'Savings' },
    ],
  } as any;

  it('shows amounts in rupees, not in paise', () => {
    const entries = resultEntries(results, vi.fn());
    expect(text(entries.find(e => e.id === 'tx-t1')!.end)).toBe('−₹850');
    expect(text(entries.find(e => e.id === 'tx-t2')!.end)).toBe('+₹1,20,000');
  });

  it('opens the transactions of the payee that was picked', () => {
    const go = vi.fn();
    resultEntries(results, go).find(e => e.id === 'tx-t1')!.run();
    expect(go).toHaveBeenCalledWith('/transactions?search=Swiggy%20%26%20Co');
  });

  it('leaves out results it cannot open, and copes with none', () => {
    expect(resultEntries(results, vi.fn()).map(e => e.id)).toEqual(['acc-a1', 'tx-t1', 'tx-t2']);
    expect(resultEntries(null, vi.fn())).toEqual([]);
  });
});
