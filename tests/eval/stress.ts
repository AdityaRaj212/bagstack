/**
 * Stress test for the checks between a model and the ledger.
 *
 *   npm run eval:stress                 # 50,000 documents with mistakes, 10,000 without
 *   npm run eval:stress -- --docs 5000 --seed 7 --examples --no-save
 *
 * Makes up statements and receipts, damages what "the model" read with one to three random mistakes,
 * and sends the result through the real import service and into a real (in-memory) ledger. Then it
 * compares the ledger with the truth. No model is called: this measures the checks, not how well a
 * model reads. The same seed always gives the same documents.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { initSchema, seedDefaultCategories } from '../../src/lib/db';
import { FinanceService } from '../../src/lib/finance-service';
import { AiImportService } from '../../src/lib/ai/import-service';
import { OfflineProvider } from '../../src/lib/ai/offline-provider';
import type { DocumentReader, ImportSource } from '../../src/lib/ai/document-reader';
import type { Extraction, ExtractedRow } from '../../src/lib/ai/schemas';
import { minorToDecimalString as plain } from '../../src/lib/ai/validation';

const TODAY = '2026-06-15';
const USER = 'stress';

// --- made-up documents ---------------------------------------------------------------

/** What a document prints for its rows to be checked against. */
export const KINDS = ['bank_running_balance', 'bank_totals_only', 'card_exact_total', 'card_rounded_total', 'receipt'] as const;
export type Kind = (typeof KINDS)[number];
/** With the text at hand, every amount and date can also be looked up in it. A picture has no text. */
export const SOURCES = ['text', 'picture'] as const;
type Source = (typeof SOURCES)[number];

const MERCHANTS = ['SWIGGY', 'BIGBASKET', 'UBER INDIA', 'NETFLIX', 'APOLLO PHARMACY', 'SAMPLE RENT', 'ACME SALARY', 'IRCTC', 'BHARAT PETROLEUM', 'DMART', 'AMAZON', 'ZEPTO'];

