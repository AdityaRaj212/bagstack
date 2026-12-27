'use client';

import React, { useState, useEffect } from 'react';
import { Plus } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { MoneyDisplay } from '@/components/MoneyDisplay';
import { EmptyState, Field, Figure, Figures, LoadFailed, Modal, MoneyInput, PageHeader, PageSkeleton, Panel } from '@/components/ui';
import { parseIndianNumber } from '@/lib/amount-evaluator';

const ASSET_TYPES: Record<string, string> = { etf: 'ETF', stock: 'Stock', mutual_fund: 'Mutual fund', gold: 'Gold', fd: 'Fixed deposit', crypto: 'Crypto' };

const signedPercent = (value: number) => `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value)}%`;
const gainClass = (value: number) => (value > 0 ? 'income' : value < 0 ? 'negative' : '');

export default function InvestmentsPage() {
  const { showToast, refreshKey, triggerRefresh, startAsyncOp, stopAsyncOp } = useApp();
  const [data, setData] = useState<any>(null);
  const [accounts, setAccounts] = useState<any[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');

  // Modal
  const [isOpen, setIsOpen] = useState(false);
  const [symbol, setSymbol] = useState('');
  const [name, setName] = useState('');
  const [assetType, setAssetType] = useState('stock');
  const [quantity, setQuantity] = useState('1');
  const [costBasisStr, setCostBasisStr] = useState('');
  const [currentPriceStr, setCurrentPriceStr] = useState('');
  const [accountId, setAccountId] = useState('');

  useEffect(() => {
    fetch('/api/investments')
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
        setAccounts(d.accounts || []);
        if (d.accounts?.length > 0) setAccountId(d.accounts[0].id);
      });
  }, [refreshKey]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const costMinor = Math.round(parseIndianNumber(costBasisStr) * 100);
    const priceMinor = Math.round(parseIndianNumber(currentPriceStr) * 100);
    const qty = parseFloat(quantity) || 1;

    startAsyncOp();
    try {
      const res = await fetch('/api/investments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          symbol: symbol.toUpperCase().trim(),
          name: name.trim(),
          assetType,
          quantity: qty,
          costBasis: costMinor,
          currentPrice: priceMinor,
          accountId,
        }),
      });
      if (!res.ok) throw new Error('Failed to create investment');

      showToast('Holding added');
      setIsOpen(false);
      setSymbol('');
      setName('');
      setCostBasisStr('');
      setCurrentPriceStr('');
      triggerRefresh();
    } catch (err: any) {
      showToast(err.message, 'error');
    } finally {
      stopAsyncOp();
    }
  };

  if (status === 'loading') return <PageSkeleton label="Loading investments" />;
  if (status === 'failed') return <LoadFailed what="Your investments" />;

  const holdings: any[] = [...(data.holdings || [])].sort((a, b) => b.current_value - a.current_value);
  const total = data.totalCurrentValue || 0;
  const share = (value: number) => (total > 0 ? Math.round((value * 100) / total) : 0);

  const add = <button type="button" className="btn-primary" onClick={() => setIsOpen(true)}><Plus size={16} aria-hidden /> Add holding</button>;

  return (
    <>
      <PageHeader title="Investments" description="What you hold, what it cost, and what it is worth at the price you last entered.">{holdings.length > 0 && add}</PageHeader>

      {holdings.length === 0 ? (
        <Panel flush>
          <EmptyState title="No holdings yet" action={add}>
            Add shares, funds, deposits or gold with what you paid and the current price per unit.
          </EmptyState>
        </Panel>
      ) : (
        <div className="stack">
          <Figures>
            <Figure label="Value now"><MoneyDisplay amount={total} whole /></Figure>
            <Figure label="Invested"><MoneyDisplay amount={data.totalCostBasis || 0} whole /></Figure>
            <Figure label="Gain not yet sold" note={signedPercent(data.totalReturnPercent || 0)}><MoneyDisplay amount={data.totalGain || 0} whole tone="gain" showSign /></Figure>
          </Figures>

          {holdings.length > 1 && total > 0 && (
            <ul className="holding-bar" aria-label="Share of each holding">
              {holdings.filter(item => item.current_value > 0).map((item, index) => (
                <li key={item.id} title={`${item.name}: ${share(item.current_value)}%`} style={{ flexGrow: item.current_value, '--share': `${Math.max(24, 88 - index * 16)}%` } as React.CSSProperties}>
                  <span className="truncate strong">{item.symbol || item.name}</span>
                  <span className="num">{share(item.current_value)}%</span>
                </li>
              ))}
            </ul>
          )}

          <Panel title="Holdings" flush>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th scope="col">Holding</th>
                    <th scope="col" className="only-wide">Type</th>
                    <th scope="col" className="right only-wide">Units</th>
                    <th scope="col" className="right only-wide">Invested</th>
                    <th scope="col" className="right">Value now</th>
                    <th scope="col" className="right only-wide">Share</th>
                    <th scope="col" className="right">Gain</th>
                  </tr>
                </thead>
                <tbody>
                  {holdings.map(item => (
                    <tr key={item.id}>
                      <td>
                        <div className="row-title">{item.name}</div>
                        <div className="small muted">{[item.symbol, item.account_name].filter(Boolean).join(', ')}</div>
                      </td>
                      <td className="only-wide secondary">{ASSET_TYPES[item.asset_type] ?? item.asset_type}</td>
                      <td className="right num only-wide">{item.quantity}</td>
                      <td className="right only-wide"><MoneyDisplay amount={item.cost_basis} whole /></td>
                      <td className="right"><MoneyDisplay amount={item.current_value} whole className="strong" /></td>
                      <td className="right num only-wide secondary">{share(item.current_value)}%</td>
                      <td className="right">
                        <MoneyDisplay amount={item.unrealizedGain} whole tone="gain" showSign />
                        <div className={`small num ${gainClass(item.returnPercent)}`}>{signedPercent(item.returnPercent)}</div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        </div>
      )}

      {isOpen && (
        <Modal
          title="Add holding"
          onClose={() => setIsOpen(false)}
          onSubmit={handleCreate}
          footer={
            <>
              <button type="button" className="btn-secondary" onClick={() => setIsOpen(false)}>Cancel</button>
              <button type="submit" className="btn-primary">Add holding</button>
            </>
          }
        >
          <div className="form">
            <Field label="Name"><input type="text" required autoFocus placeholder="Nippon India Nifty 50 ETF" className="form-input" value={name} onChange={e => setName(e.target.value)} /></Field>
            <div className="form-row">
              <Field label="Symbol"><input type="text" required placeholder="NIFTYBEES" className="form-input" value={symbol} onChange={e => setSymbol(e.target.value)} /></Field>
              <Field label="Type">
                <select className="form-select" value={assetType} onChange={e => setAssetType(e.target.value)}>
                  {Object.entries(ASSET_TYPES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </Field>
            </div>
            <div className="form-row">
              <Field label="Units"><input type="number" step="any" required className="form-input num" value={quantity} onChange={e => setQuantity(e.target.value)} /></Field>
              <Field label="Price per unit now"><MoneyInput required placeholder="265" value={currentPriceStr} onValue={setCurrentPriceStr} /></Field>
            </div>
            <Field label="Total paid"><MoneyInput required placeholder="50,000" value={costBasisStr} onValue={setCostBasisStr} /></Field>
            <Field label="Held in">
              <select className="form-select" value={accountId} onChange={e => setAccountId(e.target.value)}>
                {accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </Field>
          </div>
        </Modal>
      )}
    </>
  );
}
