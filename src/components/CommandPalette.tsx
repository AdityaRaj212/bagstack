'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  ArrowLeftRight,
  BarChart3,
  CircleHelp,
  Download,
  HandCoins,
  Landmark,
  LayoutDashboard,
  MessageSquareText,
  Minus,
  Moon,
  PieChart,
  Plus,
  Repeat,
  Search,
  Sun,
  Tag,
  Target,
  TrendingUp,
  Upload,
  User,
} from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { formatDateWords } from '@/lib/date';
import { MoneyDisplay } from './MoneyDisplay';
import { Modal } from './ui';

interface Entry {
  id: string;
  group: 'Accounts' | 'Transactions' | 'Add' | 'Go to' | 'Tools';
  label: string;
  detail?: string;
  end?: React.ReactNode;
  icon?: React.ComponentType<{ size?: number; className?: string }>;
  run: () => void;
}

/** What `/api/search` finds. Amounts are in minor units. */
export interface SearchResults {
  accounts?: Array<{ id?: string; name?: string; type?: string }>;
  transactions?: Array<{ id?: string; merchant_name?: string | null; date?: string; account_name?: string; amount?: number; type?: string; currency?: string }>;
}

// Mounted only while open, so each opening starts empty and no hook sits behind an early return
export const CommandPalette = () => {
  const { isCommandPaletteOpen } = useApp();
  return isCommandPaletteOpen ? <Palette /> : null;
};

/** The found accounts and transactions as rows of the list. */
export function resultEntries(results: SearchResults | null, go: (href: string) => void): Entry[] {
  const entries: Entry[] = [];
  for (const account of results?.accounts ?? []) {
    if (!account?.id) continue;
    entries.push({ id: `acc-${account.id}`, group: 'Accounts', label: account.name || 'Account', detail: account.type?.replace(/_/g, ' '), icon: Landmark, run: () => go('/accounts') });
  }
  for (const tx of results?.transactions ?? []) {
    if (!tx?.id) continue;
    const amount = Number(tx.amount || 0);
    entries.push({
      id: `tx-${tx.id}`,
      group: 'Transactions',
      label: tx.merchant_name || 'Transaction',
      detail: [formatDateWords(tx.date), tx.account_name].filter(Boolean).join(', '),
      end: <MoneyDisplay amount={tx.type === 'income' ? amount : -amount} currency={tx.currency} showSign tone="flow" />,
      run: () => go(`/transactions?search=${encodeURIComponent(tx.merchant_name || '')}`),
    });
  }
  return entries;
}