function randomness(seed: number) {
  let state = (seed * 2654435761) >>> 0;
  const next = () => {
    // mulberry32
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const between = (from: number, to: number) => from + Math.floor(next() * (to - from + 1));
  return { next, between, pick: <T>(from: readonly T[]): T => from[between(0, from.length - 1)] };
}
type Random = ReturnType<typeof randomness>;

const addDays = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const toPaise = (amount: string) => Number(amount.replace('.', ''));
const printed = (iso: string) => iso.split('-').reverse().join('/');

export interface Document { kind: Kind; source: Source; truth: Extraction; text: string }

export function makeDocument(seed: number): Document {
  const r = randomness(seed);
  const kind = KINDS[seed % KINDS.length];
  const source = SOURCES[Math.floor(seed / KINDS.length) % SOURCES.length];
  const [receipt, card, rounded] = [kind.startsWith('receipt'), kind.startsWith('card'), kind.includes('rounded')];
  // Most payments in India are whole rupees
  const amount = (most: number) => r.between(1, most) * 100 + (r.next() < 0.6 ? 0 : r.between(1, 99));
  const total = (exact: number) => (rounded ? Math.round(exact / 100) * 100 : exact);

  let date = addDays('2026-04-01', r.between(0, 20));
  const start = date;
  const opening = card ? r.between(0, 40_000) * 100 : r.between(10_000, 200_000) * 100 + r.between(0, 99);
  let balance = opening;
  const rows: ExtractedRow[] = Array.from({ length: receipt ? 1 : r.between(5, 40) }, () => {
    date = addDays(date, r.pick([0, 0, 1, 1, 2]));
    const paise = amount(r.pick([500, 5_000, 40_000]));
    const direction = !receipt && r.next() < 0.2 ? 'credit' : 'debit';
    balance += (direction === 'credit') === card ? -paise : paise; // a debit raises what is owed on a card, and lowers a bank balance
    return { date, amount: plain(paise), merchant: r.pick(MERCHANTS), direction, balance_after: kind === 'bank_running_balance' ? plain(balance) : null };
  });
  const withPeriod = !receipt && r.next() < 0.5;
  const truth: Extraction = {
    document_type: receipt ? 'receipt' : 'statement', currency: 'INR',
    period_start: withPeriod ? start : null, period_end: withPeriod ? date : null,
    opening_balance: receipt ? null : plain(opening), closing_balance: receipt ? null : plain(total(balance)),
    stated_total: receipt ? rows[0].amount : null,
    rows,
  };
  const text = [
    ...(withPeriod ? [`Period ${printed(start)} to ${printed(date)}`] : []),
    `Opening ${truth.opening_balance ?? ''}`,
    ...rows.map(row => `${printed(row.date)}  ${row.merchant}  ${row.amount} ${row.direction === 'debit' ? 'Dr' : 'Cr'}  ${row.balance_after ?? ''}`),
    `Closing ${truth.closing_balance ?? ''} Total ${truth.stated_total ?? ''}`,
  ].join('\n');
  return { kind, source, truth, text };
}

// --- mistakes a model could make ------------------------------------------------------

type Damage = (ex: Extraction, r: Random) => void;
const anyRow = (ex: Extraction, r: Random) => ex.rows[r.between(0, ex.rows.length - 1)];
const changeDigit = (amount: string, at: number, r: Random) => `${amount.slice(0, at)}${(Number(amount[at]) + r.between(1, 9)) % 10}${amount.slice(at + 1)}`;

export const FAULTS: Record<string, Damage> = {
  decimal_shift: (ex, r) => { const row = anyRow(ex, r); row.amount = plain(r.pick([toPaise(row.amount) * 10, Math.max(1, Math.round(toPaise(row.amount) / 10))])); },
  wrong_rupee_digit: (ex, r) => { const row = anyRow(ex, r); row.amount = changeDigit(row.amount, r.between(0, row.amount.length - 4), r); },
  wrong_paise_digit: (ex, r) => { const row = anyRow(ex, r); row.amount = changeDigit(row.amount, row.amount.length - r.between(1, 2), r); },
  transposed_digits: (ex, r) => { const row = anyRow(ex, r); const [w, f] = row.amount.split('.'); if (w.length > 1) { const i = r.between(0, w.length - 2); row.amount = `${w.slice(0, i)}${w[i + 1]}${w[i]}${w.slice(i + 2)}.${f}`; } },
  flipped_direction: (ex, r) => { const row = anyRow(ex, r); row.direction = row.direction === 'debit' ? 'credit' : 'debit'; },
  all_directions_flipped: ex => { for (const row of ex.rows) row.direction = row.direction === 'debit' ? 'credit' : 'debit'; },
  dropped_row: (ex, r) => { if (ex.rows.length > 1) ex.rows.splice(r.between(0, ex.rows.length - 1), 1); },
  dropped_page: (ex, r) => { if (ex.rows.length > 4) ex.rows.splice(r.between(0, ex.rows.length - 4), 3); },
  repeated_row: (ex, r) => { const i = r.between(0, ex.rows.length - 1); ex.rows.splice(i, 0, { ...ex.rows[i] }); },
  invented_row: (ex, r) => { const row = anyRow(ex, r); ex.rows.splice(ex.rows.indexOf(row), 0, { date: row.date, amount: plain(r.between(100, 500_000)), merchant: 'CASHBACK BONUS', direction: r.pick(['debit', 'credit'] as const), balance_after: null }); },
  swapped_amounts: (ex, r) => { const [a, b] = [anyRow(ex, r), anyRow(ex, r)]; [a.amount, b.amount] = [b.amount, a.amount]; },
  misread_balance: (ex, r) => { const row = anyRow(ex, r); if (row.balance_after) row.balance_after = changeDigit(row.balance_after, row.balance_after.length - 4, r); },
  misread_total: (ex, r) => { const key = ex.stated_total ? 'stated_total' : 'closing_balance'; const value = ex[key]; if (value) ex[key] = changeDigit(value, value.length - 4, r); },
  day_month_swapped: (ex, r) => { const row = anyRow(ex, r); const [y, m, d] = row.date.split('-'); if (Number(d) <= 12) row.date = `${y}-${d}-${m}`; },
  wrong_day: (ex, r) => { const row = anyRow(ex, r); row.date = addDays(row.date, r.pick([-10, -3, -1, 1, 3, 10])); },
};
const FAULT_NAMES = Object.keys(FAULTS);

// --- scoring ---------------------------------------------------------------------------

export interface Tally {
  documents: number;
  faults: number;
  /** Postings, by what is wrong with them. */
  posted: number;
  /** The amount or direction is on no row of the document: off by a rupee or more, or by paise only. */
  wrongAmount: number;
  wrongPaise: number;
  /** The amount and direction are right, but with the date or merchant of another row. */
  wrongDetails: number;
  /** Rows of an accepted document that the model lost, so that the user is told nothing is missing. */
  silentlyMissing: number;
}
const emptyTally = (): Tally => ({ documents: 0, faults: 0, posted: 0, wrongAmount: 0, wrongPaise: 0, wrongDetails: 0, silentlyMissing: 0 });
export interface StressResult {
  byKind: Record<string, Tally>;
  /** For documents with a single mistake: how often each mistake got into the ledger. */
  byFault: Record<string, { documents: number; escaped: number }>;
  clean: { documents: number; rows: number; posted: number; wrong: number };
  examples: string[];
}

interface Posting { date: string; amount: number; direction: string; merchant: string }
const toPosting = (row: ExtractedRow): Posting => ({ date: row.date, amount: toPaise(row.amount), direction: row.direction, merchant: row.merchant });
/** Pairs off postings with rows of the document that they agree with, and returns what is left of both. */
function pairOff(postings: Posting[], rows: Posting[], agree: (a: Posting, b: Posting) => boolean): [Posting[], Posting[]] {
  const left = [...rows];
  const unmatched = postings.filter(p => {
    const i = left.findIndex(row => agree(p, row));
    if (i >= 0) left.splice(i, 1);
    return i < 0;
  });
  return [unmatched, left];
}

function newLedger() {
  const db = new DatabaseSync(':memory:');
  initSchema(db);
  db.prepare('INSERT INTO users (id, email, name) VALUES (?, ?, ?)').run(USER, 'stress@bagstack.local', 'Stress');
  seedDefaultCategories(db, USER);
  return { db, finance: new FinanceService(db) };
}

/** Documents `from` up to `to`. Damaged ones get one to three mistakes. */
export async function runStress(from: number, to: number, damaged: boolean): Promise<StressResult> {
  const result: StressResult = { byKind: {}, byFault: {}, clean: { documents: 0, rows: 0, posted: 0, wrong: 0 }, examples: [] };
  let ledger = newLedger();
  for (let seed = from; seed < to; seed++) {
    if ((seed - from) % 100 === 99) ledger = newLedger(); // keeps the ledger small, so that it stays fast
    const { db, finance } = ledger;
    const doc = makeDocument(seed);
    const r = randomness(seed + 1_000_000_007);
    const read = structuredClone(doc.truth);
    const faults: string[] = [];
    // Some mistakes change nothing, such as 03/03 with day and month swapped. Those don't count
    for (const wanted = damaged ? r.between(1, 3) : 0; faults.length < wanted; ) {
      const [name, before] = [r.pick(FAULT_NAMES), JSON.stringify(read)];
      FAULTS[name](read, r);
      if (JSON.stringify(read) !== before) faults.push(name);
    }

    const isCard = doc.kind.startsWith('card');
    // Enough for any receipt: one the account can't pay is refused, which is not what is measured
    const account = finance.createAccount({ userId: USER, name: `A${seed}`, type: isCard ? 'credit_card' : 'savings', openingBalance: isCard ? 0 : 1_000_000_000 })!;
    const reader: DocumentReader = { read: async () => ({ extraction: read, provider: 'simulated', model: 'simulated' }) };
    const source: ImportSource = doc.source === 'text' ? { format: 'text', text: doc.text } : { format: 'image', base64: '', mediaType: 'image/jpeg' };
    const service = new AiImportService(new OfflineProvider(), db, () => new Date(`${TODAY}T12:00:00`), reader);
    const batch = await service.extract(USER, { accountId: account.id, kind: doc.truth.document_type, source });
    // The user posts whatever the app says has passed every check, without looking
    service.confirm(USER, batch.id, batch.rows.filter(row => row.status === 'validated').map(row => row.id));

    const postings = (db.prepare('SELECT date, amount, type, merchant_name as merchant FROM transactions WHERE account_id = ?').all(account.id) as unknown as Array<Posting & { type: string }>)
      .map(({ type, ...t }) => ({ ...t, direction: type === 'income' ? 'credit' : 'debit' }));
    const sameMoney = (a: Posting, b: Posting) => a.amount === b.amount && a.direction === b.direction;
    const [wrong, rest] = pairOff(postings, doc.truth.rows.map(toPosting), (a, b) => sameMoney(a, b) && a.date === b.date && a.merchant === b.merchant);
    const [wrongMoney, stillLeft] = pairOff(wrong, rest, sameMoney);
    const [wrongRupees] = pairOff(wrongMoney, stillLeft, (a, b) => a.direction === b.direction && Math.abs(a.amount - b.amount) < 100);

    if (!damaged) {
      result.clean.documents++;
      result.clean.rows += doc.truth.rows.length;
      result.clean.posted += postings.length;
      result.clean.wrong += wrong.length;
      continue;
    }
    const held = batch.rows.filter(row => row.status !== 'validated').length;
    const missing = held === 0 && postings.length > 0 ? Math.max(0, doc.truth.rows.length - postings.length) : 0;
    const tally = (result.byKind[`${doc.kind} / ${doc.source}`] ??= emptyTally());
    tally.documents++;
    tally.faults += faults.length;
    tally.posted += postings.length;
    tally.wrongAmount += wrongRupees.length;
    tally.wrongPaise += wrongMoney.length - wrongRupees.length;
    tally.wrongDetails += wrong.length - wrongMoney.length;
    tally.silentlyMissing += missing;
    const escaped = wrong.length + missing > 0;
    if (faults.length === 1) {
      const one = (result.byFault[faults[0]] ??= { documents: 0, escaped: 0 });
      one.documents++;
      if (escaped) one.escaped++;
    }
    if (escaped && (wrongRupees.length || result.examples.length < 40)) result.examples.push(`seed ${seed} ${doc.kind}/${doc.source} [${faults}] amount:${wrongRupees.length} paise:${wrongMoney.length - wrongRupees.length} details:${wrong.length - wrongMoney.length} missing:${missing}`);
  }
  return result;
}

export function merge(results: StressResult[]): StressResult {
  const add = <T extends object>(into: Record<string, T>, from: Record<string, T>) => {
    for (const [key, values] of Object.entries(from)) {
      const target = (into[key] ??= Object.fromEntries(Object.keys(values).map(k => [k, 0])) as T) as Record<string, number>;
      for (const [k, v] of Object.entries(values)) target[k] += v;
    }
  };
  const total: StressResult = { byKind: {}, byFault: {}, clean: { documents: 0, rows: 0, posted: 0, wrong: 0 }, examples: [] };
  for (const r of results) {
    add(total.byKind, r.byKind);
    add(total.byFault, r.byFault);
    add({ clean: total.clean }, { clean: r.clean });
    total.examples.push(...r.examples);
  }
  return total;
}

export function render(r: StressResult, seed: number): string {
  const kinds = Object.entries(r.byKind).sort(([a], [b]) => a.localeCompare(b));
  const sum = (key: keyof Tally) => kinds.reduce((n, [, t]) => n + t[key], 0);
  const n = (v: number) => v.toLocaleString('en-US');
  const table = (rows: string[][]) => [rows[0], rows[0].map(() => '---'), ...rows.slice(1)].map(row => `| ${row.join(' | ')} |`).join('\n');
  return [
    '# Stress test of the import checks\n',
    `Made-up documents, simulated reading mistakes, no model called. Seed ${seed}. Rerun with \`npm run eval:stress\`.\n`,
    table([
      ['', 'With mistakes', 'Without'],
      ['Documents', n(sum('documents')), n(r.clean.documents)],
      ['Mistakes injected', n(sum('faults')), '0'],
      ['Transactions posted', n(sum('posted')), `${n(r.clean.posted)} of ${n(r.clean.rows)}`],
      ['**Wrong amount or direction, by a rupee or more**', `**${n(sum('wrongAmount'))}**`, n(r.clean.wrong)],
      ['Wrong by paise only', n(sum('wrongPaise')), ''],
      ['Right amount, but with the wrong date or merchant', n(sum('wrongDetails')), ''],
      ['Lost without the user being told', n(sum('silentlyMissing')), ''],
    ]),
    '\n## By document\n',
    table([['Document / source', 'Documents', 'Mistakes', 'Posted', 'Wrong amount', 'Paise only', 'Date or merchant', 'Lost'], ...kinds.map(([k, t]) => [k, t.documents, t.faults, t.posted, t.wrongAmount, t.wrongPaise, t.wrongDetails, t.silentlyMissing].map(v => (typeof v === 'number' ? n(v) : v)))]),
    '\n## By mistake (documents with exactly one)\n',
    table([['Mistake', 'Documents', 'Got into the ledger'], ...Object.entries(r.byFault).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, n(v.documents), n(v.escaped)])]),
    '',
  ].join('\n');
}

