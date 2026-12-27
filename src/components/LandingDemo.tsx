'use client';

import React, { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeftRight, BarChart3, CheckCircle2, FileText, Landmark, LayoutDashboard, MessageSquareText, Pause, PieChart, Play, Plus, Target } from 'lucide-react';
import type { AnswerView } from '@/lib/ai/answer-view';
import { withBars } from '@/lib/ai/answer-view';
import { formatMoney, formatWhole } from '@/lib/money';
import { AnswerCard } from './AnswerCard';
import { BrandMark } from './BrandMark';
import { CategoryIcon } from './CategoryIcon';
import { MoneyDisplay } from './MoneyDisplay';
import { RollContext, Rolling, prefersReducedMotion, useOnScreen, useSlider, useTimeline, useTyped } from './motion';
import { BarChart } from './charts';
import { Meter } from './ui';

/*
 * Short scenes that play by themselves on the landing page, drawn with the app's own parts so that they stay
 * sharp and follow the theme. All figures are made up, in paise, and are added up here rather than typed in.
 * With reduced motion nothing plays by itself: each scene shows how it ends.
 */

interface SceneProps { step: number; running: boolean }

/* ---------- Scene 1: a statement is read, checked and posted ---------- */

const OPENING = 4825000;
const STATEMENT = [
  { date: '03-11-2026', payee: 'Salary', icon: 'wallet', color: '#10B981', category: 'Full-time Salary', amount: 8500000 },
  { date: '05-11-2026', payee: 'House rent', icon: 'key', color: '#8B5CF6', category: 'Rent', amount: -2400000 },
  { date: '09-11-2026', payee: 'Grocery store', icon: 'shopping-cart', color: '#EF4444', category: 'Groceries', amount: -318650 },
  { date: '14-11-2026', payee: 'Electricity bill', icon: 'zap', color: '#8B5CF6', category: 'Electricity & Gas', amount: -214000 },
  { date: '21-11-2026', payee: 'Pharmacy', icon: 'pill', color: '#06B6D4', category: 'Medicines & Pharmacy', amount: -91875 },
];
const IMPORT_STEPS = [900, 700, 900, 700, 420, 420, 420, 420, 700, 1500, 800, 500, 2600] as const;

const ImportScene: React.FC<SceneProps> = ({ step }) => {
  const read = Math.max(0, Math.min(STATEMENT.length, step - 3));
  const balance = OPENING + STATEMENT.slice(0, read).reduce((sum, row) => sum + row.amount, 0);
  const posted = step >= 12;
  return (
    <>
      {step < 4 ? (
        <div className="panel demo-panel demo-in">
          <h3>Import a statement or receipt</h3>
          <div className="form-group">
            <span className="form-label">File</span>
            <div className="form-input demo-file" data-at="file">
              {step >= 2 ? <><FileText size={17} /> november-statement.pdf</> : <span className="muted">Choose a file</span>}
            </div>
          </div>
          <div><span className="btn-primary" data-at="read" data-pressed={step === 3 || undefined}>Read document</span></div>
          <p className="small muted">Bank statements are read by our own parser, not by AI.</p>
        </div>
      ) : (
        <div className="panel demo-panel demo-flush demo-in">
          <div className="spread demo-pad">
            <h3>Check before posting</h3>
            <span className="demo-running">Balance <RollContext value={true}><MoneyDisplay amount={balance} className="strong" /></RollContext></span>
          </div>
          <div className="rows">
            {STATEMENT.map((row, index) => (
              <div key={row.payee} className="row demo-row" data-shown={index < read || undefined}>
                <CategoryIcon icon={row.icon} color={row.color} size={34} />
                <span className="row-main">
                  <span className="row-title truncate" style={{ display: 'block' }}>{row.payee}</span>
                  <span className="row-meta truncate" style={{ display: 'block' }}>{row.category}</span>
                </span>
                <MoneyDisplay amount={row.amount} showSign tone="flow" />
                <span className={`badge ${posted ? 'badge-transfer' : 'badge-income'}`}>{posted ? 'Posted' : 'Ready'}</span>
              </div>
            ))}
          </div>
          <div className="demo-verdict demo-pad" data-shown={step >= 9 || undefined}>
            <span className="cluster income strong"><CheckCircle2 size={18} /> This statement adds up</span>
            <span className="btn-primary" data-at="post" data-pressed={step === 11 || undefined}>Post {STATEMENT.length} transactions</span>
          </div>
        </div>
      )}
      {posted && <DemoToast>Posted {STATEMENT.length} transactions</DemoToast>}
    </>
  );
};

