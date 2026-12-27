'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Check, ChevronDown, Download, Plus, Search, Trash2, Upload, X } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { MoneyDisplay } from '@/components/MoneyDisplay';
import { TransactionIcon } from '@/components/CategoryIcon';
import { RollContext } from '@/components/motion';
import { Dot, EmptyState, MonthStepper, PageHeader, PageSkeleton, Popover, Skeleton } from '@/components/ui';
import { daysUntil, formatDateWithWeekday, formatMonthYear, toMonthKey } from '@/lib/date';

export default function TransactionsPage() {
  return (
    <Suspense fallback={<PageSkeleton label="Loading transactions" />}>
      <TransactionsFromUrl />
    </Suspense>
  );
}

/**
 * A search picked in the command palette arrives as ?search=, a category picked on the overview as ?category= and ?month=.
 * Each new link starts the page afresh.
 */
function TransactionsFromUrl() {
  const params = useSearchParams();
  const month = params.get('month') ?? '';
  return (
    <Transactions
      key={params.toString()}
      initialSearch={params.get('search') ?? ''}
      initialCategoryId={params.get('category') ?? ''}
      initialMonth={/^\d{4}-\d{2}$/.test(month) ? month : ''}
    />
  );
}

function Transactions({ initialSearch, initialCategoryId, initialMonth }: { initialSearch: string; initialCategoryId: string; initialMonth: string }) {
  const { openTransactionModal, openImportModal, showToast, refreshKey, triggerRefresh } = useApp();

  const [transactions, setTransactions] = useState<any[]>([]);
  const [accounts, setAccounts] = useState<any[]>([]);
  const [categories, setCategories] = useState<any[]>([]);
  const [categoryTree, setCategoryTree] = useState<any[]>([]);
  const [tags, setTags] = useState<any[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');

  // YYYY-MM, or empty for all time: a match from a search can be in any month
  const [selectedMonth, setSelectedMonth] = useState(initialMonth || (initialSearch ? '' : toMonthKey(new Date())));
  const [search, setSearch] = useState(initialSearch);
  const [debouncedSearch, setDebouncedSearch] = useState(initialSearch);
  const [selectedAccountId, setSelectedAccountId] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState(initialCategoryId);
  const [selectedType, setSelectedType] = useState('');
  const [tagsOpen, setTagsOpen] = useState(false);
  const [deletingTxIds, setDeletingTxIds] = useState<Set<string>>(new Set());
  const searchBox = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 250);
    return () => clearTimeout(timer);
  }, [search]);

  // Answers can arrive out of order when filters change quickly: only the newest request may fill the list
  const latestRequest = useRef(0);
  const fetchTransactions = useCallback(() => {
    const request = ++latestRequest.current;
    const params = new URLSearchParams();
    if (selectedMonth) params.set('month', selectedMonth);
    if (debouncedSearch) params.set('search', debouncedSearch);
    if (selectedAccountId) params.set('accountId', selectedAccountId);
    if (selectedCategoryId) params.set('categoryId', selectedCategoryId);
    if (selectedType) params.set('type', selectedType);

    fetch(`/api/transactions?${params.toString()}`)
      .then(async r => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error || 'Failed to load transactions');
        if (request !== latestRequest.current) return;
        setTransactions(d.transactions || []);
        setStatus('ready');
      })
      .catch(err => {
        console.error(err);
        if (request === latestRequest.current) setStatus('failed');
      });
  }, [selectedMonth, debouncedSearch, selectedAccountId, selectedCategoryId, selectedType]);

  useEffect(() => {
    fetch('/api/accounts')
      .then(r => r.json())
      .then(d => setAccounts(d.accounts || []));

    fetch('/api/categories?tree=true')
      .then(r => r.json())
      .then(d => {
        if (d.categories) setCategories(d.categories);
        if (d.tree) setCategoryTree(d.tree);
      });

    fetch('/api/tags')
      .then(r => r.json())
      .then(d => setTags(d.tags || []));
  }, []);

  useEffect(() => {
    fetchTransactions();
  }, [fetchTransactions, refreshKey]);

  const handleDelete = async (id: string, merchantName?: string) => {
    // Dim the row at once, then take it out when the server agrees
    setDeletingTxIds(prev => new Set(prev).add(id));
    try {
      const res = await fetch(`/api/transactions?id=${id}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);

      setTransactions(prev => prev.filter(t => t.id !== id));
      setDeletingTxIds(prev => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });

      showToast(
        `Deleted transaction${merchantName ? ` "${merchantName}"` : ''}`,
        'info',
        async () => {
          await fetch(`/api/transactions?id=${data.undoId}&restore=true`, { method: 'DELETE' });
          showToast('Transaction restored');
          triggerRefresh();
        }
      );

      triggerRefresh();
    } catch (err: any) {
      setDeletingTxIds(prev => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      showToast(err.message || 'Failed to delete', 'error');
    }
  };

  // Newest day first, with what came in and went out on it
  const days = useMemo(() => {
    const groups = new Map<string, { date: string; items: any[]; income: number; expense: number }>();
    for (const tx of transactions) {
      const group = groups.get(tx.date) ?? { date: tx.date as string, items: [] as any[], income: 0, expense: 0 };
      group.items.push(tx);
      if (tx.type === 'income') group.income += tx.amount;
      if (tx.type === 'expense') group.expense += tx.amount;
      groups.set(tx.date, group);
    }
    return [...groups.values()].sort((a, b) => b.date.localeCompare(a.date));
  }, [transactions]);

  const income = days.reduce((sum, day) => sum + day.income, 0);
  const expense = days.reduce((sum, day) => sum + day.expense, 0);

  // Set of tag names already present in search query
  const existingSearchTags = useMemo(() => {
    const matches = search.match(/#([a-zA-Z0-9_\-]+)/g);
    if (!matches) return new Set<string>();
    return new Set(matches.map(m => m.replace(/^#/, '').toLowerCase()));
  }, [search]);

  // Active tag token currently being typed (e.g. #repayment -> repayment)
  const currentTypingTag = useMemo(() => {
    const match = search.match(/#([a-zA-Z0-9_\-]*)$/);
    return match ? match[1].toLowerCase() : '';
  }, [search]);

  // Tag suggestions:
  // If actively typing #token, match that token.
  // Otherwise, show all available tags so the user can easily select more tags on subsequent clicks!
  const matchingTagSuggestions = useMemo(() => {
    if (!tags || tags.length === 0) return [];
    if (currentTypingTag) {
      return tags.filter(t => t.name.toLowerCase().includes(currentTypingTag));
    }
    // Return all tags, sorting unselected tags to the front
    return [...tags].sort((a, b) => {
      const aSelected = existingSearchTags.has(a.name.toLowerCase()) ? 1 : 0;
      const bSelected = existingSearchTags.has(b.name.toLowerCase()) ? 1 : 0;
      return aSelected - bSelected;
    });
  }, [tags, currentTypingTag, existingSearchTags]);

  const handleToggleSearchTag = (tagName: string) => {
    const lower = tagName.toLowerCase();
    if (existingSearchTags.has(lower)) {
      // Remove this tag from search
      setSearch(prev => {
        const regex = new RegExp(`\\s*#${tagName}\\b`, 'gi');
        return prev.replace(regex, '').trimStart();
      });
    } else {
      // Append this tag to search
      setSearch(prev => {
        const trimmed = prev.trim();
        if (!trimmed) return `#${tagName} `;
        if (/#([a-zA-Z0-9_\-]*)$/.test(trimmed)) {
          return trimmed.replace(/#([a-zA-Z0-9_\-]*)$/, `#${tagName} `);
        }
        return `${trimmed} #${tagName} `;
      });
    }
  };

  const hasActiveFilters = Boolean(search || selectedType || selectedAccountId || selectedCategoryId);

  const handleClearFilters = () => {
    setSearch('');
    setSelectedType('');
    setSelectedAccountId('');
    setSelectedCategoryId('');
  };

  const period = selectedMonth ? formatMonthYear(selectedMonth) : 'All time';

  return (
    <>
      <PageHeader title="Transactions">
        <a href="/api/export?format=csv" className="btn-secondary" download><Download size={16} aria-hidden /> Export CSV</a>
        <button type="button" className="btn-secondary only-narrow" onClick={openImportModal}><Upload size={16} aria-hidden /> Import</button>
      </PageHeader>

      <section className="panel">
        <div className="panel-head" style={{ borderBottom: '1px solid var(--border-default)' }}>
          <div className="cluster" style={{ marginLeft: '-0.5rem' }}>
            <MonthStepper value={selectedMonth} onChange={setSelectedMonth} />
            {selectedMonth && <button type="button" className="btn-ghost btn-sm" onClick={() => setSelectedMonth('')}>All time</button>}
          </div>
          <RollContext value={true}><dl className="totals">
            <div><dt>In</dt><dd><MoneyDisplay amount={income} tone="flow" /></dd></div>
            <div><dt>Out</dt><dd><MoneyDisplay amount={expense} /></dd></div>
            <div><dt>Net</dt><dd><MoneyDisplay amount={income - expense} showSign tone="gain" /></dd></div>
          </dl></RollContext>
        </div>

        <div className="filters">
          <div ref={searchBox} className="input-icon">
            <Search size={16} aria-hidden />
            <input
              type="text"
              className="form-input"
              aria-label="Search transactions"
              placeholder="Payee, note, amount or #tag"
              value={search}
              onChange={e => {
                setSearch(e.target.value);
                setTagsOpen(true);
              }}
              onClick={() => setTagsOpen(true)}
              style={{ paddingRight: search ? '2.25rem' : undefined }}
            />
            {search && (
              <button type="button" className="btn-icon" onClick={() => setSearch('')} aria-label="Clear search" style={{ position: 'absolute', right: 3, top: '50%', transform: 'translateY(-50%)', width: 30, height: 30 }}>
                <X size={14} />
              </button>
            )}
            {tagsOpen && matchingTagSuggestions.length > 0 && (
              <Popover anchor={searchBox} onClose={() => setTagsOpen(false)} matchWidth role="group" aria-label="Filter by tag">
                <div style={{ padding: '0.625rem', maxWidth: 420 }}>
                  <div className="small muted" style={{ marginBottom: '0.5rem' }}>Filter by tag</div>
                  <div className="cluster" style={{ gap: '0.375rem' }}>
                    {matchingTagSuggestions.map((tag: any) => (
                      <button
                        key={tag.id || tag.name}
                        type="button"
                        className="btn-secondary btn-sm"
                        aria-pressed={existingSearchTags.has(tag.name.toLowerCase())}
                        // Keeps the cursor in the search field
                        onMouseDown={e => e.preventDefault()}
                        onClick={() => handleToggleSearchTag(tag.name)}
                      >
                        {existingSearchTags.has(tag.name.toLowerCase()) ? <Check size={13} /> : <Dot color={tag.color} />}
                        {tag.name}
                      </button>
                    ))}
                  </div>
                </div>
              </Popover>
            )}
          </div>

          <select className="form-select" aria-label="Type" value={selectedType} onChange={e => setSelectedType(e.target.value)}>
            <option value="">All types</option>
            <option value="expense">Expenses</option>
            <option value="income">Income</option>
            <option value="transfer">Transfers</option>
          </select>

          <select className="form-select" aria-label="Account" value={selectedAccountId} onChange={e => setSelectedAccountId(e.target.value)}>
            <option value="">All accounts</option>
            {accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>

          <CategoryFilter value={selectedCategoryId} onChange={setSelectedCategoryId} categoryTree={categoryTree} categories={categories} selectedType={selectedType} />

          {hasActiveFilters && <button type="button" className="btn-ghost" onClick={handleClearFilters}>Clear</button>}
        </div>

        {status === 'loading' ? (
          <div role="status" className="stack" style={{ padding: '1.25rem 1.125rem' }}>
            <span className="sr-only">Loading transactions</span>
            {[82, 64, 74, 58, 70].map(width => <Skeleton key={width} width={`${width}%`} />)}
          </div>
        ) : status === 'failed' ? (
          <EmptyState title="Transactions didn’t load" action={<button type="button" className="btn-secondary" onClick={fetchTransactions}>Try again</button>}>
            Check your connection. Your records are not affected.
          </EmptyState>
        ) : days.length === 0 ? (
          hasActiveFilters ? (
            <EmptyState
              title="Nothing matches these filters"
              action={
                <>
                  {selectedMonth && <button type="button" className="btn-secondary" onClick={() => setSelectedMonth('')}>Search all time</button>}
                  <button type="button" className="btn-ghost" onClick={handleClearFilters}>Clear filters</button>
                </>
              }
            >
              {selectedMonth ? `Only ${period} was searched.` : undefined}
            </EmptyState>
          ) : (
            <EmptyState
              title={selectedMonth ? `No transactions in ${period}` : 'No transactions yet'}
              action={
                <>
                  <button type="button" className="btn-primary" onClick={() => openTransactionModal('expense')}><Plus size={16} /> Add transaction</button>
                  <button type="button" className="btn-secondary" onClick={openImportModal}><Upload size={16} /> Import a statement</button>
                </>
              }
            />
          )
        ) : (
          <table className="table table-hover txn-table">
            <thead className="only-wide">
              <tr>
                <th scope="col">Payee</th>
                <th scope="col">Category</th>
                <th scope="col">Account</th>
                <th scope="col" className="right">Amount</th>
                <th scope="col"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            {days.map(day => (
              <tbody key={day.date}>
                <tr className="group-row">
                  <th scope="rowgroup" colSpan={5}>
                    <div className="spread">
                      <span className="num">{dayLabel(day.date)}</span>
                      <span className="cluster" style={{ gap: '0.875rem', fontWeight: 400 }}>
                        {day.expense > 0 && <span>Out <MoneyDisplay amount={day.expense} /></span>}
                        {day.income > 0 && <span>In <MoneyDisplay amount={day.income} /></span>}
                      </span>
                    </div>
                  </th>
                </tr>
                {day.items.map(tx => {
                  const transfer = tx.type === 'transfer';
                  const deleting = deletingTxIds.has(tx.id);
                  const edit = () => openTransactionModal(tx.type, tx.account_id, tx);
                  const category = transfer ? 'Transfer' : tx.category_name || (tx.splits?.length ? 'Split' : 'Uncategorized');
                  const rowTags = tx.tag_objects?.length ? tx.tag_objects : (tx.tags || []).map((name: string) => ({ id: name, name }));
                  return (
                    <tr
                      key={tx.id}
                      className={deleting ? 'row-deleting' : undefined}
                      style={{ cursor: 'pointer' }}
                      // The whole row opens it; the payee is the button for keyboards
                      onClick={event => { if (!(event.target as HTMLElement).closest('button')) edit(); }}
                    >
                      <td>
                        <div className="txn-payee">
                        <TransactionIcon tx={tx} />
                        <div style={{ minWidth: 0 }}>
                        <button type="button" className="txn-title truncate" onClick={edit} title="Edit transaction">
                          {transfer
                            ? tx.destination_account_name ? `Transfer to ${tx.destination_account_name}` : `Transfer from ${tx.peer_account_name}`
                            : tx.merchant_name || 'No payee'}
                        </button>
                        <div className="only-narrow small muted truncate">{category}, {tx.account_name}</div>
                        {tx.notes && <div className="small muted truncate" title={tx.notes}>{tx.notes}</div>}
                        {(tx.splits?.length > 0 || rowTags.length > 0) && (
                          <div className="cluster" style={{ gap: '0 0.625rem' }}>
                            {tx.splits?.length > 0 && <span className="small muted">Split into {tx.splits.length}</span>}
                            {rowTags.map((tag: any) => {
                              const active = existingSearchTags.has(tag.name.toLowerCase());
                              return (
                                <button key={tag.id || tag.name} type="button" className="tag-button" aria-pressed={active} onClick={() => handleToggleSearchTag(tag.name)} title={active ? `Stop filtering by ${tag.name}` : `Filter by ${tag.name}`}>
                                  <Dot color={tag.color} />{tag.name}
                                </button>
                              );
                            })}
                          </div>
                        )}
                        </div>
                        </div>
                      </td>
                      <td className="only-wide">
                        <span className={`truncate ${tx.category_name || transfer ? 'secondary' : 'muted'}`} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                          <span className="truncate">{category}</span>
                        </span>
                      </td>
                      <td className="only-wide secondary"><div className="truncate" title={tx.account_name}>{tx.account_name}</div></td>
                      <td className="right" style={{ fontWeight: 500 }}>
                        <MoneyDisplay
                          amount={transfer || tx.type === 'income' ? tx.amount : -tx.amount}
                          currency={tx.currency}
                          tone={transfer ? 'none' : 'flow'}
                          showSign={!transfer}
                          className={transfer ? 'muted' : ''}
                        />
                      </td>
                      <td className="right">
                        <button type="button" className="btn-icon" onClick={() => handleDelete(tx.id, tx.merchant_name)} disabled={deleting} aria-label={`Delete ${tx.merchant_name || 'transaction'}`} title="Delete">
                          <Trash2 size={15} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            ))}
          </table>
        )}
      </section>
    </>
  );
}

const dayLabel = (date: string) => {
  const days = daysUntil(date);
  const written = formatDateWithWeekday(date);
  return days === 0 ? `Today, ${written}` : days === -1 ? `Yesterday, ${written}` : written;
};

function CategoryFilter({ value: selectedCategoryId, onChange, categoryTree, categories, selectedType }: {
  value: string;
  onChange: (id: string) => void;
  categoryTree: any[];
  categories: any[];
  selectedType: string;
}) {
  const [open, setOpen] = useState(false);
  const [categorySearch, setCategorySearch] = useState('');
  const trigger = useRef<HTMLButtonElement>(null);

  // Helper to resolve selected category object
  const selectedCategoryObj = useMemo(() => {
    if (!selectedCategoryId) return null;
    for (const parent of categoryTree) {
      if (parent.id === selectedCategoryId) {
        return { ...parent, fullName: parent.name, isParent: true };
      }
      if (parent.subcategories) {
        for (const sub of parent.subcategories) {
          if (sub.id === selectedCategoryId) {
            return { ...sub, parentName: parent.name, fullName: `${parent.name} › ${sub.name}`, isParent: false };
          }
        }
      }
    }
    const flat = categories.find(c => c.id === selectedCategoryId);
    if (flat) return { ...flat, fullName: flat.name, isParent: !flat.parent_id };
    return null;
  }, [selectedCategoryId, categoryTree, categories]);

  // Filter category tree for searchable combobox
  const filteredCategoryTree = useMemo(() => {
    const query = categorySearch.trim().toLowerCase();
    const typeMatching = categoryTree.filter(cat => {
      if (!selectedType) return true;
      return !cat.type || cat.type === selectedType;
    });

    if (!query) return typeMatching;

    const result: any[] = [];
    for (const parent of typeMatching) {
      const parentMatches = parent.name.toLowerCase().includes(query);
      const matchingSubs = (parent.subcategories || []).filter((sub: any) =>
        sub.name.toLowerCase().includes(query) || parentMatches
      );
      if (parentMatches || matchingSubs.length > 0) {
        result.push({
          ...parent,
          subcategories: matchingSubs,
        });
      }
    }
    return result;
  }, [categoryTree, categorySearch, selectedType]);

  const choose = (id: string) => {
    onChange(id);
    setOpen(false);
    setCategorySearch('');
    trigger.current?.focus();
  };

  const option = (id: string, name: string, color?: string, child = false) => (
    <button key={id || 'all'} type="button" className="menu-item" aria-current={selectedCategoryId === id || undefined} onClick={() => choose(id)} style={{ paddingLeft: child ? '1.75rem' : undefined }}>
      {id && !child && <Dot color={color} />}
      <span className={`row-main truncate ${child ? 'secondary' : ''}`}>{name}</span>
      {selectedCategoryId === id && <Check size={15} />}
    </button>
  );

  return (
    <div>
      <button ref={trigger} type="button" className="form-input spread" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="truncate">{selectedCategoryObj ? selectedCategoryObj.fullName : 'All categories'}</span>
        <ChevronDown size={16} className="muted" aria-hidden />
      </button>
      {open && (
        <Popover anchor={trigger} onClose={() => { setOpen(false); trigger.current?.focus(); }} matchWidth role="dialog" aria-label="Filter by category">
          <div style={{ padding: '0.375rem', width: 'max(100%, 250px)' }}>
            <input
              type="text"
              className="form-input"
              aria-label="Find a category"
              placeholder="Find a category"
              value={categorySearch}
              onChange={e => setCategorySearch(e.target.value)}
              style={{ marginBottom: '0.25rem' }}
            />
            {!categorySearch && option('', 'All categories')}
            {filteredCategoryTree.map(parent => (
              <React.Fragment key={parent.id}>
                {option(parent.id, parent.name, parent.color)}
                {parent.subcategories?.map((sub: any) => option(sub.id, sub.name, sub.color || parent.color, true))}
              </React.Fragment>
            ))}
            {filteredCategoryTree.length === 0 && <p className="muted small" style={{ padding: '0.5rem 0.625rem' }}>No category matches “{categorySearch}”.</p>}
          </div>
        </Popover>
      )}
    </div>
  );
}
