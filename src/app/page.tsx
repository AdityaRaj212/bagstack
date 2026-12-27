'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { AlertTriangle, CheckCircle2, Info, Plus, Upload } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { MoneyDisplay } from '@/components/MoneyDisplay';
import { LandingPage } from '@/components/LandingPage';
import { BarChart, Legend, SpendingBlocks } from '@/components/charts';
import { TransactionIcon } from '@/components/CategoryIcon';
import { RollContext } from '@/components/motion';
import { DateTile, Dot, EmptyState, Figure, Figures, LoadFailed, Meter, PageHeader, PageSkeleton, Panel } from '@/components/ui';
import { daysUntil, formatDateWords, formatDue, formatMonthYear } from '@/lib/date';
import { formatWhole } from '@/lib/money';

const CASH_FLOW = [
  { name: 'Money in', color: 'var(--chart-2)' },
  { name: 'Money out', color: 'var(--chart-1)' },
];

const INSIGHT_ICONS = {
  warning: { icon: AlertTriangle, className: 'warn', label: 'Needs attention' },
  positive: { icon: CheckCircle2, className: 'income', label: 'Good' },
  info: { icon: Info, className: 'muted', label: 'Note' },
};

export default function OverviewPage() {
  const { openTransactionModal, openImportModal, refreshKey, isAuthenticated, openAuthModal, enterDemoMode } = useApp();
  const [data, setData] = useState<any>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  // An earlier month picked in the chart. Its own figures come from the server, like the current ones.
  const [picked, setPicked] = useState<string | null>(null);
  const [past, setPast] = useState<any>(null);

  useEffect(() => {
    if (!isAuthenticated || !picked) return;
    let stale = false;
    fetch(`/api/dashboard?month=${picked}`)
      .then(async r => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error || 'Failed to load the month');
        if (!stale) setPast({ month: picked, metrics: d.metrics, categories: d.topCategories || [] });
      })
      .catch(err => {
        console.error(err);
        if (!stale) setPicked(null);
      });
    return () => { stale = true; };
  }, [isAuthenticated, picked, refreshKey]);

  useEffect(() => {
    if (!isAuthenticated) return;
    fetch('/api/dashboard')
      .then(async r => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error || 'Failed to load the overview');
        setData(d);
        setStatus('ready');
      })
      .catch(err => {
        console.error(err);
        // Figures that were already loaded stay on screen
        setStatus(current => (current === 'ready' ? current : 'failed'));
      });
  }, [isAuthenticated, refreshKey]);

  if (!isAuthenticated) {
    return <LandingPage onOpenAuth={openAuthModal} onEnterDemo={enterDemoMode} />;
  }

  if (status === 'loading') return <PageSkeleton label="Loading your overview" />;

  if (status === 'failed') return <LoadFailed what="Your overview" />;

  const metrics = data.metrics;
  const accounts: any[] = data.accounts || [];
  // The month on show: until a picked one has arrived, the current figures stay
  const shown = picked && past?.month === picked
    ? { month: picked, metrics: past.metrics, categories: past.categories as any[] }
    : { month: metrics.month as string, metrics, categories: (data.topCategories || []) as any[] };
  const isNow = shown.month === metrics.month;
  const recent: any[] = data.recentTransactions || [];
  const goals: any[] = data.goals || [];
  const insights: any[] = [...(data.insights || [])].sort((a, b) => Number(b.type === 'warning') - Number(a.type === 'warning'));
  const trend: any[] = data.cashFlowTrend || [];
  // The fullest budgets are the ones worth a look
  const budgets: any[] = [...(data.budgets || [])].sort((a, b) => b.percentUsed - a.percentUsed).slice(0, 5);
  const upcoming: any[] = (data.subscriptions?.subscriptions || [])
    .filter((sub: any) => sub.status === 'active')
    .sort((a: any, b: any) => String(a.next_billing_date).localeCompare(String(b.next_billing_date)))
    .slice(0, 5);

  return (
    <>
      <PageHeader title="Overview" />

      <div className="stack stack-lg">
        <div className="overview-top">
          <Position metrics={metrics} />

          <section className="panel month">
            <div className="spread" style={{ flexWrap: 'wrap', marginBottom: '0.875rem' }}>
              <h2>{formatMonthYear(shown.month)}</h2>
              {isNow
                ? <Legend series={CASH_FLOW} />
                : <button type="button" className="btn-secondary btn-sm" onClick={() => setPicked(null)}>Back to {formatMonthYear(metrics.month)}</button>}
            </div>
            <Figures>
              <Figure label="Money in"><MoneyDisplay amount={shown.metrics.monthlyIncome} whole tone="flow" /></Figure>
              <Figure label="Money out"><MoneyDisplay amount={shown.metrics.monthlyExpenses} whole /></Figure>
              <Figure
                label="Kept"
                note={shown.metrics.monthlyIncome > 0 ? `${shown.metrics.savingsRate}% of what came in` : undefined}
              >
                <MoneyDisplay amount={shown.metrics.monthlySavings} whole tone="gain" />
              </Figure>
            </Figures>
            <BarChart
              label="Money in and out by month. Pick a month to see its figures"
              series={CASH_FLOW}
              height={168}
              selected={picked ?? metrics.month}
              onSelect={month => setPicked(month === metrics.month ? null : month)}
              points={trend.map(item => ({
                key: item.month,
                label: item.monthLabel.split(' ')[0],
                title: formatMonthYear(item.month),
                values: [item.income, item.expense],
                note: { label: 'Kept', value: item.income - item.expense },
              }))}
            />
          </section>
        </div>

        <div className="with-rail">
          <div className="stack stack-lg">
            <Panel
              title={isNow ? 'Where it went this month' : `Where it went in ${formatMonthYear(shown.month)}`}
              action={shown.categories.length > 0 && <Link href="/reports" className="link small">Open reports</Link>}
            >
              {shown.categories.length === 0 ? (
                <p className="muted">No spending recorded in {formatMonthYear(shown.month)}.</p>
              ) : (
                <SpendingBlocks
                  key={shown.month}
                  items={shown.categories.map(category => ({
                    ...category,
                    href: category.id === 'uncategorized' ? undefined : `/transactions?category=${encodeURIComponent(category.id)}&month=${shown.month}`,
                  }))}
                />
              )}
            </Panel>

            <Panel title="Recent transactions" flush action={recent.length > 0 && <Link href="/transactions" className="link small">See all</Link>}>
              {recent.length === 0 ? (
                <EmptyState
                  title="No transactions yet"
                  action={
                    <>
                      <button type="button" className="btn-primary" onClick={() => openTransactionModal('expense')}><Plus size={16} /> Add transaction</button>
                      <button type="button" className="btn-secondary" onClick={openImportModal}><Upload size={16} /> Import a statement</button>
                    </>
                  }
                >
                  Add one by hand, or import a bank statement to bring in a whole month at once.
                </EmptyState>
              ) : (
                <div className="rows">
                  {recent.map(tx => {
                    const transfer = tx.type === 'transfer';
                    return (
                      <button key={tx.id} type="button" className="row" onClick={() => openTransactionModal(tx.type, tx.account_id, tx)}>
                        <TransactionIcon tx={tx} />
                        <span className="row-main">
                          <span className="row-title truncate" style={{ display: 'block' }}>
                            {transfer
                              ? tx.destination_account_name ? `Transfer to ${tx.destination_account_name}` : `Transfer from ${tx.peer_account_name}`
                              : tx.merchant_name || 'No payee'}
                          </span>
                          <span className="row-meta truncate" style={{ display: 'block' }}>
                            {[transfer ? null : tx.category_name || (tx.splits?.length ? `Split into ${tx.splits.length}` : 'Uncategorized'), tx.account_name].filter(Boolean).join(', ')}
                          </span>
                        </span>
                        <span className="row-end">
                          <span style={{ display: 'block', fontWeight: 500 }}>
                            <MoneyDisplay amount={transfer || tx.type === 'income' ? tx.amount : -tx.amount} currency={tx.currency} showSign={!transfer} tone={transfer ? 'none' : 'flow'} />
                          </span>
                          <span className="row-meta num">{formatDateWords(tx.date)}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </Panel>

            <div className={goals.length > 0 ? 'two-col' : undefined}>
              <Panel title="Budgets" action={<Link href="/budgets" className="link small">All budgets</Link>}>
                {budgets.length === 0 ? (
                  <p className="muted">Set a monthly limit for a category to see what is left of it.</p>
                ) : (
                  <div className="stack" style={{ gap: '0.875rem' }}>
                    {budgets.map(budget => (
                      <div key={budget.id} className="stack" style={{ gap: '0.375rem' }}>
                        <div className="spread">
                          <span className="truncate">{budget.category_name}</span>
                          <span className={`num small ${budget.isOverspent ? 'negative' : 'muted'}`}>
                            {formatWhole(Math.abs(budget.remaining))} {budget.isOverspent ? 'over' : 'left'}
                          </span>
                        </div>
                        <Meter percent={budget.percentUsed} tone={budget.isOverspent ? 'danger' : budget.percentUsed >= 85 ? 'warning' : 'default'} label={`${budget.category_name} budget used`} />
                      </div>
                    ))}
                  </div>
                )}
              </Panel>

              {goals.length > 0 && (
                <Panel title="Goals" action={<Link href="/goals" className="link small">All goals</Link>}>
                  <div className="stack" style={{ gap: '0.875rem' }}>
                    {goals.slice(0, 4).map(goal => (
                      <div key={goal.id} className="stack" style={{ gap: '0.375rem' }}>
                        <div className="spread">
                          <span className="truncate">{goal.name}</span>
                          <span className="num small muted">{goal.percent}%</span>
                        </div>
                        <Meter percent={goal.percent} tone="good" label={`${goal.name} funded`} />
                      </div>
                    ))}
                  </div>
                </Panel>
              )}
            </div>
          </div>

          <div className="stack stack-lg rail">
            {insights.length > 0 && (
              <Panel title="Worth knowing" flush>
                <div className="rows">
                  {insights.map((insight, index) => {
                    const { icon: Icon, className, label } = INSIGHT_ICONS[insight.type as keyof typeof INSIGHT_ICONS] ?? INSIGHT_ICONS.info;
                    return (
                      <div key={index} className="row" style={{ alignItems: 'flex-start' }}>
                        <Icon size={16} className={className} aria-label={label} style={{ marginTop: 2 }} />
                        <div className="row-main">
                          <div className="row-title">{insight.title}</div>
                          <div className="row-meta">{insight.description}</div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </Panel>
            )}

            <Panel title="Coming up" flush action={<Link href="/subscriptions" className="link small">Subscriptions</Link>}>
              {upcoming.length === 0 ? (
                <p className="muted empty-sm">No bills due. Add subscriptions to see them here before they are charged.</p>
              ) : (
                <div className="rows">
                  {upcoming.map(sub => (
                    <div key={sub.id} className="row">
                      <DateTile date={sub.next_billing_date} due={(daysUntil(sub.next_billing_date) ?? 1) <= 0} />
                      <div className="row-main">
                        <div className="row-title truncate">{sub.name}</div>
                        <div className="row-meta">{formatDue(sub.next_billing_date)}</div>
                      </div>
                      <MoneyDisplay amount={sub.amount} />
                    </div>
                  ))}
                </div>
              )}
            </Panel>

            <Panel title="Accounts" flush action={<Link href="/accounts" className="link small">Manage</Link>}>
              {accounts.length === 0 ? (
                <p className="muted empty-sm">Add your first account to start tracking a balance.</p>
              ) : (
                <div className="rows">
                  {accounts.map(account => (
                    <div key={account.id} className="row">
                      <Dot color={account.color} />
                      <span className="row-main truncate">{account.name}</span>
                      <MoneyDisplay amount={account.isLiability ? -account.current_balance : account.current_balance} currency={account.currency} whole />
                    </div>
                  ))}
                </div>
              )}
            </Panel>
          </div>
        </div>
      </div>
    </>
  );
}

/** Net worth, with what it is made of drawn to one scale: everything owned above everything owed. */
function Position({ metrics }: { metrics: any }) {
  const other = metrics.totalAssets - metrics.cashBalance - metrics.investmentBalance;
  const loans = metrics.totalLiabilities - metrics.creditCardOutstanding;
  const sides = [
    {
      label: 'You own',
      total: metrics.totalAssets,
      parts: [
        { name: 'Cash and bank', value: metrics.cashBalance, color: 'var(--signal)' },
        { name: 'Investments', value: metrics.investmentBalance, color: 'color-mix(in oklab, var(--signal) 52%, var(--on-deep))' },
        { name: 'Other', value: other, color: 'color-mix(in oklab, var(--signal) 18%, var(--on-deep))' },
      ],
    },
    {
      label: 'You owe',
      total: metrics.totalLiabilities,
      parts: [
        { name: 'Loans and EMIs', value: loans, color: 'var(--deep-owed)' },
        { name: 'Credit cards', value: metrics.creditCardOutstanding, color: 'color-mix(in oklab, var(--deep-owed) 42%, var(--on-deep))' },
      ],
    },
  ];
  const scale = Math.max(metrics.totalAssets, metrics.totalLiabilities, 1);

  return (
    <section className="position">
      <div>
        <h2>Net worth</h2>
        <div className="position-total"><RollContext value={true}><MoneyDisplay amount={metrics.netWorth} whole /></RollContext></div>
      </div>
      <div className="position-sides">
        {sides.map(side => (
          <div key={side.label}>
            <div className="spread">
              <span>{side.label}</span>
              <MoneyDisplay amount={side.total} whole className="strong" />
            </div>
            <div className="position-bar" aria-hidden>
              {side.parts.filter(part => part.value > 0).map(part => (
                <span key={part.name} title={`${part.name} ${formatWhole(part.value)}`} style={{ width: `${(part.value / scale) * 100}%`, background: part.color }} />
              ))}
            </div>
            <div className="legend">
              {side.parts.filter(part => part.value !== 0).map(part => (
                <span key={part.name}>
                  <i style={{ '--dot': part.color } as React.CSSProperties} />
                  {part.name} <span className="num">{formatWhole(part.value)}</span>
                </span>
              ))}
              {side.total === 0 && <span>Nothing recorded</span>}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
