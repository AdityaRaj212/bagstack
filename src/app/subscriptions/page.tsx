'use client';

import React, { useState, useEffect } from 'react';
import { CalendarClock, CircleCheck, Plus, Trash2 } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { MoneyDisplay } from '@/components/MoneyDisplay';
import { ModernDatePicker } from '@/components/ModernDatePicker';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { DateTile, EmptyState, Field, Figure, Figures, LoadFailed, Modal, MoneyInput, PageHeader, PageSkeleton, Panel, RowMenu } from '@/components/ui';
import { daysUntil, formatDateWords, formatDue, toDateKey } from '@/lib/date';
import { formatWhole } from '@/lib/money';
import { parseIndianNumber } from '@/lib/amount-evaluator';

const FREQUENCY = { monthly: 'Monthly', yearly: 'Yearly', quarterly: 'Quarterly', weekly: 'Weekly' };

export default function SubscriptionsPage() {
  const { showToast, refreshKey, triggerRefresh, startAsyncOp, stopAsyncOp } = useApp();
  const [data, setData] = useState<any>(null);
  const [accounts, setAccounts] = useState<any[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');

  // New Subscription Modal state
  const [isOpen, setIsOpen] = useState(false);
  const [name, setName] = useState('');
  const [amountStr, setAmountStr] = useState('');
  const [frequency, setFrequency] = useState('monthly');
  const [nextBillingDate, setNextBillingDate] = useState(toDateKey(new Date()));
  const [accountId, setAccountId] = useState('');
  const [alreadyPaid, setAlreadyPaid] = useState(false);
  const [lastPaidDate, setLastPaidDate] = useState(toDateKey(new Date()));
  const [autoDeduct, setAutoDeduct] = useState(true);

  // Deletion confirm state
  const [subToDelete, setSubToDelete] = useState<{ id: string; name: string } | null>(null);
  const [deletingSub, setDeletingSub] = useState(false);

  // "Mark as Paid" action state
  const [subToPay, setSubToPay] = useState<any | null>(null);
  const [payDate, setPayDate] = useState(toDateKey(new Date()));
  const [payAccountId, setPayAccountId] = useState('');
  const [processingPay, setProcessingPay] = useState(false);

  // "Pay Late" / Snooze action state
  const [subToSnooze, setSubToSnooze] = useState<any | null>(null);
  const [snoozeDate, setSnoozeDate] = useState('');
  const [processingSnooze, setProcessingSnooze] = useState(false);

  useEffect(() => {
    fetch('/api/subscriptions')
      .then(async r => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error);
        setData(d);
        setStatus('ready');
      })
      .catch(err => {
        console.error(err);
        setStatus(current => (current === 'ready' ? current : 'failed'));
      });

    fetch('/api/accounts')
      .then(r => r.json())
      .then(d => {
        const accs = d.accounts || [];
        setAccounts(accs);
        if (accs.length > 0 && !accountId) {
          setAccountId(accs[0].id);
        }
      });
  }, [refreshKey]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !amountStr || !nextBillingDate || !accountId) {
      showToast('Please fill in all required fields', 'error');
      return;
    }

    const minor = Math.round(parseIndianNumber(amountStr) * 100);
    if (isNaN(minor) || minor <= 0) {
      showToast('Please enter a valid amount', 'error');
      return;
    }

    startAsyncOp();
    try {
      const res = await fetch('/api/subscriptions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          amount: minor,
          billingFrequency: frequency,
          nextBillingDate,
          accountId,
          autoDeduct,
          alreadyPaid,
          lastPaidDate: alreadyPaid ? lastPaidDate : undefined,
        }),
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || 'Failed to create subscription');
      }

      showToast(
        alreadyPaid
          ? 'Subscription added and its payment recorded'
          : 'Subscription added'
      );
      setIsOpen(false);
      setName('');
      setAmountStr('');
      setAlreadyPaid(false);
      triggerRefresh();
    } catch (err: any) {
      showToast(err.message, 'error');
    } finally {
      stopAsyncOp();
    }
  };

  const confirmDelete = async () => {
    if (!subToDelete) return;
    setDeletingSub(true);
    startAsyncOp();
    try {
      const res = await fetch(`/api/subscriptions?id=${subToDelete.id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error();
      showToast(`${subToDelete.name} removed`);
      triggerRefresh();
    } catch {
      showToast('Failed to delete subscription', 'error');
    } finally {
      setDeletingSub(false);
      setSubToDelete(null);
      stopAsyncOp();
    }
  };

  const handleMarkAsPaid = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subToPay) return;
    setProcessingPay(true);
    startAsyncOp();
    try {
      const res = await fetch('/api/subscriptions', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'record_payment',
          subscriptionId: subToPay.id,
          paidDate: payDate,
          accountId: payAccountId || subToPay.account_id,
        }),
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || 'Failed to record payment');
      }

      showToast(`Payment recorded for ${subToPay.name}`, 'success');
      setSubToPay(null);
      triggerRefresh();
    } catch (err: any) {
      showToast(err.message, 'error');
    } finally {
      setProcessingPay(false);
      stopAsyncOp();
    }
  };

  const handleSnooze = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subToSnooze || !snoozeDate) return;
    setProcessingSnooze(true);
    startAsyncOp();
    try {
      const res = await fetch('/api/subscriptions', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'snooze',
          subscriptionId: subToSnooze.id,
          newNextBillingDate: snoozeDate,
        }),
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || 'Failed to reschedule subscription');
      }

      showToast(`${subToSnooze.name} moved to ${formatDateWords(snoozeDate)}`, 'success');
      setSubToSnooze(null);
      triggerRefresh();
    } catch (err: any) {
      showToast(err.message, 'error');
    } finally {
      setProcessingSnooze(false);
      stopAsyncOp();
    }
  };

  const openPay = (sub: any) => {
    setSubToPay(sub);
    setPayDate(sub.next_billing_date || toDateKey(new Date()));
    setPayAccountId(sub.account_id);
  };

  if (status === 'loading') return <PageSkeleton label="Loading subscriptions" />;
  if (status === 'failed') return <LoadFailed what="Your subscriptions" />;

  const subs: any[] = data.subscriptions || [];
  const active = subs.filter(sub => sub.status === 'active');
  const dueIn = (sub: any) => daysUntil(sub.next_billing_date) ?? Infinity;
  const groups = [
    { title: 'Due now', items: subs.filter(sub => dueIn(sub) <= 0) },
    { title: 'Next 30 days', items: subs.filter(sub => dueIn(sub) > 0 && dueIn(sub) <= 30) },
    { title: 'Later', items: subs.filter(sub => dueIn(sub) > 30) },
  ].filter(group => group.items.length > 0);

  const accountOptions = accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>);
  const add = <button type="button" className="btn-primary" onClick={() => setIsOpen(true)}><Plus size={16} aria-hidden /> Add subscription</button>;

  return (
    <>
      <PageHeader title="Subscriptions" description="What renews, when, and which account it is charged to.">{subs.length > 0 && add}</PageHeader>

      {subs.length === 0 ? (
        <Panel flush>
          <EmptyState title="No subscriptions yet" action={add}>
            Add the services you pay for regularly. Their dates show up on your overview, and payments are recorded for you when they fall due.
          </EmptyState>
        </Panel>
      ) : (
        <div className="stack">
          <Figures>
            <Figure label="Per month"><MoneyDisplay amount={data.monthlyTotal || 0} whole /></Figure>
            <Figure label="Per year"><MoneyDisplay amount={data.annualTotal || 0} whole /></Figure>
            <Figure label="Active">{active.length}</Figure>
          </Figures>

          <NextDays subs={active} />

          {groups.map(group => (
            <Panel key={group.title} title={group.title} flush>
              <div className="rows">
                {group.items.map(sub => (
                  <div key={sub.id} className="row">
                    <DateTile date={sub.next_billing_date} due={dueIn(sub) <= 0} />
                    <div className="row-main">
                      <div className="row-title truncate">{sub.name}</div>
                      <div className="row-meta truncate">
                        <span className={dueIn(sub) <= 0 ? 'warn strong' : ''}>{formatDue(sub.next_billing_date)}</span>
                        {', '}{sub.account_name}{sub.auto_deduct ? ', recorded automatically' : ''}
                      </div>
                      {sub.last_paid_date && <div className="row-meta">Last paid {formatDateWords(sub.last_paid_date)}</div>}
                    </div>
                    <div className="row-end">
                      <MoneyDisplay amount={sub.amount} className="strong" />
                      <div className="row-meta">{FREQUENCY[sub.billing_frequency as keyof typeof FREQUENCY] ?? sub.billing_frequency}</div>
                    </div>
                    <button
                      type="button"
                      className="btn-secondary btn-sm only-wide"
                      onClick={() => openPay(sub)}
                    >
                      Mark paid
                    </button>
                    <RowMenu
                      label={`More for ${sub.name}`}
                      items={[
                        { label: 'Mark paid', icon: CircleCheck, onSelect: () => openPay(sub) },
                        { label: 'Move the date', icon: CalendarClock, onSelect: () => { setSubToSnooze(sub); setSnoozeDate(sub.next_billing_date); } },
                        { label: 'Delete', icon: Trash2, danger: true, onSelect: () => setSubToDelete({ id: sub.id, name: sub.name }) },
                      ]}
                    />
                  </div>
                ))}
              </div>
            </Panel>
          ))}
        </div>
      )}

      {isOpen && (
        <Modal
          title="Add subscription"
          onClose={() => setIsOpen(false)}
          onSubmit={handleCreate}
          footer={
            <>
              <button type="button" className="btn-secondary" onClick={() => setIsOpen(false)}>Cancel</button>
              <button type="submit" className="btn-primary">Add subscription</button>
            </>
          }
        >
          <div className="form">
            <Field label="Name">
              <input type="text" required autoFocus className="form-input" placeholder="Netflix" value={name} onChange={e => setName(e.target.value)} />
            </Field>
            <div className="form-row">
              <Field label="Amount"><MoneyInput required value={amountStr} onValue={setAmountStr} placeholder="649" /></Field>
              <Field label="Repeats">
                <select className="form-select" value={frequency} onChange={e => setFrequency(e.target.value)}>
                  {Object.entries(FREQUENCY).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </Field>
            </div>
            <Field label="Next payment"><ModernDatePicker value={nextBillingDate} onChange={setNextBillingDate} required /></Field>
            <Field label="Charged to">
              <select className="form-select" value={accountId} onChange={e => setAccountId(e.target.value)}>{accountOptions}</select>
            </Field>
            <label className="check">
              <input type="checkbox" checked={alreadyPaid} onChange={e => setAlreadyPaid(e.target.checked)} />
              <span>I’ve already paid for this period</span>
            </label>
            {alreadyPaid && (
              <Field label="Paid on" hint="An expense is recorded on this date and the next payment moves to the following period.">
                <ModernDatePicker value={lastPaidDate} onChange={setLastPaidDate} required />
              </Field>
            )}
          </div>
        </Modal>
      )}

      {subToPay && (
        <Modal
          title="Mark as paid"
          description={<>{subToPay.name}, <MoneyDisplay amount={subToPay.amount} /></>}
          size="sm"
          busy={processingPay}
          onClose={() => setSubToPay(null)}
          onSubmit={handleMarkAsPaid}
          footer={
            <>
              <button type="button" className="btn-secondary" onClick={() => setSubToPay(null)} disabled={processingPay}>Cancel</button>
              <button type="submit" className="btn-primary" disabled={processingPay}>{processingPay ? 'Recording…' : 'Record payment'}</button>
            </>
          }
        >
          <div className="form">
            <Field label="Paid on"><ModernDatePicker value={payDate} onChange={setPayDate} required /></Field>
            <Field label="Paid from" hint="This adds an expense to the account and moves the next payment on by one period.">
              <select className="form-select" value={payAccountId} onChange={e => setPayAccountId(e.target.value)}>{accountOptions}</select>
            </Field>
          </div>
        </Modal>
      )}

      {subToSnooze && (
        <Modal
          title="Move the date"
          description={subToSnooze.name}
          size="sm"
          busy={processingSnooze}
          onClose={() => setSubToSnooze(null)}
          onSubmit={handleSnooze}
          footer={
            <>
              <button type="button" className="btn-secondary" onClick={() => setSubToSnooze(null)} disabled={processingSnooze}>Cancel</button>
              <button type="submit" className="btn-primary" disabled={processingSnooze || !snoozeDate}>{processingSnooze ? 'Saving…' : 'Move date'}</button>
            </>
          }
        >
          <Field label="Pay on" hint="Only the date changes. No money is recorded until it is paid.">
            <ModernDatePicker value={snoozeDate} onChange={setSnoozeDate} required />
          </Field>
        </Modal>
      )}

      <ConfirmDialog
        isOpen={Boolean(subToDelete)}
        title={`Delete ${subToDelete?.name}?`}
        message="It will no longer be tracked or recorded automatically."
        details="Payments already recorded stay in your transactions."
        confirmText="Delete"
        isLoading={deletingSub}
        onConfirm={confirmDelete}
        onCancel={() => setSubToDelete(null)}
      />
    </>
  );
}

const DAYS_AHEAD = 35;

/** The next five weeks as a strip of days, with each payment standing on the day it falls due. */
function NextDays({ subs }: { subs: any[] }) {
  const [open, setOpen] = useState<number | null>(null);
  const today = new Date();
  const days = Array.from({ length: DAYS_AHEAD }, (_, index) => {
    const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() + index);
    const key = toDateKey(date);
    return { key, day: date.getDate(), weekend: date.getDay() % 6 === 0, due: subs.filter(sub => sub.next_billing_date === key) };
  });
  const paying = days.filter(day => day.due.length > 0);
  const most = Math.max(1, ...paying.map(day => day.due.reduce((sum, sub) => sum + sub.amount, 0)));
  const shown = open === null ? null : days[open];
  if (paying.length === 0) return null;
  // Numbers next to a payment day would run into its own
  const numbered = (day: number, index: number) => index === 0 || (index > 2 && (day === 1 || day % 5 === 0));

  return (
    <Panel
      title="The next five weeks"
      action={
        <span className="secondary" aria-live="polite">
          {shown
            ? <><span className="strong">{shown.due.map(sub => sub.name).join(', ')}</span> on {formatDateWords(shown.key)}</>
            : `${paying.length} ${paying.length === 1 ? 'day' : 'days'} with a payment`}
        </span>
      }
    >
      <div className="day-strip" onMouseLeave={() => setOpen(null)}>
        {days.map((day, index) => {
          const total = day.due.reduce((sum, sub) => sum + sub.amount, 0);
          return (
            <div key={day.key} className={`day ${day.weekend ? 'is-weekend' : ''} ${index === 0 ? 'is-today' : ''}`}>
              {total > 0 && (
                <button
                  type="button"
                  className="day-due"
                  style={{ height: `${28 + (total / most) * 54}%`, '--i': index / 3 } as React.CSSProperties}
                  onMouseEnter={() => setOpen(index)}
                  onFocus={() => setOpen(index)}
                  onBlur={() => setOpen(null)}
                  onClick={() => setOpen(index)}
                  aria-label={`${formatDateWords(day.key)}: ${day.due.map(sub => `${sub.name} ${formatWhole(sub.amount)}`).join(', ')}`}
                >
                  <span className="num" aria-hidden>{formatWhole(total)}</span>
                </button>
              )}
              <span className="day-number num" aria-hidden>{total > 0 || (numbered(day.day, index) && !days[index - 1]?.due.length && !days[index + 1]?.due.length) ? day.day : ''}</span>
            </div>
          );
        })}
      </div>
    </Panel>
  );
}
