'use client';

import React, { useState, useEffect } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { MoneyDisplay } from '@/components/MoneyDisplay';
import { CategoryIcon } from '@/components/CategoryIcon';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { EmptyState, Field, Figure, Figures, LoadFailed, Meter, Modal, MoneyInput, PageHeader, PageSkeleton, Panel } from '@/components/ui';
import { formatMonthYear, toMonthKey } from '@/lib/date';
import { formatWhole } from '@/lib/money';
import { parseIndianNumber } from '@/lib/amount-evaluator';

export default function BudgetsPage() {
  const { showToast, refreshKey, triggerRefresh, startAsyncOp, stopAsyncOp, openCategoryModal } = useApp();
  const [budgets, setBudgets] = useState<any[]>([]);
  const [categories, setCategories] = useState<any[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [toDelete, setToDelete] = useState<any>(null);

  // New Budget Modal
  const [isOpen, setIsOpen] = useState(false);
  const [categoryId, setCategoryId] = useState('');
  const [amountStr, setAmountStr] = useState('');
  const [rollover, setRollover] = useState(false);

  useEffect(() => {
    fetch('/api/budgets')
      .then(async r => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error);
        setBudgets(d.budgets || []);
        setStatus('ready');
      })
      .catch(err => {
        console.error(err);
        setStatus(current => (current === 'ready' ? current : 'failed'));
      });

    fetch('/api/categories')
      .then(r => r.json())
      .then(d => {
        // filter expense categories
        const exp = (d.categories || []).filter((c: any) => c.type === 'expense');
        setCategories(exp);
        if (exp.length > 0) setCategoryId(exp[0].id);
      });
  }, [refreshKey]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const minor = Math.round((parseIndianNumber(amountStr) || 0) * 100);
    if (minor <= 0) {
      showToast('Please enter a valid budget amount', 'error');
      return;
    }

    startAsyncOp();
    try {
      const res = await fetch('/api/budgets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          categoryId,
          amount: minor,
          rollover,
        }),
      });
      if (!res.ok) throw new Error('Failed to create budget');

      showToast('Budget saved');
      setIsOpen(false);
      setAmountStr('');
      triggerRefresh();
    } catch (err: any) {
      showToast(err.message, 'error');
    } finally {
      stopAsyncOp();
    }
  };

  const handleDelete = async (id: string) => {
    try {
      const res = await fetch(`/api/budgets?id=${id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error();
      showToast('Budget removed');
      triggerRefresh();
    } catch {
      showToast('Failed to delete budget', 'error');
    }
  };

  const totalBudgeted = budgets.reduce((sum, b) => sum + b.amount, 0);
  const totalSpent = budgets.reduce((sum, b) => sum + b.spent, 0);
  const totalRemaining = totalBudgeted - totalSpent;

  if (status === 'loading') return <PageSkeleton label="Loading budgets" />;
  if (status === 'failed') return <LoadFailed what="Your budgets" />;

  const now = new Date();
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const daysLeft = daysInMonth - now.getDate() + 1;
  // How much of the month has gone, to compare with how much of the budget has
  const elapsed = Math.round((now.getDate() * 100) / daysInMonth);
  // Over the limit first, then the fullest
  const sorted = [...budgets].sort((a, b) => b.percentUsed - a.percentUsed);

  const add = <button type="button" className="btn-primary" onClick={() => setIsOpen(true)}><Plus size={16} aria-hidden /> Add budget</button>;

  return (
    <>
      <PageHeader title="Budgets" description={`${formatMonthYear(toMonthKey(now))}, ${daysLeft === 1 ? 'last day' : `${daysLeft} days left`}`}>
        <button type="button" className="btn-secondary" onClick={() => openCategoryModal('expense')}>Add category</button>
        {budgets.length > 0 && add}
      </PageHeader>

      {budgets.length === 0 ? (
        <Panel flush>
          <EmptyState title="No budgets yet" action={add}>
            Pick a category you want to keep an eye on and give it a monthly limit. You will see what is left and how much a day that allows.
          </EmptyState>
        </Panel>
      ) : (
        <div className="stack">
          <Figures>
            <Figure label="Budgeted"><MoneyDisplay amount={totalBudgeted} whole /></Figure>
            <Figure label="Spent"><MoneyDisplay amount={totalSpent} whole /></Figure>
            <Figure label={totalRemaining < 0 ? 'Over' : 'Left'}><span className={totalRemaining < 0 ? 'negative' : ''}>{formatWhole(Math.abs(totalRemaining))}</span></Figure>
          </Figures>

          <Panel title="By category" flush action={<span className="legend"><span><span className="today-key" aria-hidden /> Today</span></span>}>
            <div className="rows">
              {sorted.map(budget => {
                const over = budget.isOverspent;
                const ahead = !over && budget.percentUsed > elapsed;
                return (
                  <div key={budget.id} className="row budget-row">
                    <CategoryIcon icon={budget.category_icon} color={budget.category_color} size={44} />
                    <div className="row-main">
                      <div className="spread" style={{ alignItems: 'baseline' }}>
                        <span className="cluster" style={{ minWidth: 0 }}>
                          <span className="row-title">{budget.category_name}</span>
                          {Boolean(budget.rollover) && <span className="badge">Rolls over</span>}
                        </span>
                        <span className={`num strong ${over ? 'negative' : ''}`}>{formatWhole(Math.abs(budget.remaining))} {over ? 'over' : 'left'}</span>
                      </div>
                      <div style={{ margin: '0.5rem 0 0.375rem' }}>
                        <Meter percent={budget.percentUsed} marker={elapsed} tone={over ? 'danger' : ahead ? 'warning' : 'default'} label={`${budget.category_name} budget used`} />
                      </div>
                      <div className="row-meta spread" style={{ flexWrap: 'wrap', gap: '0 1rem' }}>
                        <span className="num">{formatWhole(budget.spent)} of {formatWhole(budget.amount)}, {budget.percentUsed}%</span>
                        <span className="num">
                          {over ? 'Limit passed'
                            : ahead ? <>Ahead of pace. {formatWhole(Math.floor(budget.remaining / daysLeft))} a day keeps to it</>
                            : <>{formatWhole(Math.floor(budget.remaining / daysLeft))} a day to spend</>}
                        </span>
                      </div>
                    </div>
                    <button type="button" className="btn-icon" onClick={() => setToDelete(budget)} aria-label={`Delete the ${budget.category_name} budget`} title="Delete budget">
                      <Trash2 size={15} />
                    </button>
                  </div>
                );
              })}
            </div>
          </Panel>
        </div>
      )}

      {isOpen && (
        <Modal
          title="Add budget"
          size="sm"
          onClose={() => setIsOpen(false)}
          onSubmit={handleCreate}
          footer={
            <>
              <button type="button" className="btn-secondary" onClick={() => setIsOpen(false)}>Cancel</button>
              <button type="submit" className="btn-primary">Save budget</button>
            </>
          }
        >
          <div className="form">
            <Field
              label="Category"
              action={
                <button
                  type="button"
                  className="link small"
                  onClick={() => {
                    openCategoryModal('expense', undefined, '', false, newCat => {
                      fetch('/api/categories')
                        .then(r => r.json())
                        .then(d => {
                          setCategories((d.categories || []).filter((c: any) => c.type === 'expense'));
                          if (newCat?.id) setCategoryId(newCat.id);
                        });
                    });
                  }}
                >
                  Add category
                </button>
              }
            >
              <select className="form-select" value={categoryId} onChange={e => setCategoryId(e.target.value)}>
                {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </Field>
            <Field label="Monthly limit"><MoneyInput required autoFocus placeholder="15,000" value={amountStr} onValue={setAmountStr} /></Field>
            <label className="check">
              <input type="checkbox" checked={rollover} onChange={e => setRollover(e.target.checked)} />
              <span>Carry what is left into the next month</span>
            </label>
          </div>
        </Modal>
      )}

      <ConfirmDialog
        isOpen={Boolean(toDelete)}
        title={`Delete the ${toDelete?.category_name} budget?`}
        message="The limit is removed. The category and its transactions stay."
        confirmText="Delete budget"
        onConfirm={async () => {
          await handleDelete(toDelete.id);
          setToDelete(null);
        }}
        onCancel={() => setToDelete(null)}
      />
    </>
  );
}
