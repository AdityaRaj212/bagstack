'use client';

import React, { useState } from 'react';
import { useApp } from '@/context/AppContext';
import { Loader2 } from 'lucide-react';
import { formatIndianNumberString, parseIndianNumber } from '@/lib/amount-evaluator';
import { Field, Modal, MoneyInput } from './ui';

const ACCOUNT_TYPES = [
  { id: 'savings', label: 'Savings account' },
  { id: 'current', label: 'Current account' },
  { id: 'bank', label: 'Other bank account' },
  { id: 'credit_card', label: 'Credit card' },
  { id: 'cash', label: 'Cash' },
  { id: 'investment', label: 'Investments or demat' },
  { id: 'fixed_deposit', label: 'Fixed deposit' },
  { id: 'loan', label: 'Loan or debt' },
];

const COLORS = [
  { value: '#4f46e5', name: 'Indigo' },
  { value: '#10B981', name: 'Green' },
  { value: '#F59E0B', name: 'Amber' },
  { value: '#EF4444', name: 'Red' },
  { value: '#8B5CF6', name: 'Purple' },
  { value: '#06B6D4', name: 'Cyan' },
  { value: '#EC4899', name: 'Pink' },
  { value: '#64748B', name: 'Slate' },
];

const SYMBOLS: Record<string, string> = { INR: '₹', USD: '$', EUR: '€', GBP: '£' };

interface BankAndCreditAccountModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: () => void;
  accountToEdit?: any | null;
}

