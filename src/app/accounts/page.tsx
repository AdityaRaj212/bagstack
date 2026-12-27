'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { Minus, Pencil, Plus, Scale, Star, Trash2 } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { MoneyDisplay } from '@/components/MoneyDisplay';
import { RollContext } from '@/components/motion';
import { BankAndCreditAccountModal } from '@/components/BankAndCreditAccountModal';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { ModernDatePicker } from '@/components/ModernDatePicker';
import { Dot, EmptyState, Field, Figure, Figures, LoadFailed, Meter, Modal, MoneyInput, Notice, PageHeader, PageSkeleton, Panel, RowMenu } from '@/components/ui';
import { toDateKey } from '@/lib/date';
import { formatWhole } from '@/lib/money';
import { parseIndianNumber } from '@/lib/amount-evaluator';

const TYPE_LABELS: Record<string, string> = {
  savings: 'Savings', checking: 'Current', cash: 'Cash', investment: 'Investments', credit_card: 'Credit card', loan: 'Loan', fixed_deposit: 'Fixed deposit', wallet: 'Wallet',
};

const typeLabel = (type: string) => TYPE_LABELS[type] ?? type.replace(/_/g, ' ');

export default function AccountsPage() {
  const { openTransactionModal, showToast, refreshKey, triggerRefresh, startAsyncOp, stopAsyncOp } = useApp();

  const [accounts, setAccounts] = useState<any[]>([]);
  const [loans, setLoans] = useState<any[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [settingDefaultId, setSettingDefaultId] = useState<string | null>(null);
  const [isNewAccountModalOpen, setIsNewAccountModalOpen] = useState(false);
  const [editingAccount, setEditingAccount] = useState<any | null>(null);

  // Deletion confirm state
  const [accountToDelete, setAccountToDelete] = useState<{ id: string; name: string } | null>(null);
  const [deletingAccount, setDeletingAccount] = useState(false);

  // Reconciliation Modal
  const [reconAccount, setReconAccount] = useState<any>(null);
  const [stmtDate, setStmtDate] = useState(toDateKey(new Date()));
  const [stmtBalanceStr, setStmtBalanceStr] = useState('');
  const [reconResult, setReconResult] = useState<any>(null);

  const fetchAccounts = () => {
    Promise.all([
      fetch('/api/accounts').then(async r => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error);
        return d;
      }),
      fetch('/api/loans').then(r => r.json()).catch(() => ({ loans: [] })),
    ])
      .then(([dAccounts, dLoans]) => {
        setAccounts(dAccounts.accounts || []);
        setLoans(dLoans.loans || []);
        setStatus('ready');
      })
      .catch(err => {
        console.error(err);
        setStatus(current => (current === 'ready' ? current : 'failed'));
      });
  };

  useEffect(() => {
    fetchAccounts();
  }, [refreshKey]);

  const handleSetDefault = async (accId: string, accName: string) => {
    setSettingDefaultId(accId);
    startAsyncOp();
    // Optimistically update default account indicator in local UI
    setAccounts(prev => prev.map(a => ({
      ...a,
      is_default: a.id === accId ? 1 : 0,
    })));

    try {
      const res = await fetch('/api/accounts', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'set_default', accountId: accId }),
      });
      if (!res.ok) throw new Error();
      showToast(`${accName} is now the default account`);
      triggerRefresh();
    } catch {
      showToast('Failed to set default account', 'error');
      triggerRefresh(); // revert optimistic state on failure
    } finally {
      setSettingDefaultId(null);
      stopAsyncOp();
    }
  };

  const confirmDeleteAccount = async () => {
    if (!accountToDelete) return;
    setDeletingAccount(true);
    startAsyncOp();
    try {
      const res = await fetch(`/api/accounts?id=${accountToDelete.id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error();
      showToast(`${accountToDelete.name} deleted`);
      triggerRefresh();
    } catch {
      showToast('Failed to delete account', 'error');
    } finally {
      setDeletingAccount(false);
      setAccountToDelete(null);
      stopAsyncOp();
    }
  };

  const handleReconcileSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reconAccount || !stmtBalanceStr) return;
    const stmtMinor = Math.round(parseIndianNumber(stmtBalanceStr) * 100);
    startAsyncOp();

    try {
      const res = await fetch('/api/reconciliation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accountId: reconAccount.id,
          statementDate: stmtDate,
          statementBalance: stmtMinor,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setReconResult(data);
      triggerRefresh();
    } catch (err: any) {
      showToast(err.message || 'Reconciliation failed', 'error');
    } finally {
      stopAsyncOp();
    }
  };

  const assets = accounts.filter(a => !a.isLiability);
  const liabilities = accounts.filter(a => a.isLiability);
  const totalAccountDebt = liabilities.reduce(
    (sum, a) => sum + (a.totalDebt ?? a.current_balance ?? 0),
    0
  );
  const unattachedLoanDebt = loans
    .filter(l => !liabilities.some(a => a.id === l.account_id))
    .reduce((sum, l) => sum + (l.outstanding_principal || 0), 0);
  const totalDebtOverall = totalAccountDebt + unattachedLoanDebt;

  if (status === 'loading') return <PageSkeleton label="Loading accounts" />;
  if (status === 'failed') return <LoadFailed what="Your accounts" />;

  const totalAssets = assets.reduce((sum, a) => sum + (a.current_balance || 0), 0);
  const loanPrincipal = loans.reduce((sum, l) => sum + (l.outstanding_principal || 0), 0);
  const groups = [
    { title: 'Cash and bank', items: assets.filter(a => a.type !== 'investment') },
    { title: 'Investments', items: assets.filter(a => a.type === 'investment') },
  ].filter(group => group.items.length > 0);

  const addAccount = () => {
    setEditingAccount(null);
    setIsNewAccountModalOpen(true);
  };

  const menu = (account: any) => (
    <RowMenu
      label={`More for ${account.name}`}
      items={[
        { label: 'Add expense', icon: Minus, onSelect: () => openTransactionModal('expense', account.id) },
        ...(account.isLiability ? [] : [
          { label: 'Add income', icon: Plus, onSelect: () => openTransactionModal('income', account.id) },
          {
            label: 'Check against statement', icon: Scale, onSelect: () => {
              setReconAccount(account);
              setStmtBalanceStr('');
              setReconResult(null);
            },
          },
        ]),
        ...(account.is_default ? [] : [{ label: 'Make default', icon: Star, disabled: settingDefaultId === account.id, onSelect: () => handleSetDefault(account.id, account.name) }]),
        { label: 'Edit', icon: Pencil, onSelect: () => { setEditingAccount(account); setIsNewAccountModalOpen(true); } },
        { label: 'Delete', icon: Trash2, danger: true, onSelect: () => setAccountToDelete({ id: account.id, name: account.name }) },
      ]}
    />
  );

  const name = (account: any, details: string[]) => (
    <div className="row-main">
      <div className="cluster" style={{ gap: '0.125rem 0.5rem' }}>
        <span className="row-title">{account.name}</span>
        {Boolean(account.is_default) && <span className="badge">Default</span>}
      </div>
      <div className="row-meta">{details.filter(Boolean).join(', ')}</div>
    </div>
  );

  const add = <button type="button" className="btn-primary" onClick={addAccount}><Plus size={16} aria-hidden /> Add account</button>;

  return (
    <>
      <PageHeader title="Accounts" description="Bank accounts, cash, investments and cards, each with its own balance.">{accounts.length > 0 && add}</PageHeader>

      {accounts.length === 0 && loans.length === 0 ? (
        <Panel flush>
          <EmptyState title="Add your first account" action={add}>
            Start with the bank account you use most. Give it today’s balance and every transaction moves it from there.
          </EmptyState>
        </Panel>
      ) : (
        <div className="stack stack-lg">
          <Figures>
            <Figure label="You own"><MoneyDisplay amount={totalAssets} whole /></Figure>
            <Figure label="You owe"><MoneyDisplay amount={totalDebtOverall} whole /></Figure>
            <Figure label="Difference"><MoneyDisplay amount={totalAssets - totalDebtOverall} whole tone={totalAssets < totalDebtOverall ? 'gain' : 'none'} /></Figure>
          </Figures>

          {groups.map(group => (
            <section key={group.title}>
              <div className="spread section-head">
                <h2>{group.title}</h2>
                <MoneyDisplay amount={group.items.reduce((sum, a) => sum + (a.current_balance || 0), 0)} whole className="strong" />
              </div>
              <div className="account-cards">
                {group.items.map(account => (
                  <div key={account.id} className="account-card" style={account.color ? ({ '--dot': account.color } as React.CSSProperties) : undefined}>
                    <div className="spread" style={{ alignItems: 'flex-start' }}>
                      {name(account, [account.institution, typeLabel(account.type), account.currency && account.currency !== 'INR' ? account.currency : ''])}
                      {menu(account)}
                    </div>
                    <div className="account-balance"><RollContext value={true}><MoneyDisplay amount={account.current_balance} currency={account.currency} /></RollContext></div>
                  </div>
                ))}
              </div>
            </section>
          ))}

          {(liabilities.length > 0 || loans.length > 0) && (
            <Panel title="Cards and loans" flush action={<MoneyDisplay amount={totalDebtOverall} whole className="strong" />}>
              <div className="rows">
                {liabilities.map(card => {
                  const hasLimit = card.type === 'credit_card' && card.credit_limit > 0;
                  const used = card.utilizationRate;
                  return (
                    <div key={card.id} className="row" style={{ flexWrap: 'wrap' }}>
                      <Dot color={card.color} />
                      {name(card, [
                        card.institution,
                        card.due_date_day ? `due on day ${card.due_date_day}` : '',
                        card.emiOutstanding > 0 ? `includes ${formatWhole(card.emiOutstanding)} in EMIs` : '',
                      ])}
                      {hasLimit && (
                        <div className="card-limit">
                          <Meter percent={used} tone={used > 70 ? 'danger' : used > 30 ? 'warning' : 'default'} label={`${card.name}, credit used`} />
                          <div className="row-meta num" style={{ marginTop: '0.25rem' }}>{used}% used, {formatWhole(card.availableCredit)} left</div>
                        </div>
                      )}
                      <MoneyDisplay amount={card.totalDebt ?? card.current_balance} currency={card.currency} className="strong" />
                      <button type="button" className="btn-secondary btn-sm only-wide" onClick={() => openTransactionModal('transfer', undefined)}>Pay</button>
                      {menu(card)}
                    </div>
                  );
                })}
                {loans.length > 0 && (
                  <Link href="/loans" className="row">
                    <Dot />
                    <span className="row-main">
                      <span className="row-title" style={{ display: 'block' }}>{loans.length === 1 ? loans[0].name : `${loans.length} loans and EMIs`}</span>
                      <span className="row-meta">Principal left to repay. Open for the schedule.</span>
                    </span>
                    <MoneyDisplay amount={loanPrincipal} className="strong" />
                  </Link>
                )}
              </div>
            </Panel>
          )}
        </div>
      )}

      {reconAccount && (
        <Modal
          title={`Check ${reconAccount.name}`}
          description={<>Balance recorded here: <MoneyDisplay amount={reconAccount.current_balance} currency={reconAccount.currency} /></>}
          onClose={() => setReconAccount(null)}
          onSubmit={handleReconcileSubmit}
          footer={
            <>
              <button type="button" className="btn-secondary" onClick={() => setReconAccount(null)}>Close</button>
              <button type="submit" className="btn-primary">Compare</button>
            </>
          }
        >
          <div className="form">
            <div className="form-row">
              <Field label="Statement date"><ModernDatePicker value={stmtDate} onChange={setStmtDate} required /></Field>
              <Field label="Closing balance"><MoneyInput required autoFocus placeholder="84,530.00" value={stmtBalanceStr} onValue={setStmtBalanceStr} /></Field>
            </div>
            {reconResult && (reconResult.status === 'balanced' ? (
              <Notice tone="success" role="status" title="The balances match" />
            ) : (
              <Notice tone="warning" role="status" title="The balances differ">
                {reconResult.difference > 0 ? 'Bagstack is higher by ' : 'The statement is higher by '}
                <MoneyDisplay amount={Math.abs(reconResult.difference)} className="strong" />.
                Look for a missing, doubled or mistyped transaction before this date.
              </Notice>
            ))}
          </div>
        </Modal>
      )}

      <BankAndCreditAccountModal
        isOpen={isNewAccountModalOpen}
        onClose={() => {
          setIsNewAccountModalOpen(false);
          setEditingAccount(null);
        }}
        accountToEdit={editingAccount}
      />

      <ConfirmDialog
        isOpen={Boolean(accountToDelete)}
        title={`Delete ${accountToDelete?.name}?`}
        message="Every transaction recorded in this account is deleted with it."
        details="This can’t be undone."
        confirmText="Delete account"
        isLoading={deletingAccount}
        onConfirm={confirmDeleteAccount}
        onCancel={() => setAccountToDelete(null)}
      />
    </>
  );
}