// --- command line ------------------------------------------------------------------------

const file = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === file) {
  const arg = (name: string, fallback: number) => (process.argv.includes(name) ? Number(process.argv[process.argv.indexOf(name) + 1]) : fallback);
  if (process.argv.includes('--part')) {
    const damaged = process.argv.includes('--damaged');
    runStress(arg('--from', 0), arg('--to', 0), damaged).then(r => process.stdout.write(JSON.stringify(r)));
  } else {
    const [docs, seed] = [arg('--docs', 50_000), arg('--seed', 2)];
    const clean = Math.round(docs / 5);
    const workers = Math.max(1, Math.min(6, os.availableParallelism() - 2));
    const base = seed * 10_000_000;
    const parts = Array.from({ length: workers }, (_, i) => [
      { from: base + Math.floor((docs * i) / workers), to: base + Math.floor((docs * (i + 1)) / workers), damaged: true },
      { from: base + 5_000_000 + Math.floor((clean * i) / workers), to: base + 5_000_000 + Math.floor((clean * (i + 1)) / workers), damaged: false },
    ]);
    const run = (p: { from: number; to: number; damaged: boolean }) => new Promise<StressResult>((resolve, reject) => {
      const child = spawn(process.execPath, [...process.execArgv, file, '--part', '--from', String(p.from), '--to', String(p.to), ...(p.damaged ? ['--damaged'] : [])], { stdio: ['ignore', 'pipe', 'inherit'] });
      let out = '';
      child.stdout.on('data', chunk => (out += chunk));
      child.on('close', code => (code === 0 ? resolve(JSON.parse(out)) : reject(new Error(`A part failed with code ${code}`))));
    });
    Promise.all(parts.map(async pair => [await run(pair[0]), await run(pair[1])])).then(results => {
      const total = merge(results.flat());
      const report = render(total, seed);
      console.log(report);
      if (process.argv.includes('--examples')) console.log(total.examples.join('\n'));
      if (!process.argv.includes('--no-save')) fs.writeFileSync(path.join(path.dirname(file), 'results', 'stress.md'), report);
    });
  }
}