export const BankAndCreditAccountModal: React.FC<BankAndCreditAccountModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
  accountToEdit,
}) => {
  const { showToast, triggerRefresh, startAsyncOp, stopAsyncOp } = useApp();

  const [accountType, setAccountType] = useState('savings');
  const [name, setName] = useState('');
  const [institution, setInstitution] = useState('');
  const [currency, setCurrency] = useState('INR');
  const [openingBalanceStr, setOpeningBalanceStr] = useState('0');
  const [creditLimitStr, setCreditLimitStr] = useState('0');
  const [billingCycleDay, setBillingCycleDay] = useState('1');
  const [dueDateDay, setDueDateDay] = useState('20');
  const [color, setColor] = useState('#4f46e5');
  const [isDefault, setIsDefault] = useState(false);
  const [loading, setLoading] = useState(false);

  // Pre-fill when editing
  React.useEffect(() => {
    if (accountToEdit) {
      setName(accountToEdit.name || '');
      setAccountType(accountToEdit.type || 'savings');
      setInstitution(accountToEdit.institution || '');
      setCurrency(accountToEdit.currency || 'INR');
      setColor(accountToEdit.color || '#4f46e5');
      const lim = accountToEdit.creditLimit ?? accountToEdit.credit_limit;
      setCreditLimitStr(lim !== undefined && lim !== null ? formatIndianNumberString((lim / 100).toString()) : '0');
      setIsDefault(Boolean(accountToEdit.isDefault ?? accountToEdit.is_default));
      const opBal = accountToEdit.openingBalance ?? accountToEdit.opening_balance;
      setOpeningBalanceStr(opBal !== undefined && opBal !== null ? formatIndianNumberString((opBal / 100).toString()) : '0');
    } else {
      setName('');
      setInstitution('');
      setAccountType('savings');
      setCurrency('INR');
      setColor('#4f46e5');
      setOpeningBalanceStr('0');
      setCreditLimitStr('0');
      setIsDefault(false);
    }
  }, [accountToEdit, isOpen]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      showToast('Give the account a name', 'error');
      return;
    }

    const openingPaise = Math.round((parseIndianNumber(openingBalanceStr) || 0) * 100);
    const limitPaise = accountType === 'credit_card' ? Math.round((parseIndianNumber(creditLimitStr) || 0) * 100) : 0;

    setLoading(true);
    startAsyncOp();
    try {
      if (accountToEdit) {
        // Edit / Rename existing account
        const res = await fetch('/api/accounts', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: accountToEdit.id,
            name: name.trim(),
            institution: institution.trim(),
            type: accountType,
            color,
            openingBalance: openingPaise,
            creditLimit: limitPaise,
          }),
        });

        const data = await res.json();
        if (!res.ok) throw new Error(data.error);

        // If toggled default
        if (isDefault && !accountToEdit.isDefault && !accountToEdit.is_default) {
          await fetch('/api/accounts', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'set_default', accountId: accountToEdit.id }),
          });
        }

        showToast(`“${name.trim()}” updated`);
      } else {
        // Create brand new account
        const res = await fetch('/api/accounts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: name.trim(),
            institution: institution.trim(),
            type: accountType,
            currency,
            openingBalance: openingPaise,
            creditLimit: limitPaise,
            billingCycleDay: parseInt(billingCycleDay) || 1,
            dueDateDay: parseInt(dueDateDay) || 20,
            color,
            isDefault,
          }),
        });

        const data = await res.json();
        if (!res.ok) throw new Error(data.error);

        showToast(`“${name.trim()}” added`);
      }

      triggerRefresh();
      onSuccess?.();
      onClose();
    } catch (err: any) {
      showToast(err.message || 'Failed to save account', 'error');
    } finally {
      setLoading(false);
      stopAsyncOp();
    }
  };

  const isCard = accountType === 'credit_card';

  const symbol = SYMBOLS[currency] ?? currency;
  // Can only be chosen at the start: amounts already recorded are not converted
  const currencyField = (
    <Field label="Currency">
      <select className="form-select" value={currency} onChange={e => setCurrency(e.target.value)}>
        <option value="INR">Indian rupee (₹)</option>
        <option value="USD">US dollar ($)</option>
        <option value="EUR">Euro (€)</option>
        <option value="GBP">British pound (£)</option>
      </select>
    </Field>
  );

  return (
    <Modal
      title={accountToEdit ? 'Edit account' : 'Add account'}
      busy={loading}
      onClose={onClose}
      onSubmit={handleSubmit}
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={loading}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={loading}>
            {loading && <Loader2 size={15} className="animate-spin" aria-hidden />}
            {accountToEdit ? 'Save changes' : 'Add account'}
          </button>
        </>
      }
    >
      <div className="form">
        <Field label="Type">
          <select className="form-select" value={accountType} onChange={e => setAccountType(e.target.value)}>
            {!ACCOUNT_TYPES.some(t => t.id === accountType) && <option value={accountType}>{accountType.replace(/_/g, ' ')}</option>}
            {ACCOUNT_TYPES.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}
          </select>
        </Field>

        <div className="form-row">
          <Field label="Name">
            <input type="text" required autoFocus className="form-input" placeholder={isCard ? 'e.g. Amex Gold' : 'e.g. HDFC Salary'} value={name} onChange={e => setName(e.target.value)} />
          </Field>
          <Field label="Bank or provider">
            <input type="text" className="form-input" placeholder="Optional" value={institution} onChange={e => setInstitution(e.target.value)} />
          </Field>
        </div>

        <div className="form-row">
          <Field label={isCard ? 'Amount owed when you started tracking' : 'Opening balance'} hint="Before the first transaction recorded here">
            <MoneyInput symbol={symbol} value={openingBalanceStr} onValue={setOpeningBalanceStr} />
          </Field>
          {isCard ? (
            <Field label="Credit limit">
              <MoneyInput symbol={symbol} required value={creditLimitStr} onValue={setCreditLimitStr} />
            </Field>
          ) : (
            !accountToEdit && currencyField
          )}
        </div>

        {isCard && !accountToEdit && (
          <>
            <div className="form-row">
              <Field label="Statement day" hint="Day of the month">
                <input type="number" min="1" max="31" className="form-input" value={billingCycleDay} onChange={e => setBillingCycleDay(e.target.value)} />
              </Field>
              <Field label="Payment due day" hint="Day of the month">
                <input type="number" min="1" max="31" className="form-input" value={dueDateDay} onChange={e => setDueDateDay(e.target.value)} />
              </Field>
            </div>
            {currencyField}
          </>
        )}

        <div className="form-group">
          <span className="form-label">Colour</span>
          <div className="swatches" role="group" aria-label="Colour">
            {COLORS.map(c => (
              <button key={c.value} type="button" className="swatch" style={{ '--dot': c.value } as React.CSSProperties} aria-label={c.name} aria-pressed={color.toLowerCase() === c.value.toLowerCase()} onClick={() => setColor(c.value)} />
            ))}
          </div>
        </div>

        <label className="check">
          <input type="checkbox" checked={isDefault} onChange={e => setIsDefault(e.target.checked)} />
          <span>Use as the default account <span className="muted">for new transactions</span></span>
        </label>
      </div>
    </Modal>
  );
};