const importCursor = (step: number) => (step < 1 ? null : step < 3 ? 'file' : step < 4 ? 'read' : step < 9 ? null : 'post');

/* ---------- Scene 2: an expense added from the keyboard ---------- */

const LEDGER = [
  { payee: 'Metro card', category: 'Public Transit', icon: 'train', color: '#F59E0B', amount: 50000 },
  { payee: 'Bookshop', category: 'Shopping & Electronics', icon: 'shopping-bag', color: '#EC4899', amount: 124900 },
  { payee: 'Grocery store', category: 'Groceries', icon: 'shopping-cart', color: '#EF4444', amount: 318650 },
];
const ADDED = { payee: 'Lunch place', category: 'Restaurants', icon: 'coffee', color: '#EF4444', amount: 45000 };
const ADD_STEPS = [1100, 500, 1300, 1300, 1100, 700, 400, 2700] as const;

const AddScene: React.FC<SceneProps> = ({ step, running }) => {
  const done = step >= 7;
  const amount = useTyped('240+210', step >= 2, running, 110);
  const payee = useTyped(ADDED.payee, step >= 3, running, 70);
  const rows = done ? [ADDED, ...LEDGER] : LEDGER;
  const spent = rows.reduce((sum, row) => sum + row.amount, 0);
  return (
    <>
      <div className="panel demo-panel demo-flush">
        <div className="spread demo-pad">
          <h3>Transactions</h3>
          <span className="demo-running">Out <RollContext value={true}><MoneyDisplay amount={spent} className="strong" /></RollContext></span>
        </div>
        <div className="rows">
          {rows.map(row => (
            <div key={row.payee} className={`row ${row === ADDED ? 'demo-added' : ''}`}>
              <CategoryIcon icon={row.icon} color={row.color} size={34} />
              <span className="row-main">
                <span className="row-title truncate" style={{ display: 'block' }}>{row.payee}</span>
                <span className="row-meta truncate" style={{ display: 'block' }}>{row.category}</span>
              </span>
              <MoneyDisplay amount={-row.amount} />
            </div>
          ))}
        </div>
      </div>
      {step < 2 && <div className="demo-key" data-pressed={step === 1 || undefined}><b>N</b> adds a transaction from any page</div>}
      {step >= 2 && step < 7 && (
        <div className="demo-dialog">
          <h3>Add transaction</h3>
          <div className="input-money input-money-lg"><span>₹</span><span className="demo-amount num">{amount}{step === 2 && <i className="demo-caret" />}</span></div>
          <div className="small muted num" style={{ minHeight: '1.3em' }}>{amount === '240+210' && '= ₹450'}</div>
          <div className="form-row">
            <div className="form-group"><span className="form-label">Paid to</span><div className="form-input">{payee}{step === 3 && <i className="demo-caret" />}</div></div>
            <div className="form-group"><span className="form-label">Category</span><div className="form-input">{step >= 4 && <span className="demo-in cluster" style={{ flexWrap: 'nowrap' }}><span className="truncate">{ADDED.category}</span></span>}</div></div>
          </div>
          <div style={{ alignSelf: 'flex-end' }}><span className="btn-primary" data-at="save" data-pressed={step === 6 || undefined}>Save expense</span></div>
        </div>
      )}
      {done && <DemoToast>Expense of {formatMoney(ADDED.amount)} saved</DemoToast>}
    </>
  );
};

const addCursor = (step: number) => (step === 5 || step === 6 ? 'save' : null);

/* ---------- Scene 3: a question answered with exact figures ---------- */

