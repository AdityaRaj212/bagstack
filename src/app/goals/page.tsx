'use client';

import React, { useState, useEffect } from 'react';
import { CheckCircle2, Pencil, Plus, Trash2 } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { MoneyDisplay } from '@/components/MoneyDisplay';
import { Rolling } from '@/components/motion';
import { ModernDatePicker } from '@/components/ModernDatePicker';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { EmptyState, Field, Figure, Figures, LoadFailed, Modal, MoneyInput, PageHeader, PageSkeleton, Panel, RowMenu } from '@/components/ui';
import { daysUntil, formatDateWords, toDateKey } from '@/lib/date';
import { formatMoney, formatWhole } from '@/lib/money';
import { formatIndianNumberString, parseIndianNumber } from '@/lib/amount-evaluator';

const inSixMonths = () => {
  const now = new Date();
  // The last day of the month six months from now
  return toDateKey(new Date(now.getFullYear(), now.getMonth() + 7, 0));
};

export default function GoalsPage() {
  const { showToast, refreshKey, triggerRefresh, startAsyncOp, stopAsyncOp } = useApp();
  const [goals, setGoals] = useState<any[]>([]);
  const [accounts, setAccounts] = useState<any[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');

  // Deletion confirm state
  const [goalToDelete, setGoalToDelete] = useState<{ id: string; name: string } | null>(null);
  const [deletingGoal, setDeletingGoal] = useState(false);

  // New Goal Modal
  const [isOpen, setIsOpen] = useState(false);
  const [name, setName] = useState('');
  const [targetAmountStr, setTargetAmountStr] = useState('');
  const [currentAmountStr, setCurrentAmountStr] = useState('0');
  const [targetDate, setTargetDate] = useState(inSixMonths);
  const [notes, setNotes] = useState('');

  // Contribution Modal
  const [contributeGoal, setContributeGoal] = useState<any>(null);
  const [contribStr, setContribStr] = useState('');
  const [sourceAccountId, setSourceAccountId] = useState('');

  // Edit Goal Modal
  const [editGoal, setEditGoal] = useState<any>(null);
  const [editName, setEditName] = useState('');
  const [editTargetAmountStr, setEditTargetAmountStr] = useState('');
  const [editCurrentAmountStr, setEditCurrentAmountStr] = useState('');
  const [editTargetDate, setEditTargetDate] = useState('');
  const [editNotes, setEditNotes] = useState('');

  const loadData = () => {
    Promise.all([
      fetch('/api/goals').then(async r => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error);
        return d;
      }),
      fetch('/api/accounts').then(r => r.json()),
    ]).then(([goalsData, accsData]) => {
      setGoals(goalsData.goals || []);
      const accList = accsData.accounts || [];
      setAccounts(accList);
      const defaultAcc = accList.find((a: any) => a.is_default) || accList[0];
      if (defaultAcc) setSourceAccountId(defaultAcc.id);
      setStatus('ready');
    }).catch(err => {
      console.error(err);
      setStatus(current => (current === 'ready' ? current : 'failed'));
    });
  };

  useEffect(() => {
    loadData();
  }, [refreshKey]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetMinor = Math.round(parseIndianNumber(targetAmountStr) * 100);
    const currMinor = Math.round((parseIndianNumber(currentAmountStr) || 0) * 100);

    startAsyncOp();
    try {
      const res = await fetch('/api/goals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          targetAmount: targetMinor,
          currentAmount: currMinor,
          targetDate,
          notes,
        }),
      });
      if (!res.ok) throw new Error('Failed to create goal');
      const data = await res.json();

      const createdGoal = {
        id: data.id || `gol_${Date.now()}`,
        name: name.trim(),
        target_amount: targetMinor,
        current_amount: currMinor,
        target_date: targetDate,
        notes,
        status: currMinor >= targetMinor ? 'completed' : 'in_progress',
        percent: targetMinor > 0 ? Math.min(100, Math.round((currMinor / targetMinor) * 100)) : 0,
        remainingAmount: Math.max(0, targetMinor - currMinor),
        monthsRemaining: 12,
        calculatedMonthlyTarget: Math.round(Math.max(0, targetMinor - currMinor) / 12),
      };

      setGoals(prev => [createdGoal, ...prev]);
      showToast('Goal added');
      setIsOpen(false);
      setName('');
      setTargetAmountStr('');
      setCurrentAmountStr('0');
      triggerRefresh();
      loadData();
    } catch (err: any) {
      showToast(err.message, 'error');
    } finally {
      stopAsyncOp();
    }
  };

  const handleContribute = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!contributeGoal) return;
    const addMinor = Math.round(parseIndianNumber(contribStr) * 100);
    if (addMinor <= 0) {
      showToast('Enter a valid contribution amount', 'error');
      return;
    }

    startAsyncOp();
    try {
      const res = await fetch('/api/goals', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: contributeGoal.id,
          addAmount: addMinor,
          sourceAccountId: sourceAccountId || undefined,
        }),
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || 'Failed to record contribution');
      }

      showToast(
        sourceAccountId
          ? 'Added to the goal and recorded as a transaction'
          : 'Added to the goal'
      );
      setGoals(prev => prev.map(g => {
        if (g.id === contributeGoal.id) {
          const newCurr = g.current_amount + addMinor;
          return {
            ...g,
            current_amount: newCurr,
            percent: g.target_amount > 0 ? Math.min(100, Math.round((newCurr / g.target_amount) * 100)) : 0,
            remainingAmount: Math.max(0, g.target_amount - newCurr),
            status: newCurr >= g.target_amount ? 'completed' : g.status,
          };
        }
        return g;
      }));
      setContributeGoal(null);
      setContribStr('');
      triggerRefresh();
      loadData();
    } catch (err: any) {
      showToast(err.message, 'error');
    } finally {
      stopAsyncOp();
    }
  };

  const openEditModal = (g: any) => {
    setEditGoal(g);
    setEditName(g.name);
    setEditTargetAmountStr(formatIndianNumberString((g.target_amount / 100).toString()));
    setEditCurrentAmountStr(formatIndianNumberString((g.current_amount / 100).toString()));
    setEditTargetDate(g.target_date || '');
    setEditNotes(g.notes || '');
  };

  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editGoal) return;
    const targetMinor = Math.round(parseIndianNumber(editTargetAmountStr) * 100);
    const currMinor = Math.round(parseIndianNumber(editCurrentAmountStr) * 100);

    startAsyncOp();
    try {
      const res = await fetch('/api/goals', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: editGoal.id,
          name: editName.trim(),
          targetAmount: targetMinor,
          currentAmount: currMinor,
          targetDate: editTargetDate,
          notes: editNotes,
        }),
      });
      if (!res.ok) throw new Error('Failed to update goal');

      showToast('Goal updated');
      setGoals(prev => prev.map(g => {
        if (g.id === editGoal.id) {
          return {
            ...g,
            name: editName.trim(),
            target_amount: targetMinor,
            current_amount: currMinor,
            target_date: editTargetDate,
            notes: editNotes,
            percent: targetMinor > 0 ? Math.min(100, Math.round((currMinor / targetMinor) * 100)) : 0,
            remainingAmount: Math.max(0, targetMinor - currMinor),
          };
        }
        return g;
      }));
      setEditGoal(null);
      triggerRefresh();
      loadData();
    } catch (err: any) {
      showToast(err.message, 'error');
    } finally {
      stopAsyncOp();
    }
  };

  const confirmDeleteGoal = async () => {
    if (!goalToDelete) return;
    setDeletingGoal(true);
    startAsyncOp();
    try {
      const res = await fetch(`/api/goals?id=${goalToDelete.id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error();
      setGoals(prev => prev.filter(g => g.id !== goalToDelete.id));
      showToast(`${goalToDelete.name} deleted`);
      triggerRefresh();
      loadData();
    } catch {
      showToast('Failed to delete goal', 'error');
    } finally {
      setDeletingGoal(false);
      setGoalToDelete(null);
      stopAsyncOp();
    }
  };

  if (status === 'loading') return <PageSkeleton label="Loading goals" />;
  if (status === 'failed') return <LoadFailed what="Your goals" />;

  const reached = (goal: any) => goal.percent >= 100;
  // Still saving first, then the nearest date
  const sorted = [...goals].sort((a, b) => Number(reached(a)) - Number(reached(b)) || String(a.target_date).localeCompare(String(b.target_date)));
  const open = goals.filter(goal => !reached(goal));

  const add = <button type="button" className="btn-primary" onClick={() => setIsOpen(true)}><Plus size={16} aria-hidden /> Add goal</button>;

  return (
    <>
      <PageHeader title="Goals" description="What you are saving for, and what each month needs to put aside.">{goals.length > 0 && add}</PageHeader>

      {goals.length === 0 ? (
        <Panel flush>
          <EmptyState title="No goals yet" action={add}>
            Name something you are saving for, with an amount and a date. The monthly figure is worked out from those.
          </EmptyState>
        </Panel>
      ) : (
        <div className="stack stack-lg">
          <Figures>
            <Figure label="Saved so far"><MoneyDisplay amount={goals.reduce((sum, goal) => sum + goal.current_amount, 0)} whole /></Figure>
            <Figure label="Still to save"><MoneyDisplay amount={open.reduce((sum, goal) => sum + Math.max(0, goal.target_amount - goal.current_amount), 0)} whole /></Figure>
            <Figure label="Needed each month"><MoneyDisplay amount={open.reduce((sum, goal) => sum + (goal.calculatedMonthlyTarget || 0), 0)} whole /></Figure>
          </Figures>

            <div className="goal-tiles">
              {sorted.map(goal => {
                const late = !reached(goal) && (daysUntil(goal.target_date) ?? 0) < 0;
                return (
                  <article key={goal.id} className={`goal-tile ${reached(goal) ? 'is-reached' : ''}`} style={{ '--fill': `${Math.min(100, goal.percent)}%` } as React.CSSProperties}>
                    <div className="goal-level" role="progressbar" aria-label={`${goal.name} saved`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, goal.percent)} />
                    <div>
                      <h2>{goal.name}</h2>
                      <p className="secondary">
                        {goal.target_date && <span className={late ? 'warn strong' : ''}>{late ? 'Was due' : 'By'} {formatDateWords(goal.target_date)}</span>}
                      </p>
                      {goal.notes && <p className="secondary small">{goal.notes}</p>}
                    </div>
                    <div className="goal-percent num"><Rolling text={`${goal.percent}%`} /></div>
                    <div>
                      <div className="num"><span className="strong">{formatWhole(goal.current_amount)}</span> <span className="secondary">of {formatWhole(goal.target_amount)}</span></div>
                      <div className="secondary num">{reached(goal) ? <span className="cluster"><CheckCircle2 size={16} aria-hidden /> Reached</span> : <>{formatWhole(goal.calculatedMonthlyTarget || 0)} a month needed</>}</div>
                    </div>
                    <div className="cluster goal-actions">
                    <button
                      type="button"
                      className="btn-secondary btn-sm"
                      onClick={() => {
                        setContributeGoal(goal);
                        setContribStr('');
                        const def = accounts.find(a => a.is_default) || accounts[0];
                        if (def) setSourceAccountId(def.id);
                      }}
                    >
                      Add money
                    </button>
                    <RowMenu
                      label={`More for ${goal.name}`}
                      items={[
                        { label: 'Edit', icon: Pencil, onSelect: () => openEditModal(goal) },
                        { label: 'Delete', icon: Trash2, danger: true, onSelect: () => setGoalToDelete({ id: goal.id, name: goal.name }) },
                      ]}
                    />
                    </div>
                  </article>
                );
              })}
            </div>
        </div>
      )}

      {isOpen && (
        <Modal
          title="Add goal"
          onClose={() => setIsOpen(false)}
          onSubmit={handleCreate}
          footer={
            <>
              <button type="button" className="btn-secondary" onClick={() => setIsOpen(false)}>Cancel</button>
              <button type="submit" className="btn-primary">Add goal</button>
            </>
          }
        >
          <div className="form">
            <Field label="Name"><input type="text" required autoFocus placeholder="Emergency fund" className="form-input" value={name} onChange={e => setName(e.target.value)} /></Field>
            <div className="form-row">
              <Field label="Target"><MoneyInput required placeholder="1,50,000" value={targetAmountStr} onValue={setTargetAmountStr} /></Field>
              <Field label="Saved already"><MoneyInput value={currentAmountStr} onValue={setCurrentAmountStr} /></Field>
            </div>
            <Field label="By"><ModernDatePicker value={targetDate} onChange={setTargetDate} required /></Field>
            <Field label="Note (optional)"><input type="text" className="form-input" value={notes} onChange={e => setNotes(e.target.value)} /></Field>
          </div>
        </Modal>
      )}

      {editGoal && (
        <Modal
          title="Edit goal"
          onClose={() => setEditGoal(null)}
          onSubmit={handleEditSubmit}
          footer={
            <>
              <button type="button" className="btn-secondary" onClick={() => setEditGoal(null)}>Cancel</button>
              <button type="submit" className="btn-primary">Save changes</button>
            </>
          }
        >
          <div className="form">
            <Field label="Name"><input type="text" required className="form-input" value={editName} onChange={e => setEditName(e.target.value)} /></Field>
            <div className="form-row">
              <Field label="Target"><MoneyInput required value={editTargetAmountStr} onValue={setEditTargetAmountStr} /></Field>
              <Field label="Saved so far"><MoneyInput required value={editCurrentAmountStr} onValue={setEditCurrentAmountStr} /></Field>
            </div>
            <Field label="By"><ModernDatePicker value={editTargetDate} onChange={setEditTargetDate} required /></Field>
            <Field label="Note (optional)"><input type="text" className="form-input" value={editNotes} onChange={e => setEditNotes(e.target.value)} /></Field>
          </div>
        </Modal>
      )}

      {contributeGoal && (
        <Modal
          title="Add money"
          description={contributeGoal.name}
          size="sm"
          onClose={() => setContributeGoal(null)}
          onSubmit={handleContribute}
          footer={
            <>
              <button type="button" className="btn-secondary" onClick={() => setContributeGoal(null)}>Cancel</button>
              <button type="submit" className="btn-primary">Add money</button>
            </>
          }
        >
          <div className="form">
            <Field label="Amount"><MoneyInput large required autoFocus value={contribStr} onValue={setContribStr} /></Field>
            <Field
              label="From"
              hint={sourceAccountId
                ? 'A transaction is recorded and the amount comes out of this account.'
                : 'Only the goal changes. No transaction is recorded.'}
            >
              <select className="form-select" value={sourceAccountId} onChange={e => setSourceAccountId(e.target.value)}>
                <option value="">Outside Bagstack, no transaction</option>
                {accounts.map(acc => <option key={acc.id} value={acc.id}>{acc.name}, {formatMoney(acc.current_balance, acc.currency)}</option>)}
              </select>
            </Field>
          </div>
        </Modal>
      )}

      <ConfirmDialog
        isOpen={Boolean(goalToDelete)}
        title={`Delete ${goalToDelete?.name}?`}
        message="Its progress is removed. Account balances and transactions stay as they are."
        confirmText="Delete goal"
        isLoading={deletingGoal}
        onConfirm={confirmDeleteGoal}
        onCancel={() => setGoalToDelete(null)}
      />
    </>
  );
}
