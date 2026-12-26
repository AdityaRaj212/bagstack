import { describe, it, expect } from 'vitest';
import basic from './eval/nl/questions.json';
import hard from './eval/nl/questions-hard.json';
import fresh from './eval/nl/questions-new.json';
import ledger from './eval/nl/ledger.json';
import { score } from './eval/compare-models';
import { buildHardQuestions, buildNewQuestions, type LedgerTxn, type NlQuestion } from './eval/generate-fixtures';
import { buildQuestionDb } from './eval/run-eval';
import { SpendGuard } from './eval/spend-guard';

describe('SpendGuard', () => {
  it('counts calls in flight, so parallel calls cannot cross the cap together', () => {
    const g = new SpendGuard(100);
    expect(g.reserve(60)).toBe(true);
    expect(g.reserve(60)).toBe(false);
    g.settle(60, 10);
    expect(g.reserve(60)).toBe(true);
    g.settle(60, undefined); // unknown cost counts as the worst case
    expect(g.spentMicroUsd).toBe(70);
    expect(g.reserve(31)).toBe(false);
  });

  it('halts once a call costs more than its worst case', () => {
    const g = new SpendGuard(1000);
    g.reserve(10);
    g.settle(10, 11);
    expect(g.isHalted).toBe(true);
    expect(g.reserve(1)).toBe(false);
  });

  it('refuses a missing or fractional cap', () => {
    for (const cap of [0, -1, NaN, 1.5]) expect(() => new SpendGuard(cap)).toThrow();
  });
});

describe('hard question set', () => {
  const questions = hard as unknown as NlQuestion[];
  const db = buildQuestionDb();
  const find = (text: string) => [...(basic as unknown as NlQuestion[]), ...questions].find(q => q.question.includes(text))!;
  const period = (start: string, end: string) => ({ preset: 'custom', start_date: start, end_date: end });

  it('matches the generator', () => {
    const plain = (list: NlQuestion[]) => JSON.parse(JSON.stringify(list));
    expect(questions).toEqual(plain(buildHardQuestions(ledger.transactions as LedgerTxn[])));
    expect(fresh).toEqual(plain(buildNewQuestions(ledger.transactions as LedgerTxn[])));
  });

  it('runs on a ledger where a wrong month, list or category changes the answer', async () => {
    const txns = ledger.transactions as LedgerTxn[];
    const months = [...new Set(txns.map(t => t.date.slice(0, 7)))];
    expect(months).toHaveLength(18);
    for (const type of ['income', 'expense']) {
      const totals = months.map(m => txns.filter(t => t.type === type && t.date.startsWith(m)).reduce((a, t) => a + t.amount, 0));
      expect(new Set(totals).size).toBe(18);
    }
    // No tie at the cut-off of "my last 5 transactions"
    const recent = txns.filter(t => t.type !== 'transfer').map(t => t.date).sort().reverse();
    expect(recent[4]).not.toBe(recent[5]);

    const last5 = find('last 5 transactions');
    const all = { preset: 'all_time', start_date: null, end_date: null };
    const list = (direction: string | null, category: string | null = null) => ({ name: 'list_transactions', input: { period: all, category, merchants: null, direction, limit: 5 } });
    expect(await score(last5, list(null), db)).toBe('correct');
    expect(await score(last5, list('debit'), db)).toBe('wrong_answer');
    expect(await score(last5, list(null, 'Rent'), db)).toBe('wrong_answer');
  });

  it('accepts a right answer however it was reached, and rejects near misses', async () => {
    const gym = find('gym');
    const year = { preset: 'this_year', start_date: null, end_date: null };
    expect(await score(gym, { name: 'total_spending', input: { period: year, category: 'Gym & Fitness', merchants: null } }, db)).toBe('correct');
    expect(await score(gym, { name: 'total_spending', input: { period: year, category: null, merchants: ['Cult'] } }, db)).toBe('correct');
    expect(await score(gym, { name: 'total_spending', input: { period: year, category: null, merchants: ['gym'] } }, db)).toBe('wrong_answer');
    expect(await score(gym, { name: 'total_spending', input: { period: year, category: 'Gym', merchants: null } }, db)).toBe('invalid_args');
    expect(await score(gym, null, db)).toBe('declined');
  });

  it('can answer the savings and multi-merchant questions that round 1 had no query for', async () => {
    const all = [...questions, ...(fresh as unknown as NlQuestion[])];
    const by = (text: string) => all.find(q => q.question.includes(text))!;
    const month = (preset: string) => ({ preset, start_date: null, end_date: null });
    expect(await score(by('How much did I save last month'), { name: 'net_savings', input: { period: month('last_month') } }, db)).toBe('correct');
    expect(await score(by('How much did I save last month'), { name: 'net_savings', input: { period: month('this_month') } }, db)).toBe('wrong_answer');
    const both = { period: period('2026-02-01', '2026-02-28'), category: null, merchants: ['Swiggy', 'Zomato'] };
    expect(await score(by('Swiggy and Zomato'), { name: 'total_spending', input: both }, db)).toBe('correct');
    const listed = { period: period('2026-03-01', '2026-03-31'), category: null, merchants: ['Apollo', 'Cult'], direction: null, limit: null };
    expect(await score(by('Apollo Pharmacy and Cult Fit'), { name: 'list_transactions', input: listed }, db)).toBe('correct');
  });

  it('separates the right rows in another form from a wrong figure', async () => {
    const metro = find('metro rides');
    const june = { preset: 'this_month', start_date: null, end_date: null };
    const listed = (category: string) => ({ name: 'list_transactions', input: { period: june, category, merchants: null, direction: null, limit: null } });
    expect(await score(metro, listed('Public Transit'), db)).toBe('other_form');
    expect(await score(metro, listed('Rent'), db)).toBe('wrong_answer');
  });

  it('checks the period of rankings, where rent tops every month', async () => {
    const rank = find('Rank the merchants');
    expect(await score(rank, { name: 'top_merchants', input: { period: period('2026-03-01', '2026-03-31'), limit: null } }, db)).toBe('correct');
    expect(await score(rank, { name: 'top_merchants', input: { period: period('2026-04-01', '2026-04-30'), limit: null } }, db)).toBe('wrong_answer');
  });

  it('accepts comparisons in either order and requires declining what no tool answers', async () => {
    const food = find('Did food cost me more');
    const [a, b] = [period('2026-04-01', '2026-04-30'), period('2026-05-01', '2026-05-31')];
    expect(await score(food, { name: 'compare_spending', input: { period_a: a, period_b: b, category: 'Food & Dining' } }, db)).toBe('correct');
    expect(await score(food, { name: 'compare_spending', input: { period_a: b, period_b: a, category: 'Food & Dining' } }, db)).toBe('correct');
    const forecast = find('What will my expenses be');
    expect(await score(forecast, null, db)).toBe('correct');
    expect(await score(forecast, { name: 'account_balances', input: {} }, db)).toBe('wrong_answer');
  });
});
