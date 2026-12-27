'use client';

import React, { useState } from 'react';
import { CheckCircle2, XCircle } from 'lucide-react';
import { BrandMark } from './BrandMark';
import { HelpSection } from './Help';
import { BillsLoop, DemoPlayer, GoalLoop, LoanLoop, MonthLoop, PlayButton, usePlaying } from './LandingDemo';
import { MoneyDisplay } from './MoneyDisplay';
import { Segmented } from './ui';
import { formatMoney } from '@/lib/money';

interface LandingPageProps {
  onOpenAuth: () => void;
  onEnterDemo: () => void;
}

/* Made-up statement, in paise. The printed balances are right; the other version misreads one amount. */
const OPENING = 4825000;
const CLOSING = 9892350;
const ROWS = [
  { date: '3 Nov', label: 'Salary', amount: 8500000, printed: 13325000 },
  { date: '5 Nov', label: 'House rent', amount: -2400000, printed: 10925000 },
  { date: '9 Nov', label: 'Grocery store', amount: -318650, misread: -381650, printed: 10606350 },
  { date: '14 Nov', label: 'Electricity bill', amount: -214000, printed: 10392350 },
  { date: '21 Nov', label: 'Cash withdrawal', amount: -500000, printed: 9892350 },
];

/** Runs the same sum the app runs on an import: each row against its printed balance, then the total. */
const StatementCheck = () => {
  const [version, setVersion] = useState<'right' | 'wrong'>('right');
  const rows = ROWS.map((row, index) => {
    const amount = version === 'wrong' && row.misread !== undefined ? row.misread : row.amount;
    const before = index === 0 ? OPENING : ROWS[index - 1].printed;
    return { ...row, amount, off: before + amount - row.printed };
  });
  const difference = OPENING + rows.reduce((sum, row) => sum + row.amount, 0) - CLOSING;

  return (
    <figure className="panel landing-check">
      <div className="panel-head">
        <h2>November statement</h2>
        <Segmented label="Try it" value={version} onChange={setVersion} options={[{ value: 'right', label: 'Read correctly' }, { value: 'wrong', label: 'One amount misread' }]} />
      </div>
      <table className="table">
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col">Description</th>
            <th scope="col" className="right">Amount</th>
            <th scope="col" className="right">Balance</th>
          </tr>
        </thead>
        <tbody>
          <tr className="muted"><td /><td>Opening balance</td><td /><td className="right num">{formatMoney(OPENING)}</td></tr>
          {rows.map(row => (
            <tr key={row.date} className={row.off ? 'is-wrong' : undefined}>
              <td className="muted" style={{ whiteSpace: 'nowrap' }}>{row.date}</td>
              <td>{row.label}{row.off !== 0 && <div className="small negative">Doesn’t lead to this balance</div>}</td>
              <td className="right"><MoneyDisplay amount={row.amount} showSign tone="flow" className={row.off ? 'negative' : ''} /></td>
              <td className="right num">{formatMoney(row.printed)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className={`landing-verdict ${difference === 0 ? 'income' : 'negative'}`} role="status">
        {difference === 0 ? <CheckCircle2 size={18} aria-hidden /> : <XCircle size={18} aria-hidden />}
        <span>
          <strong>{difference === 0 ? 'Adds up to the closing balance' : `Off by ${formatMoney(Math.abs(difference))}, so nothing can be posted`}</strong>
        </span>
      </div>
      <figcaption className="small muted">Sample statement with made-up figures</figcaption>
    </figure>
  );
};

const MORE = [
  ['Every account', 'Savings, cards, cash, deposits, investments and loans. What you own and what you owe are kept apart.'],
  ['Budgets with a pace', 'How far through the month you are against how far through the budget, and what is left for each day.'],
  ['A look ahead', 'An estimate of your cash in 30, 60 and 90 days, from the income and bills that repeat.'],
  ['Your data', 'Download everything as CSV, or as a full JSON backup, whenever you want.'],
];

export const LandingPage: React.FC<LandingPageProps> = ({ onOpenAuth, onEnterDemo }) => {
  const [playing, setPlaying] = usePlaying();
  return (
    <div className="landing">
      <div className="landing-top">
        <header className="landing-wrap landing-head">
          <span className="brand"><BrandMark size={32} inverse /> Bagstack</span>
          <span className="cluster">
            <a className="btn-ghost only-wide" href="#help">Help</a>
            <button type="button" className="btn-ghost only-wide" onClick={onEnterDemo}>Open the demo</button>
            <button type="button" className="btn-ink" onClick={onOpenAuth}>Sign in</button>
          </span>
        </header>

        <div className="landing-wrap landing-hero">
          <h1>Know where every rupee went</h1>
          <div className="landing-pitch">
            <p>Bagstack keeps your accounts, cards, bills, budgets and loans in one ledger. Import a bank statement, and it checks that every row adds up before anything is posted.</p>
            <div className="cluster" style={{ gap: '0.625rem' }}>
              <button type="button" className="btn-ink btn-lg" onClick={onOpenAuth}>Start with your email</button>
              <button type="button" className="btn-outline btn-lg" onClick={onEnterDemo}>Open the demo</button>
            </div>
            <p className="small">No password: you sign in with a code sent to your email. The demo needs no account.</p>
          </div>
        </div>
      </div>

      <main>
        <section className="landing-wrap landing-player" aria-label="Demonstration">
          <DemoPlayer playing={playing} onPlaying={setPlaying} />
          <p className="small muted">A short tour with sample figures</p>
        </section>

        <section className="landing-wrap landing-section">
          <div className="spread landing-title">
            <h2>What you own, owe and plan for</h2>
            <PlayButton playing={playing} onChange={setPlaying} />
          </div>
          <div className="mosaic">
            <div className="tile tile-month">
              <h3>Pick a month, read the month</h3>
              <MonthLoop playing={playing} />
            </div>
            <div className="tile-goal"><GoalLoop playing={playing} /></div>
            <div className="tile tile-bills">
              <h3>Bills before they are due</h3>
              <BillsLoop playing={playing} />
            </div>
            <div className="tile tile-loan">
              <h3>Loans, instalment by instalment</h3>
              <LoanLoop playing={playing} />
              <p>A full schedule of interest and principal, and the date it ends.</p>
            </div>
          </div>
          <dl className="landing-more">
            {MORE.map(([title, text]) => <div key={title}><dt>{title}</dt><dd>{text}</dd></div>)}
          </dl>
        </section>

        <section className="landing-check-band">
          <div className="landing-wrap">
            <div className="landing-prose">
              <h2>A wrong figure can’t get in</h2>
              <p>Misread one amount and see what happens. This is the same sum the app runs on every statement.</p>
              <p>Statements from SBI, HDFC, ICICI, Axis and Kotak are read by our own parser, as PDF, CSV or text. Other banks are tried by their column headings.</p>
              <p>Receipts and photos are read by an AI model. A bank statement goes to one only if you agree to it first. Nothing reaches your accounts until you approve it, and Bagstack never connects to your bank.</p>
            </div>
            <StatementCheck />
          </div>
        </section>

        <HelpSection />

        <section className="landing-wrap landing-end">
          <h2>Try it with sample data first</h2>
          <div className="cluster" style={{ gap: '0.625rem' }}>
            <button type="button" className="btn-primary btn-lg" onClick={onEnterDemo}>Open the demo</button>
            <button type="button" className="btn-secondary btn-lg" onClick={onOpenAuth}>Start with your email</button>
          </div>
        </section>
      </main>

      <footer className="landing-wrap landing-foot muted">
        <span>Bagstack</span>
        <a className="link" href="mailto:adityaraj212.work@gmail.com">adityaraj212.work@gmail.com</a>
      </footer>
    </div>
  );
};
