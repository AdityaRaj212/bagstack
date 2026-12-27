'use client';

import React, { useState, useEffect } from 'react';
import { Download } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { MoneyDisplay } from '@/components/MoneyDisplay';
import { BarChart, ExpenseDonutChart, Legend } from '@/components/charts';
import { Dot, Figure, Figures, Meter, MonthStepper, Notice, PageHeader, PageSkeleton, Panel, Segmented } from '@/components/ui';
import { formatDateWords, formatMonthYear, toMonthKey } from '@/lib/date';
import { formatWhole } from '@/lib/money';

const CASH_FLOW = [
  { name: 'Money in', color: 'var(--chart-2)' },
  { name: 'Money out', color: 'var(--chart-1)' },
];
const DAILY = [{ name: 'Spent', color: 'var(--chart-1)' }];

const signed = (value: number) => `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value)}%`;

export default function ReportsPage({
  initialData,
  initialForecast,
}: {
  initialData?: any;
  initialForecast?: any;
} = {}) {
  const { refreshKey } = useApp();

  // Selected Month (YYYY-MM)
  const currentMonthStr = toMonthKey(new Date());
  const [selectedMonth, setSelectedMonth] = useState<string>(currentMonthStr);

  // Month Comparison State
  const [compareEnabled, setCompareEnabled] = useState(false);
  const [compareMonth, setCompareMonth] = useState<string>(() => {
    const now = new Date();
    return toMonthKey(new Date(now.getFullYear(), now.getMonth() - 1, 1));
  });

  // Analytics view mode: 'category' or 'tag'
  const [analyticsView, setAnalyticsView] = useState<'category' | 'tag'>('category');

  // Chart presentation mode: 'split' | 'chart' | 'list'
  const [chartLayout, setChartLayout] = useState<'split' | 'chart' | 'list'>('split');
  const [hoveredAnalyticsId, setHoveredAnalyticsId] = useState<string | null>(null);

  const [data, setData] = useState<any>(initialData || null);
  const [forecast, setForecast] = useState<any>(initialForecast || null);
  const [loading, setLoading] = useState(!initialData);

  // Load analytics when selectedMonth or compareMonth changes
  useEffect(() => {
    if (initialData && !compareEnabled && selectedMonth === currentMonthStr) {
      return;
    }
    // Stepping through months quickly must not let an older answer replace a newer one
    let stale = false;
    setLoading(true);
    const params = new URLSearchParams();
    params.set('month', selectedMonth);
    if (compareEnabled && compareMonth) {
      params.set('compareMonth', compareMonth);
    }

    Promise.all([
      fetch(`/api/reports?${params.toString()}`).then(r => r.json()),
      fetch('/api/forecast').then(r => r.json()),
    ])
      .then(([rep, fc]) => {
        if (stale) return;
        setData(rep);
        setForecast(fc);
        setLoading(false);
      })
      .catch(err => {
        if (stale) return;
        console.error(err);
        setData({ error: 'Check your connection and try again.' });
        setLoading(false);
      });
    return () => { stale = true; };
  }, [selectedMonth, compareEnabled, compareMonth, refreshKey]);

  if (loading && !data) return <PageSkeleton label="Loading reports" />;

  if (data?.error) {
    return (
      <Notice tone="danger" role="alert" title="Reports didn’t load">
        <p>{data.error}</p>
        <button type="button" className="btn-secondary btn-sm" style={{ marginTop: '0.625rem' }} onClick={() => window.location.reload()}>Try again</button>
      </Notice>
    );
  }

  const spendingByCategory = Array.isArray(data?.spendingByCategory) ? data.spendingByCategory : [];
  const spendingByTag = Array.isArray(data?.spendingByTag) ? data.spendingByTag : [];
  const spendingByMerchant = Array.isArray(data?.spendingByMerchant) ? data.spendingByMerchant : [];
  const periods = Array.isArray(forecast?.periods) ? forecast.periods : [];
  const dailySpending = Array.isArray(data?.dailySpending?.days)
    ? data.dailySpending.days
    : Array.isArray(data?.dailySpending)
    ? data.dailySpending
    : [];
  const budgetHealth = data?.budgetHealth && typeof data.budgetHealth === 'object' ? data.budgetHealth : null;
  const comparison = data?.comparison && typeof data.comparison === 'object' ? data.comparison : null;
  const metrics = (data?.metrics && typeof data.metrics === 'object') ? data.metrics : {};

  const totalMonthSpend = metrics.monthlyExpenses || 0;
  const totalMonthIncome = metrics.monthlyIncome || 0;
  const daysInMonth = dailySpending.length || 30;
  const today = new Date();
  const [selYear, selMon] = selectedMonth.split('-').map(Number);
  const isCurrentMonth = selYear === today.getFullYear() && selMon === (today.getMonth() + 1);
  const elapsedDays = isCurrentMonth ? today.getDate() : daysInMonth;
  const avgDailySpend = elapsedDays > 0 ? Math.round(totalMonthSpend / elapsedDays) : 0;


  // Active analytics data based on view mode
  const activeAnalytics = analyticsView === 'category' ? spendingByCategory : spendingByTag;
  const analyticsLabel = analyticsView === 'category' ? 'Category' : 'Tag';

  const kept = totalMonthIncome - totalMonthSpend;
  const spentShare = totalMonthIncome > 0 ? Math.round((totalMonthSpend * 100) / totalMonthIncome) : 0;
  const trend = Array.isArray(data?.cashFlowTrend) ? data.cashFlowTrend : [];
  const topMerchant = spendingByMerchant.reduce((max: number, m: any) => Math.max(max, m.total || 0), 0);
  const watched = [
    ...(budgetHealth?.overBudgetItems || []).map((item: any) => ({ ...item, over: true })),
    ...(budgetHealth?.nearLimitItems || []),
  ];

  const breakdown = (
    <div className="stack" style={{ gap: '0.75rem' }}>
      {activeAnalytics.map((item: any, index: number) => (
        <div
          key={item.id || index}
          className="stack"
          style={{ gap: '0.3125rem', opacity: hoveredAnalyticsId && hoveredAnalyticsId !== item.id ? 0.55 : 1, transition: 'opacity var(--transition-fast)' }}
          onMouseEnter={() => setHoveredAnalyticsId(item.id)}
          onMouseLeave={() => setHoveredAnalyticsId(null)}
        >
          <div className="spread">
            <span className="cluster" style={{ minWidth: 0 }}>
              <Dot color={item.color} />
              <span>{item.name || 'Uncategorized'}</span>
              {analyticsView === 'tag' && item.count > 0 && <span className="small muted">{item.count} {item.count === 1 ? 'transaction' : 'transactions'}</span>}
            </span>
            <span className="num"><span className="strong">{formatWhole(item.total || 0)}</span> <span className="muted">{item.percentage || 0}%</span></span>
          </div>
          <Meter percent={item.percentage || 0} color={item.color} label={`${item.name || 'Uncategorized'}, share of spending`} />
        </div>
      ))}
    </div>
  );

  const donut = (
    <ExpenseDonutChart items={activeAnalytics} totalSpend={totalMonthSpend} analyticsLabel={analyticsLabel} hoveredId={hoveredAnalyticsId} onHover={setHoveredAnalyticsId} />
  );

  return (
    <>
      <PageHeader title="Reports">
        <a href="/api/export?format=csv" download className="btn-secondary"><Download size={16} aria-hidden /> CSV</a>
        <a href="/api/export?format=json" download className="btn-secondary"><Download size={16} aria-hidden /> JSON backup</a>
      </PageHeader>

      <div className="stack" aria-busy={loading} style={{ opacity: loading ? 0.6 : 1, transition: 'opacity var(--transition-normal)' }}>
        <div className="spread" style={{ flexWrap: 'wrap' }}>
          <div style={{ marginLeft: '-0.5rem' }}><MonthStepper value={selectedMonth} onChange={setSelectedMonth} /></div>
          <div className="cluster">
            <label className="check">
              <input type="checkbox" checked={compareEnabled} onChange={e => setCompareEnabled(e.target.checked)} />
              <span>Compare with</span>
            </label>
            <input type="month" className="form-input" style={{ width: 'auto' }} aria-label="Month to compare with" disabled={!compareEnabled} value={compareMonth} onChange={e => { if (e.target.value) setCompareMonth(e.target.value); }} />
          </div>
        </div>

        <Figures>
          <Figure label="Money in"><MoneyDisplay amount={totalMonthIncome} whole tone="flow" /></Figure>
          <Figure label="Money out" note={totalMonthIncome > 0 ? `${spentShare}% of what came in` : undefined}><MoneyDisplay amount={totalMonthSpend} whole /></Figure>
          <Figure label={kept < 0 ? 'Overspent' : 'Kept'} note={totalMonthIncome > 0 && kept >= 0 ? `${100 - spentShare}% saved` : undefined}><span className={kept < 0 ? 'negative' : ''}>{formatWhole(Math.abs(kept))}</span></Figure>
          <Figure label="Average per day" note={isCurrentMonth ? `over ${elapsedDays} ${elapsedDays === 1 ? 'day' : 'days'} so far` : undefined}><MoneyDisplay amount={avgDailySpend} whole /></Figure>
        </Figures>

        {compareEnabled && comparison?.diff && (
          <Panel title={`${formatMonthYear(comparison.monthA || selectedMonth)} against ${formatMonthYear(comparison.monthB || compareMonth)}`} flush>
            <div className="table-wrap" style={{ borderTop: '1px solid var(--border-subtle)' }}>
              <table className="table">
                <thead>
                  <tr>
                    <th scope="col"><span className="sr-only">Item</span></th>
                    <th scope="col" className="right">{formatMonthYear(comparison.monthA || selectedMonth)}</th>
                    <th scope="col" className="right">{formatMonthYear(comparison.monthB || compareMonth)}</th>
                    <th scope="col" className="right">Change</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="strong">
                    <td>Money in</td>
                    <td className="right"><MoneyDisplay whole amount={(comparison.metricsA?.totalIncome ?? comparison.metricsA?.monthlyIncome) || 0} /></td>
                    <td className="right"><MoneyDisplay whole amount={(comparison.metricsB?.totalIncome ?? comparison.metricsB?.monthlyIncome) || 0} /></td>
                    <td className="right"><MoneyDisplay whole showSign amount={comparison.diff.income || 0} /> {(comparison.metricsB?.totalIncome ?? comparison.metricsB?.monthlyIncome) > 0 && <span className="muted small">{signed(comparison.diff.incomePercent || 0)}</span>}</td>
                  </tr>
                  <tr className="strong">
                    <td>Money out</td>
                    <td className="right"><MoneyDisplay whole amount={(comparison.metricsA?.totalExpense ?? comparison.metricsA?.monthlyExpenses) || 0} /></td>
                    <td className="right"><MoneyDisplay whole amount={(comparison.metricsB?.totalExpense ?? comparison.metricsB?.monthlyExpenses) || 0} /></td>
                    <td className="right"><MoneyDisplay whole showSign amount={comparison.diff.expense || 0} /> {(comparison.metricsB?.totalExpense ?? comparison.metricsB?.monthlyExpenses) > 0 && <span className="muted small">{signed(comparison.diff.expensePercent || 0)}</span>}</td>
                  </tr>
                  <tr className="strong">
                    <td>Savings rate</td>
                    <td className="right num">{comparison.metricsA?.savingsRate ?? 0}%</td>
                    <td className="right num">{comparison.metricsB?.savingsRate ?? 0}%</td>
                    <td className="right"><MoneyDisplay whole showSign tone="gain" amount={comparison.diff.netSavings || 0} /> <span className="muted small">kept</span></td>
                  </tr>
                </tbody>
                {Array.isArray(comparison.categoryComparison) && comparison.categoryComparison.length > 0 && (
                  <tbody>
                    <tr className="group-row"><th colSpan={4} scope="rowgroup">Biggest changes by category</th></tr>
                    {comparison.categoryComparison.slice(0, 6).map((c: any, index: number) => (
                      <tr key={c.id || index}>
                        <td><span className="cluster"><Dot color={c.color} />{c.name || 'Category'}</span></td>
                        <td className="right"><MoneyDisplay whole amount={c.amountA || 0} /></td>
                        <td className="right"><MoneyDisplay whole amount={c.amountB || 0} /></td>
                        <td className="right"><MoneyDisplay whole showSign amount={c.diff || 0} /></td>
                      </tr>
                    ))}
                  </tbody>
                )}
              </table>
            </div>
          </Panel>
        )}

        <Panel
          title={`Spending by ${analyticsLabel.toLowerCase()}`}
          action={
            <div className="cluster">
              <Segmented label="Group by" value={analyticsView} onChange={view => { setAnalyticsView(view); setHoveredAnalyticsId(null); }} options={[{ value: 'category', label: 'Category' }, { value: 'tag', label: 'Tag' }]} />
              <Segmented label="Show as" value={chartLayout} onChange={setChartLayout} options={[{ value: 'split', label: 'Both' }, { value: 'chart', label: 'Chart' }, { value: 'list', label: 'List' }]} />
            </div>
          }
        >
          {activeAnalytics.length === 0 ? (
            <p className="muted">No spending recorded in {formatMonthYear(selectedMonth)}.</p>
          ) : chartLayout === 'list' ? breakdown : chartLayout === 'chart' ? (
            <div className="stack" style={{ alignItems: 'center' }}>
              {donut}
              <div className="legend" style={{ justifyContent: 'center' }}>
                {activeAnalytics.map((item: any, index: number) => (
                  <span key={item.id || index} onMouseEnter={() => setHoveredAnalyticsId(item.id)} onMouseLeave={() => setHoveredAnalyticsId(null)}>
                    <Dot color={item.color} />{item.name || 'Uncategorized'} <span className="num muted">{item.percentage || 0}%</span>
                  </span>
                ))}
              </div>
            </div>
          ) : (
            <div className="donut-split">{donut}{breakdown}</div>
          )}
          {analyticsView === 'tag' && activeAnalytics.length > 0 && <p className="small muted" style={{ marginTop: '0.875rem' }}>A transaction with several tags counts under each of them.</p>}
        </Panel>

        <Panel title="Spending by day" note={formatMonthYear(selectedMonth)}>
          <BarChart
            label={`Spending by day in ${formatMonthYear(selectedMonth)}`}
            series={DAILY}
            points={dailySpending.map((d: any) => ({
              key: String(d.day),
              label: d.day === 1 || d.day % 5 === 0 ? String(d.day) : '',
              title: formatDateWords(d.date),
              values: [d.dailySpent ?? d.amount ?? 0],
              note: { label: 'Month so far', value: d.cumulativeSpent ?? d.cumulative ?? 0 },
            }))}
          />
        </Panel>

        <div className="two-col">
          <Panel title="Top payees" note="All time" flush>
            {spendingByMerchant.length === 0 ? <p className="muted empty-sm">No payees yet.</p> : (
              <div className="rows">
                {spendingByMerchant.map((m: any, index: number) => (
                  <div key={m.merchant_name || `merchant_${index}`} className="row">
                    <div className="row-main">
                      <div className="spread">
                        <span className="row-title truncate">{m.merchant_name || 'Unknown payee'}</span>
                        <MoneyDisplay amount={m.total || 0} whole className="strong" />
                      </div>
                      <div className="spread" style={{ marginTop: '0.25rem' }}>
                        <Meter percent={topMerchant > 0 ? ((m.total || 0) * 100) / topMerchant : 0} label={`${m.merchant_name || 'Unknown payee'}, compared with the largest`} />
                        {m.count != null && <span className="row-meta num">{m.count}×</span>}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Panel>

          <div className="stack">
            {budgetHealth && (
              <Panel title="Budgets" note={`${budgetHealth.totalCategories ?? 0} ${budgetHealth.totalCategories === 1 ? 'category' : 'categories'}`}>
                <div className="spread" style={{ marginBottom: '0.5rem' }}>
                  <span className="num"><span className="strong">{formatWhole(budgetHealth.totalSpent || 0)}</span> <span className="muted">of {formatWhole(budgetHealth.totalBudgeted || 0)}</span></span>
                  <span className="num muted">{budgetHealth.overallPercent ?? 0}% used</span>
                </div>
                <Meter percent={budgetHealth.overallPercent ?? 0} tone={(budgetHealth.overallPercent ?? 0) > 100 ? 'danger' : 'default'} label="All budgets used" />
                <div className="cluster" style={{ marginTop: '0.75rem' }}>
                  {(budgetHealth.overBudgetCount || 0) > 0 && <span className="badge badge-expense">{budgetHealth.overBudgetCount} over</span>}
                  {(budgetHealth.nearLimitCount || 0) > 0 && <span className="badge badge-warning">{budgetHealth.nearLimitCount} at 80% or more</span>}
                  {(budgetHealth.healthyCount || 0) > 0 && <span className="badge badge-income">{budgetHealth.healthyCount} within limit</span>}
                </div>
                {watched.length > 0 && (
                  <div className="stack stack-sm" style={{ marginTop: '0.875rem' }}>
                    {watched.map((item: any, index: number) => (
                      <div key={item.id || index} className="spread">
                        <span className="truncate">{item.category_name || 'Budget'}</span>
                        <span className="num"><span className="muted">{formatWhole(item.spent || 0)} of {formatWhole(item.amount || 0)}</span> <span className={`strong ${item.over ? 'negative' : 'warn'}`}>{item.percentUsed ?? 0}%</span></span>
                      </div>
                    ))}
                  </div>
                )}
              </Panel>
            )}

            {periods.length > 0 && (
              <Panel title="Cash forecast" note="An estimate from your recurring income, bills and subscriptions" flush>
                <div className="rows">
                  {periods.map((p: any, index: number) => (
                    <div key={p.days || index} className="row">
                      <div className="row-main">
                        <div className="row-title">In {p.days} days</div>
                        <div className="row-meta num">{formatWhole(p.expectedIncome || 0)} in, {formatWhole(p.expectedExpenses || 0)} out</div>
                      </div>
                      <MoneyDisplay amount={p.projectedBalance || 0} whole tone={(p.projectedBalance || 0) < 0 ? 'gain' : 'none'} className="strong" />
                    </div>
                  ))}
                </div>
              </Panel>
            )}
          </div>
        </div>

        {trend.length > 0 && (
          <Panel title="Money in and out" note={`Last ${trend.length} months`} action={<Legend series={CASH_FLOW} />}>
            <BarChart
              label="Money in and out by month"
              series={CASH_FLOW}
              points={trend.map((item: any) => ({
                key: item.month,
                label: String(item.monthLabel ?? '').split(' ')[0],
                title: formatMonthYear(item.month),
                values: [item.income || 0, item.expense || 0],
                note: { label: 'Kept', value: (item.income || 0) - (item.expense || 0) },
              }))}
            />
          </Panel>
        )}
      </div>
    </>
  );
}