const QUESTION = 'How much did I spend on food last month?';
const FOOD = withBars([
  { label: 'Groceries', amount: 641200 },
  { label: 'Restaurants', amount: 318000 },
  { label: 'Food Delivery', amount: 194650 },
]);
const FOOD_TOTAL = FOOD.reduce((sum, row) => sum + row.amount, 0);
const ANSWER: AnswerView = {
  title: 'Spent on Food & Dining',
  period: 'Last month (Nov 2026)',
  amount: FOOD_TOTAL,
  currency: 'INR',
  sections: [{ rows: FOOD }],
};
const ASK_STEPS = [700, 2500, 500, 900, 3600] as const;

const AskScene: React.FC<SceneProps> = ({ step, running }) => {
  const typed = useTyped(QUESTION, step >= 1, running, 46);
  return (
    <div className="panel demo-panel">
      <h3>Ask a question</h3>
      <div className="cluster" style={{ flexWrap: 'nowrap' }}>
        <div className="form-input demo-question" style={{ flex: 1, minWidth: 0 }}>{typed}{step <= 1 && <i className="demo-caret" />}</div>
        <span className="btn-primary" data-at="ask" data-pressed={step === 2 || undefined}>Ask</span>
      </div>
      {step === 3 && <p className="muted demo-in">Looking through your records…</p>}
      {step >= 4 && <div className="demo-in demo-answer"><RollContext value={true}><AnswerCard view={ANSWER} /></RollContext></div>}
    </div>
  );
};

const askCursor = (step: number) => (step === 2 ? 'ask' : null);

/* ---------- Scene 4: a budget is passed ---------- */

const TODAY_SHARE = 63;
const BUDGETS = [
  { name: 'Food & Dining', icon: 'utensils', color: '#EF4444', limit: 1500000, spent: [702000, 702000, 702000] },
  { name: 'Shopping & Electronics', icon: 'shopping-bag', color: '#EC4899', limit: 1000000, spent: [540000, 780000, 1085000] },
  { name: 'Transportation', icon: 'car', color: '#F59E0B', limit: 500000, spent: [246000, 246000, 246000] },
];
const BUDGET_STEPS = [1900, 2100, 3600] as const;