const Palette = () => {
  const router = useRouter();
  const { closeCommandPalette, openTransactionModal, openImportModal, openAccountModal, openCategoryModal, openHelp, theme, setTheme } = useApp();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResults | null>(null);
  const [selected, setSelected] = useState(0);

  useEffect(() => {
    if (!query.trim()) return;
    let stale = false;
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(query)}`);
        const data = await res.json();
        if (!stale) {
          setResults(data.results);
          setSelected(0);
        }
      } catch (err) {
        console.error('Search error', err);
      }
    }, 150);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [query]);

  const entries = useMemo(() => {
    const act = (action: () => void) => () => {
      closeCommandPalette();
      action();
    };
    const go = (href: string) => act(() => router.push(href))();
    const page = (label: string, href: string, icon: Entry['icon']): Entry => ({ id: href, group: 'Go to', label, icon, run: () => go(href) });
    const dark = theme === 'dark';
    const commands: Entry[] = [
      { id: 'add-expense', group: 'Add', label: 'Add expense', icon: Minus, run: act(() => openTransactionModal('expense')) },
      { id: 'add-income', group: 'Add', label: 'Add income', icon: Plus, run: act(() => openTransactionModal('income')) },
      { id: 'transfer', group: 'Add', label: 'Transfer between accounts', icon: ArrowLeftRight, run: act(() => openTransactionModal('transfer')) },
      { id: 'add-category', group: 'Add', label: 'Add category or subcategory', icon: Tag, run: act(() => openCategoryModal()) },
      page('Overview', '/', LayoutDashboard),
      page('Transactions', '/transactions', ArrowLeftRight),
      page('Accounts', '/accounts', Landmark),
      page('Budgets', '/budgets', PieChart),
      page('Goals', '/goals', Target),
      page('Subscriptions', '/subscriptions', Repeat),
      page('Loans and EMIs', '/loans', HandCoins),
      page('Investments', '/investments', TrendingUp),
      page('Reports', '/reports', BarChart3),
      page('Assistant', '/assistant', MessageSquareText),
      { id: 'import', group: 'Tools', label: 'Import a bank statement or CSV', icon: Upload, run: act(openImportModal) },
      { id: 'export-json', group: 'Tools', label: 'Export a full backup (JSON)', icon: Download, run: act(() => { window.open('/api/export?format=json', '_blank'); }) },
      { id: 'theme', group: 'Tools', label: dark ? 'Use light theme' : 'Use dark theme', icon: dark ? Sun : Moon, run: act(() => setTheme(dark ? 'light' : 'dark')) },
      { id: 'profiles', group: 'Tools', label: 'Switch, add or manage profiles', icon: User, run: act(openAccountModal) },
      { id: 'help', group: 'Tools', label: 'Help: report a problem or suggest a feature', icon: CircleHelp, run: act(openHelp) },
    ];
    const text = query.trim().toLowerCase();
    return [
      ...(text ? resultEntries(results, go) : []),
      ...commands.filter(command => command.label.toLowerCase().includes(text)),
    ];
  }, [results, query, theme, router, closeCommandPalette, openTransactionModal, openImportModal, openAccountModal, openCategoryModal, openHelp, setTheme]);

  const current = Math.min(selected, entries.length - 1);

  // Keep the chosen row in view while moving with the arrow keys
  useEffect(() => {
    document.getElementById(`palette-${current}`)?.scrollIntoView({ block: 'nearest' });
  }, [current]);

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setSelected(Math.min(current + 1, entries.length - 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setSelected(Math.max(current - 1, 0));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      entries[current]?.run();
    }
  };

  return (
    <Modal
      title="Search"
      onClose={closeCommandPalette}
      size="lg"
      header={
        <div className="spread" style={{ padding: '0 0.875rem 0 1.125rem', borderBottom: '1px solid var(--border-default)' }}>
          <Search size={18} className="muted" aria-hidden />
          <input
            autoFocus
            role="combobox"
            aria-expanded
            aria-controls="palette-list"
            aria-activedescendant={current >= 0 ? `palette-${current}` : undefined}
            aria-label="Search transactions, accounts and pages"
            value={query}
            onChange={event => {
              setQuery(event.target.value);
              setSelected(0);
            }}
            onKeyDown={onKeyDown}
            placeholder="Search transactions, accounts and pages"
            style={{ flex: 1, minWidth: 0, height: 54, border: 'none', background: 'none', outline: 'none', fontSize: '1rem' }}
          />
          <button type="button" className="btn-ghost btn-sm" onClick={closeCommandPalette}>Close</button>
        </div>
      }
    >
      <div id="palette-list" role="listbox" aria-label="Results" style={{ height: 'min(420px, 60dvh)', overflowY: 'auto', padding: '0.5rem' }}>
        {entries.length === 0 && <p className="muted" style={{ padding: '0.75rem 0.625rem' }}>Nothing matches “{query.trim()}”.</p>}
        {entries.map((entry, index) => {
          const Icon = entry.icon;
          return (
            <React.Fragment key={entry.id}>
              {entry.group !== entries[index - 1]?.group && (
                <div className="nav-group-label" role="presentation" style={{ paddingTop: index ? '0.75rem' : '0.25rem' }}>{entry.group}</div>
              )}
              <div
                id={`palette-${index}`}
                role="option"
                aria-selected={index === current}
                className={`combobox-item ${index === current ? 'active' : ''}`}
                onClick={entry.run}
                onMouseMove={() => setSelected(index)}
              >
                {Icon && <Icon size={16} className="muted" aria-hidden />}
                <span className="row-main">
                  <span className="truncate" style={{ display: 'block' }}>{entry.label}</span>
                  {entry.group === 'Transactions' && <span className="small muted">{entry.detail}</span>}
                </span>
                {entry.group === 'Accounts' && <span className="small muted" style={{ textTransform: 'capitalize' }}>{entry.detail}</span>}
                {entry.end}
              </div>
            </React.Fragment>
          );
        })}
      </div>
    </Modal>
  );
};
