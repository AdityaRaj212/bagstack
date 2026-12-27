'use client';

import React, { useState, useEffect } from 'react';
import { ChevronDown, ChevronUp, Plus } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { MoneyDisplay } from '@/components/MoneyDisplay';
import { ModernDatePicker } from '@/components/ModernDatePicker';
import { EmptyState, Field, Figure, Figures, LoadFailed, Meter, Modal, MoneyInput, PageHeader, PageSkeleton, Panel, Segmented } from '@/components/ui';
import { formatDateWords, toDateKey } from '@/lib/date';
import { formatMoney, formatWhole } from '@/lib/money';
import { parseIndianNumber } from '@/lib/amount-evaluator';

export default function LoansPage() {
  const { showToast, refreshKey, triggerRefresh, startAsyncOp, stopAsyncOp } = useApp();
  const [loans, setLoans] = useState<any[]>([]);
  const [accounts, setAccounts] = useState<any[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [expandedLoanId, setExpandedLoanId] = useState<string | null>(null);
  const [tabFilter, setTabFilter] = useState<'all' | 'emi' | 'loan'>('all');

  // Create Modal state
  const [isOpen, setIsOpen] = useState(false);
  const [recordType, setRecordType] = useState<'emi' | 'loan'>('emi');
  const [name, setName] = useState('');
  const [principalStr, setPrincipalStr] = useState('');
  const [interestRateStr, setInterestRateStr] = useState('0');
  const [tenureMonthsStr, setTenureMonthsStr] = useState('6');
  const [startDate, setStartDate] = useState(toDateKey(new Date()));
  const [accountId, setAccountId] = useState('');
  const [notes, setNotes] = useState('');

  // Pay EMI Modal state
  const [payModalLoan, setPayModalLoan] = useState<any | null>(null);
  const [payAccountId, setPayAccountId] = useState('');
  const [payDate, setPayDate] = useState(toDateKey(new Date()));
  const [payLoading, setPayLoading] = useState(false);

  useEffect(() => {
    fetch('/api/loans')
      .then(async r => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error);
        setLoans(d.loans || []);
        setStatus('ready');
      })
      .catch(err => {
        console.error(err);
        setStatus(current => (current === 'ready' ? current : 'failed'));
      });

    fetch('/api/accounts')
      .then(r => r.json())
      .then(d => {
        setAccounts(d.accounts || []);
        if (d.accounts?.length > 0) {
          setAccountId(d.accounts[0].id);
          setPayAccountId(d.accounts[0].id);
        }
      });
  }, [refreshKey]);

  // Open Create Modal in specific mode
  const openCreateModal = (mode: 'emi' | 'loan') => {
    setRecordType(mode);
    setName('');
    setPrincipalStr('');
    setNotes('');
    setStartDate(toDateKey(new Date()));
    if (mode === 'emi') {
      setInterestRateStr('0');
      setTenureMonthsStr('6');
    } else {
      setInterestRateStr('8.5');
      setTenureMonthsStr('60');
    }
    setIsOpen(true);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const principalMinor = Math.round(parseIndianNumber(principalStr) * 100);
    const rate = parseFloat(interestRateStr) || 0;
    const tenure = parseInt(tenureMonthsStr, 10) || 12;

    if (isNaN(principalMinor) || principalMinor <= 0) {
      showToast('Please enter a valid amount greater than zero', 'error');
      return;
    }

    startAsyncOp();
    try {
      const res = await fetch('/api/loans', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          principal: principalMinor,
          interestRate: rate,
          tenureMonths: tenure,
          startDate,
          accountId,
          type: recordType,
          notes: notes.trim(),
        }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to create entry');

      showToast(recordType === 'emi' ? 'EMI added' : 'Loan added');
      setIsOpen(false);
      setName('');
      setPrincipalStr('');
      setNotes('');
      triggerRefresh();
    } catch (err: any) {
      showToast(err.message, 'error');
    } finally {
      stopAsyncOp();
    }
  };

  // Handle Recording an EMI Payment
  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payModalLoan) return;

    setPayLoading(true);
    startAsyncOp();
    try {
      const res = await fetch(`/api/loans/${payModalLoan.id}/pay`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accountId: payAccountId,
          date: payDate,
        }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to record payment');

      showToast(`Payment of ${formatWhole(payModalLoan.emi_amount)} recorded`);
      setPayModalLoan(null);
      triggerRefresh();
    } catch (err: any) {
      showToast(err.message, 'error');
    } finally {
      setPayLoading(false);
      stopAsyncOp();
    }
  };

  const emiLoans = loans.filter(l => l.type === 'emi');
  const bankLoans = loans.filter(l => l.type !== 'emi');

  const filteredLoans = loans.filter(l => {
    if (tabFilter === 'emi') return l.type === 'emi';
    if (tabFilter === 'loan') return l.type !== 'emi';
    return true;
  });

  if (status === 'loading') return <PageSkeleton label="Loading loans and EMIs" />;
  if (status === 'failed') return <LoadFailed what="Your loans" />;

  const unpaid = loans.filter(loan => loan.outstanding_principal > 0);
  const nextRow = (loan: any) => loan.amortization?.schedule?.find((row: any) => !row.isPaid);

  const openPayment = (loan: any) => {
    setPayModalLoan(loan);
    const defaultDebit = accounts.find(a => a.id !== loan.account_id && (a.type === 'bank' || a.type === 'savings' || a.type === 'current' || a.type === 'cash')) || accounts.find(a => a.id !== loan.account_id) || accounts[0];
    if (defaultDebit) setPayAccountId(defaultDebit.id);
    setPayDate(toDateKey(new Date()));
  };

  const add = (
    <>
      <button type="button" className="btn-secondary" onClick={() => openCreateModal('emi')}><Plus size={16} aria-hidden /> Add EMI</button>
      <button type="button" className="btn-primary" onClick={() => openCreateModal('loan')}><Plus size={16} aria-hidden /> Add loan</button>
    </>
  );

  return (
    <>
      <PageHeader title="Loans and EMIs" description="What you still owe, and when each one ends.">{loans.length > 0 && add}</PageHeader>

      {loans.length === 0 ? (
        <Panel flush>
          <EmptyState title="No loans or EMIs yet" action={add}>
            Add a home, car or personal loan, or something bought on instalments. You get the full repayment schedule with interest split out.
          </EmptyState>
        </Panel>
      ) : (
        <div className="stack">
          <Figures>
            <Figure label="Principal left"><MoneyDisplay amount={loans.reduce((sum, loan) => sum + (loan.outstanding_principal || 0), 0)} whole /></Figure>
            <Figure label="Due each month"><MoneyDisplay amount={unpaid.reduce((sum, loan) => sum + (loan.emi_amount || 0), 0)} whole /></Figure>
            <Figure label="Running">{unpaid.length}</Figure>
          </Figures>

          {emiLoans.length > 0 && bankLoans.length > 0 && (
            <div>
              <Segmented
                label="Show"
                value={tabFilter}
                onChange={setTabFilter}
                options={[
                  { value: 'all', label: `All (${loans.length})` },
                  { value: 'emi', label: `EMIs (${emiLoans.length})` },
                  { value: 'loan', label: `Loans (${bankLoans.length})` },
                ]}
              />
            </div>
          )}

          {filteredLoans.map(loan => {
            const isExpanded = expandedLoanId === loan.id;
            const repaid = loan.outstanding_principal <= 0;
            const schedule: any[] = loan.amortization?.schedule || [];
            const end = schedule[schedule.length - 1]?.paymentDate;
            const facts = [
              { label: 'Each month', value: <MoneyDisplay amount={loan.emi_amount} whole /> },
              { label: 'Interest', value: loan.interest_rate === 0 ? 'No cost' : `${loan.interest_rate}% a year` },
              { label: 'Paid', value: `${loan.paidCount} of ${loan.tenure_months}` },
              { label: 'Ends', value: end ? formatDateWords(end) : `${loan.tenure_months} months` },
            ];
            return (
              <Panel
                key={loan.id}
                flush
                title={<span className="cluster">{loan.name} <span className="badge">{loan.type === 'emi' ? 'EMI' : 'Loan'}</span>{repaid && <span className="badge badge-income">Repaid</span>}</span>}
                note={[loan.account_name, `started ${formatDateWords(loan.start_date)}`].filter(Boolean).join(', ')}
                action={!repaid && <button type="button" className="btn-secondary btn-sm" onClick={() => openPayment(loan)}>Record payment</button>}
              >
                <div className="panel-body stack">
                  <div>
                    <div className="spread" style={{ alignItems: 'baseline', marginBottom: '0.5rem' }}>
                      <span><MoneyDisplay amount={loan.outstanding_principal} whole className="strong" /> <span className="muted">left of {formatWhole(loan.principal)}</span></span>
                      <span className="num muted">{loan.progressPercent}% repaid</span>
                    </div>
                    {loan.tenure_months <= 60 ? (
                      <div className="instalments" role="img" aria-label={`${loan.paidCount} of ${loan.tenure_months} instalments paid`}>
                        {Array.from({ length: loan.tenure_months }, (_, index) => (
                          <i key={index} className={index < loan.paidCount ? 'is-paid' : index === loan.paidCount && !repaid ? 'is-next' : ''} style={{ '--i': Math.min(index, 30) } as React.CSSProperties} />
                        ))}
                      </div>
                    ) : <Meter percent={loan.progressPercent} tone="good" label={`${loan.name} repaid`} />}
                  </div>
                  <dl className="facts">
                    {facts.map(fact => <div key={fact.label}><dt>{fact.label}</dt><dd className="num">{fact.value}</dd></div>)}
                  </dl>
                  {loan.notes && <p className="small muted">{loan.notes}</p>}
                  {schedule.length > 0 && (
                    <button type="button" className="link small" style={{ alignSelf: 'flex-start' }} aria-expanded={isExpanded} onClick={() => setExpandedLoanId(isExpanded ? null : loan.id)}>
                      {isExpanded ? 'Hide schedule' : 'Show schedule'} {isExpanded ? <ChevronUp size={15} aria-hidden /> : <ChevronDown size={15} aria-hidden />}
                    </button>
                  )}
                </div>
                {isExpanded && (
                  <div className="table-wrap schedule">
                    <table className="table">
                      <thead>
                        <tr>
                          <th scope="col">#</th>
                          <th scope="col">Date</th>
                          <th scope="col" className="right">Instalment</th>
                          <th scope="col" className="right only-wide">Principal</th>
                          <th scope="col" className="right only-wide">Interest</th>
                          <th scope="col" className="right">Left after</th>
                          <th scope="col">Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {schedule.map(row => (
                          <tr key={row.monthNumber} className={row.isPaid ? 'muted' : ''}>
                            <td className="num">{row.monthNumber}</td>
                            <td className="num">{formatDateWords(row.paymentDate)}</td>
                            <td className="right"><MoneyDisplay amount={row.emi} whole /></td>
                            <td className="right only-wide"><MoneyDisplay amount={row.principalComponent} whole /></td>
                            <td className="right only-wide"><MoneyDisplay amount={row.interestComponent} whole /></td>
                            <td className="right"><MoneyDisplay amount={row.remainingBalance ?? row.remainingPrincipal} whole /></td>
                            <td>{row.isPaid ? 'Paid' : row === nextRow(loan) ? <span className="badge badge-transfer">Next</span> : ''}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Panel>
            );
          })}
        </div>
      )}

      {isOpen && (
        <Modal
          title={recordType === 'emi' ? 'Add EMI' : 'Add loan'}
          onClose={() => setIsOpen(false)}
          onSubmit={handleCreate}
          footer={
            <>
              <button type="button" className="btn-secondary" onClick={() => setIsOpen(false)}>Cancel</button>
              <button type="submit" className="btn-primary">{recordType === 'emi' ? 'Add EMI' : 'Add loan'}</button>
            </>
          }
        >
          <div className="form">
            <Segmented
              block
              label="Kind"
              value={recordType}
              onChange={kind => {
                setRecordType(kind);
                setInterestRateStr(kind === 'emi' ? '0' : '8.5');
                setTenureMonthsStr(kind === 'emi' ? '6' : '60');
              }}
              options={[{ value: 'emi', label: 'Purchase on EMI' }, { value: 'loan', label: 'Bank loan' }]}
            />
            <Field label={recordType === 'emi' ? 'What you bought' : 'Loan name'}>
              <input type="text" required placeholder={recordType === 'emi' ? 'Phone' : 'Home loan'} className="form-input" value={name} onChange={e => setName(e.target.value)} />
            </Field>
            <div className="form-row">
              <Field label={recordType === 'emi' ? 'Price' : 'Amount borrowed'}>
                <MoneyInput required placeholder={recordType === 'emi' ? '85,000' : '8,00,000'} value={principalStr} onValue={setPrincipalStr} />
              </Field>
              <Field label="Interest, % a year" hint={recordType === 'emi' ? '0 for no-cost EMI' : undefined}>
                <input type="number" step="0.01" min="0" required className="form-input num" value={interestRateStr} onChange={e => setInterestRateStr(e.target.value)} />
              </Field>
            </div>
            <div className="form-row">
              <div className="stack stack-sm">
                <Field label="Months">
                  <input type="number" min="1" required className="form-input num" value={tenureMonthsStr} onChange={e => setTenureMonthsStr(e.target.value)} />
                </Field>
                <Segmented
                  block
                  label="Common lengths"
                  value={tenureMonthsStr}
                  onChange={setTenureMonthsStr}
                  options={(recordType === 'emi' ? ['3', '6', '9', '12'] : ['12', '36', '60', '120']).map(value => ({ value, label: value }))}
                />
              </div>
              <Field label={recordType === 'emi' ? 'First EMI on' : 'Started on'}>
                <ModernDatePicker value={startDate} onChange={setStartDate} align="end" required />
              </Field>
            </div>
            <Field label={recordType === 'emi' ? 'Card or account it is charged to' : 'Account it is paid from'}>
              <select className="form-select" value={accountId} onChange={e => setAccountId(e.target.value)}>
                {accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </Field>
            <Field label="Note (optional)"><input type="text" className="form-input" value={notes} onChange={e => setNotes(e.target.value)} /></Field>
          </div>
        </Modal>
      )}

      {payModalLoan && (
        <Modal
          title="Record payment"
          description={payModalLoan.name}
          size="sm"
          busy={payLoading}
          onClose={() => setPayModalLoan(null)}
          onSubmit={handleRecordPayment}
          footer={
            <>
              <button type="button" className="btn-secondary" onClick={() => setPayModalLoan(null)} disabled={payLoading}>Cancel</button>
              <button type="submit" className="btn-primary" disabled={payLoading}>{payLoading ? 'Recording…' : 'Record payment'}</button>
            </>
          }
        >
          <div className="form">
            <dl className="facts">
              <div><dt>Instalment</dt><dd><MoneyDisplay amount={payModalLoan.emi_amount} /></dd></div>
              <div><dt>Principal left now</dt><dd><MoneyDisplay amount={payModalLoan.outstanding_principal} /></dd></div>
            </dl>
            <Field
              label="Pay from"
              hint={payModalLoan.account_id && payModalLoan.account_id !== payAccountId
                ? `Recorded as a transfer to ${payModalLoan.account_name || 'the linked account'}, so both balances change.`
                : 'Recorded as an expense from this account.'}
            >
              <select className="form-select" value={payAccountId} onChange={e => setPayAccountId(e.target.value)}>
                {accounts.map(a => <option key={a.id} value={a.id}>{a.name}, {formatMoney(a.current_balance, a.currency)}</option>)}
              </select>
            </Field>
            <Field label="Paid on"><ModernDatePicker value={payDate} onChange={setPayDate} required /></Field>
          </div>
        </Modal>
      )}
    </>
  );
}