const BudgetScene: React.FC<SceneProps> = ({ step }) => (
  <>
    <div className="panel demo-panel demo-flush">
      <div className="spread demo-pad"><h3>By category</h3><span className="legend"><span><span className="today-key" /> Today</span></span></div>
      <div className="rows">
        {BUDGETS.map(budget => {
          const spent = budget.spent[step] ?? budget.spent[2];
          const percent = Math.round((spent * 100) / budget.limit);
          const over = spent > budget.limit;
          return (
            <div key={budget.name} className="row budget-row">
              <CategoryIcon icon={budget.icon} color={budget.color} size={40} />
              <div className="row-main">
                <div className="spread">
                  <span className="row-title truncate">{budget.name}</span>
                  <span className={`num strong ${over ? 'negative' : ''}`}>{formatWhole(Math.abs(budget.limit - spent))} {over ? 'over' : 'left'}</span>
                </div>
                <div style={{ margin: '0.5rem 0 0.375rem' }}><Meter percent={percent} marker={TODAY_SHARE} tone={over ? 'danger' : percent > TODAY_SHARE ? 'warning' : 'default'} label={budget.name} /></div>
                <div className="row-meta num">{over ? 'Limit passed' : percent > TODAY_SHARE ? 'Ahead of pace' : `${formatWhole(spent)} of ${formatWhole(budget.limit)}`}</div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
    {step >= 1 && <DemoToast key={step}>Expense of {formatWhole(BUDGETS[1].spent[step] - BUDGETS[1].spent[step - 1])} saved</DemoToast>}
  </>
);

/* ---------- The player ---------- */

const DemoToast: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="toast demo-toast"><CheckCircle2 size={18} /><div>{children}</div></div>
);

const SCENES = [
  { id: 'import', label: 'Import a statement', page: 'Assistant', durations: IMPORT_STEPS, Scene: ImportScene, cursor: importCursor, about: 'A PDF bank statement is chosen and read row by row. It adds up, so its five transactions are posted.' },
  { id: 'add', label: 'Add an expense', page: 'Transactions', durations: ADD_STEPS, Scene: AddScene, cursor: addCursor, about: 'N opens the form. 240 + 210 is typed as the amount, the payee fills in the category, and the month’s total goes up.' },
  { id: 'ask', label: 'Ask a question', page: 'Assistant', durations: ASK_STEPS, Scene: AskScene, cursor: askCursor, about: 'A question about food spending last month is answered with a total and the categories behind it.' },
  { id: 'budget', label: 'Keep to a budget', page: 'Budgets', durations: BUDGET_STEPS, Scene: BudgetScene, cursor: () => null, about: 'As expenses are saved, the shopping budget goes ahead of pace and then over its limit.' },
] as const;

const PAGES = [
  { label: 'Overview', icon: LayoutDashboard },
  { label: 'Transactions', icon: ArrowLeftRight },
  { label: 'Accounts', icon: Landmark },
  { label: 'Budgets', icon: PieChart },
  { label: 'Goals', icon: Target },
  { label: 'Reports', icon: BarChart3 },
  { label: 'Assistant', icon: MessageSquareText },
];

/** Whether the demos on the page may play. One pause button stops them all. */
export function usePlaying() {
  // The landing page is first drawn in the browser, after the session check, so the preference is known
  const [playing, setPlaying] = useState(() => !prefersReducedMotion());
  return [playing, setPlaying] as const;
}

export const PlayButton: React.FC<{ playing: boolean; onChange: (playing: boolean) => void; className?: string }> = ({ playing, onChange, className = '' }) => (
  <button type="button" className={`play-button ${className}`} onClick={() => onChange(!playing)}>
    {playing ? <Pause size={16} aria-hidden /> : <Play size={16} aria-hidden />} {playing ? 'Pause' : 'Play'}
  </button>
);

export const DemoPlayer: React.FC<{ playing: boolean; onPlaying: (playing: boolean) => void }> = ({ playing, onPlaying }) => {
  const [index, setIndex] = useState(0);
  // Counts up when a scene is picked again, so that it starts over
  const [run, setRun] = useState(0);
  const { ref, visible } = useOnScreen<HTMLDivElement>(0.25);
  const { box, style } = useSlider<HTMLDivElement>('span[data-current]', SCENES[index].page);
  const progress = useRef<HTMLSpanElement>(null);
  const scene = SCENES[index];

  const onProgress = useCallback((share: number) => progress.current?.style.setProperty('transform', `scaleX(${share})`), []);
  const onEnd = useCallback(() => setIndex(current => (current + 1) % SCENES.length), []);

  return (
    <div ref={ref} className="player">
      <div className="player-tabs">
        {SCENES.map((item, i) => (
          <button key={item.id} type="button" aria-pressed={i === index} onClick={() => { setIndex(i); setRun(run + 1); }}>
            {item.label}
            <span className="player-track">{i === index && <span key={`${index}-${run}`} ref={progress} style={playing ? undefined : { transform: 'scaleX(1)' }} />}</span>
          </button>
        ))}
        <PlayButton playing={playing} onChange={onPlaying} />
      </div>
      <div className="player-window" role="img" aria-label={`Demonstration with sample figures. ${scene.about}`}>
        <div className="player-app" aria-hidden inert>
          <div ref={box} className={`player-nav ${style ? 'has-thumb' : ''}`}>
            <span className="brand"><BrandMark /> Bagstack</span>
            {style && <span className="thumb" style={style} />}
            {PAGES.map(({ label, icon: Icon }) => <span key={label} className="nav-link" data-current={label === scene.page || undefined}><Icon size={18} /> {label}</span>)}
          </div>
          <div className="player-main">
            <div className="spread player-top"><b>{scene.page}</b><span className="btn-primary btn-sm"><Plus size={15} /> Add transaction</span></div>
            <SceneStage key={`${scene.id}-${run}`} scene={scene} playing={playing} running={playing && visible} onEnd={onEnd} onProgress={onProgress} />
          </div>
        </div>
      </div>
    </div>
  );
};

const SceneStage: React.FC<{ scene: (typeof SCENES)[number]; playing: boolean; running: boolean; onEnd: () => void; onProgress: (share: number) => void }> = ({ scene, playing, running, onEnd, onProgress }) => {
  const timed = useTimeline(scene.durations, running, { onEnd, onProgress });
  // A scene opened while paused, or with reduced motion, shows how it ends
  const [still] = useState(!playing);
  const [started, setStarted] = useState(false);
  if (running && !started) setStarted(true);
  const ended = still && !started;
  const step = ended ? scene.durations.length - 1 : timed;
  const stage = useRef<HTMLDivElement>(null);
  const { Scene } = scene;
  return (
    <div ref={stage} className="stage">
      <Scene step={step} running={running || ended} />
      <DemoCursor stage={stage} target={ended ? null : scene.cursor(step)} />
    </div>
  );
};

/** A pointer that moves to the part marked `data-at`, wherever the layout has put it. */
const DemoCursor: React.FC<{ stage: React.RefObject<HTMLDivElement | null>; target: string | null }> = ({ stage, target }) => {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  useLayoutEffect(() => {
    const place = () => {
      const item = target && stage.current?.querySelector(`[data-at="${target}"]`);
      if (!item || !stage.current) return;
      const from = stage.current.getBoundingClientRect();
      const box = item.getBoundingClientRect();
      setAt({ x: box.left - from.left + Math.min(box.width * 0.6, 150), y: box.top - from.top + box.height * 0.6 });
    };
    place();
    // Once more when what it points at has finished moving in
    const timer = setTimeout(place, 340);
    return () => clearTimeout(timer);
  }, [stage, target]);
  return (
    <svg className="demo-cursor" data-shown={(target && at) || undefined} width="26" height="26" viewBox="0 0 24 24" style={at ? { transform: `translate(${at.x}px, ${at.y}px)` } : undefined}>
      <path d="M4 2.5 19.5 12l-7 1.6L9 20.5z" fill="var(--on-signal)" stroke="#fff" strokeWidth="1.6" strokeLinejoin="round" />
    </svg>
  );
};

/* ---------- Small loops for what the app keeps track of ---------- */

const FLOW = [{ name: 'Money in', color: 'var(--chart-2)' }, { name: 'Money out', color: 'var(--chart-1)' }];
const MONTHS: Array<[string, number, number]> = [
  ['Jun', 8500000, 5720000], ['Jul', 8500000, 6140000], ['Aug', 9250000, 5480000], ['Sep', 8500000, 7310000], ['Oct', 8500000, 6630000], ['Nov', 8500000, 5264000],
];
const MONTH_STEPS = [2200, 2200, 2200, 2200] as const;
const MONTH_ORDER = [5, 2, 3, 4];

/** The chart picks a month and the figures above follow. Visitors can pick one themselves. */
export const MonthLoop: React.FC<{ playing: boolean }> = ({ playing }) => {
  const { ref, visible } = useOnScreen<HTMLDivElement>();
  const [own, setOwn] = useState<string | null>(null);
  const step = useTimeline(MONTH_STEPS, playing && visible && !own);
  const month = own ?? MONTHS[MONTH_ORDER[step]][0];
  const [, income, expense] = MONTHS.find(([name]) => name === month)!;
  return (
    <div ref={ref}>
      <RollContext value={true}>
        <dl className="figures">
          <div className="figure"><dt>Money in</dt><dd><MoneyDisplay amount={income} whole tone="flow" /></dd></div>
          <div className="figure"><dt>Money out</dt><dd><MoneyDisplay amount={expense} whole /></dd></div>
          <div className="figure"><dt>Kept</dt><dd><MoneyDisplay amount={income - expense} whole /></dd></div>
        </dl>
      </RollContext>
      <BarChart
        label="Money in and out by month, sample figures. Pick a month to see it"
        series={FLOW}
        height={190}
        selected={month}
        onSelect={setOwn}
        points={MONTHS.map(([name, inward, outward]) => ({ key: name, label: name, title: name, values: [inward, outward], note: { label: 'Kept', value: inward - outward } }))}
      />
    </div>
  );
};

const GOAL_TARGET = 15000000;
const GOAL_SAVED = [6000000, 9000000, 12000000, 15000000];
const GOAL_STEPS = [1500, 1500, 1500, 2600] as const;

export const GoalLoop: React.FC<{ playing: boolean }> = ({ playing }) => {
  const { ref, visible } = useOnScreen<HTMLDivElement>();
  const step = useTimeline(GOAL_STEPS, playing && visible);
  const percent = Math.round((GOAL_SAVED[step] * 100) / GOAL_TARGET);
  return (
    <div ref={ref} className={`goal-tile ${percent >= 100 ? 'is-reached' : ''}`} role="img" aria-label="A savings goal filling up as money is added, sample figures" style={{ '--fill': `${percent}%` } as React.CSSProperties}>
      <div className="goal-level" />
      <h3>Goals that fill as you save</h3>
      <p className="secondary">A contribution comes out of the account you choose, so your balances stay right.</p>
      <div className="goal-percent num"><Rolling text={`${percent}%`} /></div>
      <div className="num"><span className="strong">{formatWhole(GOAL_SAVED[step])}</span> <span className="secondary">of {formatWhole(GOAL_TARGET)} for a trip</span></div>
    </div>
  );
};

const LOAN_MONTHS = 36;
const LOAN_EMI = 1450000;
const LOAN_STEPS = [900, 900, 900, 900, 900, 1700] as const;

/** An interest-free EMI, so that what is left is simply the instalments not paid yet. */
export const LoanLoop: React.FC<{ playing: boolean }> = ({ playing }) => {
  const { ref, visible } = useOnScreen<HTMLDivElement>();
  const step = useTimeline(LOAN_STEPS, playing && visible);
  const paid = 14 + step;
  return (
    <div ref={ref} role="img" aria-label="Instalments being paid off one by one, sample figures">
      <div className="spread" style={{ alignItems: 'baseline', marginBottom: '0.75rem', flexWrap: 'wrap' }}>
        <span className="loop-figure"><RollContext value={true}><MoneyDisplay amount={(LOAN_MONTHS - paid) * LOAN_EMI} whole /></RollContext> <span>left</span></span>
        <span className="num">{paid} of {LOAN_MONTHS} paid</span>
      </div>
      <div className="instalments">
        {Array.from({ length: LOAN_MONTHS }, (_, index) => <i key={index} className={index < paid ? 'is-paid' : index === paid ? 'is-next' : ''} style={{ '--i': index } as React.CSSProperties} />)}
      </div>
    </div>
  );
};

const BILLS = [
  { name: 'Phone bill', day: 2, amount: 59900 },
  { name: 'House rent', day: 5, amount: 2400000 },
  { name: 'Music', day: 9, amount: 17900 },
  { name: 'Broadband', day: 12, amount: 94300 },
];
const BILL_STEPS = [1300, 1300, 1300, 1300, 2200] as const;

export const BillsLoop: React.FC<{ playing: boolean }> = ({ playing }) => {
  const { ref, visible } = useOnScreen<HTMLDivElement>();
  const step = useTimeline(BILL_STEPS, playing && visible);
  return (
    <div ref={ref} className="bills" role="img" aria-label="Bills being marked as paid as their dates come, sample figures">
      {BILLS.map((bill, index) => (
        <div key={bill.name} className="bill" data-paid={index < step || undefined}>
          <span className={`date-tile ${index === step ? 'date-tile-due' : ''}`}><span>Dec</span><b>{bill.day}</b></span>
          <span className="row-main"><span className="row-title truncate" style={{ display: 'block' }}>{bill.name}</span><span className="row-meta">{index < step ? 'Paid' : index === step ? 'Today' : `In ${bill.day - (BILLS[step]?.day ?? 0)} days`}</span></span>
          <span className="num strong">{formatWhole(bill.amount)}</span>
          <CheckCircle2 size={20} className="bill-check" />
        </div>
      ))}
    </div>
  );
};
