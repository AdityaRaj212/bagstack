import { describe, it, expect, beforeEach, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { initSchema, seedDefaultCategories } from '../src/lib/db';
import { FinanceService } from '../src/lib/finance-service';
import { ResilientProvider, costMicroUsd, type UsageLogEntry } from '../src/lib/ai/resilient-provider';
import { ProviderError, type LlmProvider, type ProviderResult, type ToolCall } from '../src/lib/ai/provider';
import { askQuestion } from '../src/lib/ai/query-service';
import { QueryExecutor, resolvePeriod } from '../src/lib/ai/query-tools';

class FlakyProvider implements LlmProvider {
  readonly name = 'flaky';
  readonly model = 'claude-opus-5-5';
  readonly supportsBinaryInput = false;
  calls = 0;
  constructor(private failures: Array<ProviderError | 'hang'>) {}
  async generateStructured<T>(): Promise<ProviderResult<T>> {
    const f = this.failures[this.calls++];
    if (f === 'hang') return new Promise(() => {});
    if (f) throw f;
    return { data: { ok: true } as T, usage: { inputTokens: 1000, outputTokens: 200 }, model: this.model };
  }
  async chooseTool(): Promise<ProviderResult<ToolCall | null>> {
    return { data: null, usage: { inputTokens: 0, outputTokens: 0 }, model: this.model };
  }
}

const req = { task: 'extract' as const, system: '', content: [], schema: z.object({ ok: z.boolean() }) };
const noSleep = async () => {};

describe('ResilientProvider', () => {
  it('retries retryable failures and logs one usage row with cost', async () => {
    const logs: UsageLogEntry[] = [];
    const inner = new FlakyProvider([new ProviderError('429', true, 429), new ProviderError('503', true, 503)]);
    const p = new ResilientProvider(inner, { maxRetries: 2, sleep: noSleep, logger: e => logs.push(e), userId: 'u1' });
    await expect(p.generateStructured(req)).resolves.toMatchObject({ data: { ok: true } });
    expect(inner.calls).toBe(3);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ status: 'ok', attempts: 3, userId: 'u1', task: 'extract', costMicroUsd: 1000 * 4 + 200 * 20 });
  });

  it('does not retry non-retryable failures', async () => {
    const logs: UsageLogEntry[] = [];
    const inner = new FlakyProvider([new ProviderError('bad request', false, 400)]);
    const p = new ResilientProvider(inner, { maxRetries: 3, sleep: noSleep, logger: e => logs.push(e) });
    await expect(p.generateStructured(req)).rejects.toThrow('bad request');
    expect(inner.calls).toBe(1);
    expect(logs[0]).toMatchObject({ status: 'error', attempts: 1 });
  });

  it('times out a hung call and retries it', async () => {
    const inner = new FlakyProvider(['hang']);
    const p = new ResilientProvider(inner, { timeoutMs: 20, maxRetries: 1, sleep: noSleep });
    await expect(p.generateStructured(req)).resolves.toMatchObject({ data: { ok: true } });
    expect(inner.calls).toBe(2);
  });

  it('gives up while there is still time to tell the user why', async () => {
    const logs: UsageLogEntry[] = [];
    const inner = new FlakyProvider(['hang', 'hang', 'hang']);
    const p = new ResilientProvider(inner, { timeoutMs: 60, totalMs: { extract: 80 }, maxRetries: 2, baseBackoffMs: 1, logger: e => logs.push(e) });
    const started = Date.now();
    await expect(p.generateStructured(req)).rejects.toThrow(/Timed out/);
    expect(Date.now() - started).toBeLessThan(160); // three attempts would take 180
    expect(inner.calls).toBe(2);
    expect(logs[0]).toMatchObject({ status: 'error', attempts: 2 });
  });

  it('does not start a wait that would outlast the time left', async () => {
    const waits: number[] = [];
    const inner = new FlakyProvider([new ProviderError('quota', true, 429, 30_000)]);
    const p = new ResilientProvider(inner, { totalMs: { extract: 10_000 }, sleep: async ms => { waits.push(ms); } });
    await expect(p.generateStructured(req)).rejects.toThrow('quota');
    expect([inner.calls, waits]).toEqual([1, []]);
  });

  it('charges unknown models more than any listed one so the budget cannot be bypassed', () => {
    const usage = { inputTokens: 1000, outputTokens: 1000 };
    const unknown = costMicroUsd('vendor/some-unknown-model', usage);
    expect(unknown).toBeGreaterThan(costMicroUsd('claude-opus-5-6', usage));
    expect(costMicroUsd('offline', usage)).toBe(0);
  });

  it('uses the configured price for an unknown model only when both halves are valid', () => {
    const usage = { inputTokens: 1000, outputTokens: 1000 };
    const fallback = costMicroUsd('vendor/x', usage);
    try {
      vi.stubEnv('AI_PRICE_INPUT_MICRO_USD_PER_MTOK', '1000000');
      expect(costMicroUsd('vendor/x', usage)).toBe(fallback);
      vi.stubEnv('AI_PRICE_OUTPUT_MICRO_USD_PER_MTOK', '2000000');
      expect(costMicroUsd('vendor/x', usage)).toBe(3000);
      expect(costMicroUsd('claude-opus-5-6', usage)).toBe(24000); // the table wins
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

/** Lets a test decide exactly which tool call the "model" makes. */
class FixedToolProvider implements LlmProvider {
  readonly name = 'fixed';
  readonly model = 'fixed';
  readonly supportsBinaryInput = false;
  constructor(private call: ToolCall | null) {}
  async generateStructured<T>(): Promise<ProviderResult<T>> {
    throw new Error('not used');
  }
  async chooseTool(): Promise<ProviderResult<ToolCall | null>> {
    return { data: this.call, usage: { inputTokens: 0, outputTokens: 0 }, model: this.model };
  }
}

describe('NL query tools', () => {
  let db: DatabaseSync;
  const me = 'q_user';
  const other = 'q_other';
  const today = '2026-06-15';
  const lastMonth = { preset: 'last_month', start_date: null, end_date: null };

  beforeEach(() => {
    db = new DatabaseSync(':memory:');
    initSchema(db);
    const finance = new FinanceService(db);
    for (const id of [me, other]) {
      db.prepare('INSERT INTO users (id, email, name) VALUES (?, ?, ?)').run(id, `${id}@t.local`, id);
      seedDefaultCategories(db, id);
      const acc = finance.createAccount({ userId: id, name: 'Savings', type: 'savings', openingBalance: 0 })!;
      finance.createTransaction({ userId: id, accountId: acc.id, type: 'income', amount: 10000000, date: '2026-05-01', merchantName: 'Salary' });
      finance.createTransaction({ userId: id, accountId: acc.id, type: 'expense', amount: id === me ? 45000 : 9800000, date: '2026-05-10', merchantName: 'Swiggy', categoryId: 'cat-food-delivery' });
      finance.createTransaction({ userId: id, accountId: acc.id, type: 'expense', amount: 120000, date: '2026-05-12', merchantName: 'BigBasket', categoryId: 'cat-food-groceries' });
    }
  });

  const ask = (call: ToolCall | null, question = 'q') => askQuestion(new FixedToolProvider(call), db, me, question, today);

  it('includes subcategories and only the current profile in totals', async () => {
    const res = await ask({ name: 'total_spending', input: { period: lastMonth, category: 'Food & Dining', merchants: null } });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value).toBe(45000 + 120000);
      expect(res.answer).toContain('₹1,650');
    }
  });

  it('never exposes a userId argument to the model', () => {
    const tools = new QueryExecutor(db, me, today).toolDefinitions();
    expect(JSON.stringify(tools)).not.toMatch(/user_?id/i);
    for (const t of tools) expect(t.inputSchema.additionalProperties).toBe(false);
  });

  it('rejects categories outside the list, unknown tools and extra arguments', async () => {
    expect((await ask({ name: 'total_spending', input: { period: lastMonth, category: 'Crypto', merchants: null } })).ok).toBe(false);
    expect((await ask({ name: 'drop_table', input: {} })).ok).toBe(false);
    const extra = await ask({ name: 'account_balances', input: { user_id: other } });
    expect(extra.ok).toBe(false);
  });

  it('adds several merchants together without counting a transaction twice', async () => {
    const total = async (merchants: unknown) => {
      const res = await ask({ name: 'total_spending', input: { period: lastMonth, category: null, merchants } });
      return res.ok ? res.value : res.reason;
    };
    expect(await total(['Swiggy', 'BigBasket'])).toBe(45000 + 120000);
    expect(await total(['swig', 'Swiggy'])).toBe(45000);
    expect(await total(Array(11).fill('x'))).toMatch(/Too many merchants/);
    const listed = await ask({ name: 'list_transactions', input: { period: lastMonth, category: null, merchants: ['swiggy', 'bigbasket'], direction: null, limit: null } });
    expect(listed.ok && listed.value).toBe(2);
  });

  it('counts what is owed on cards and loans against the balance, like the dashboard', async () => {
    const finance = new FinanceService(db);
    finance.createAccount({ userId: me, name: 'Visa', type: 'credit_card', openingBalance: 300000 });
    finance.createAccount({ userId: me, name: 'Paid ahead', type: 'credit_card', openingBalance: -5000 });
    finance.createAccount({ userId: me, name: 'Car', type: 'loan', openingBalance: 700000 });
    finance.createAccount({ userId: me, name: 'Overdraft', type: 'current', openingBalance: -20000 });
    const inBank = 10000000 - 45000 - 120000;
    const res = await ask({ name: 'account_balances', input: {} });
    expect(res.ok && res.value).toBe(inBank + 5000 - 300000 - 700000 - 20000);
    expect(res.ok && res.value).toBe(finance.getDashboardMetrics(me).netWorth);
    expect(res.answer).toContain('Visa: ₹3,000 owed');
    expect(res.ok && res.view.note).toBe('What is in your accounts, minus what you owe on them.');
    expect(res.ok && res.view.sections.map(s => [s.title, s.total, s.rows.map(r => [r.label, r.detail, r.amount])])).toEqual([
      ['Money you have', inBank + 5000, [['Savings', 'Savings', inBank], ['Paid ahead', 'Credit card, paid in advance', 5000]].sort()],
      ['Money you owe', 1020000, [['Car', 'Loan', 700000], ['Overdraft', 'Current, overdrawn', 20000], ['Visa', 'Credit card', 300000]]],
    ]);
  });

  describe('lays the answer out for the page', () => {
    const view = async (name: string, input: Record<string, unknown>) => {
      const res = await ask({ name, input });
      if (!res.ok) throw new Error(res.reason);
      return res.view;
    };

    it('ranks categories, and adds up what the list leaves out', async () => {
      new FinanceService(db).createTransaction({ userId: me, accountId: (db.prepare('SELECT id FROM accounts WHERE user_id = ?').get(me) as any).id, type: 'expense', amount: 335000, date: '2026-05-31', merchantName: 'IRCTC', categoryId: 'cat-transport' });
      expect(await view('spending_by_category', { period: lastMonth, limit: 1 })).toMatchObject({
        title: 'Where your money went',
        period: 'Last month (May 2026)',
        amount: 500000,
        sections: [{ rows: [{ amount: 335000, bar: 100, detail: '67% of your spending' }, { label: 'Everything else', amount: 165000, bar: 49, detail: '33% of your spending' }] }],
      });
    });

    it('ranks merchants by what was spent there', async () => {
      expect((await view('top_merchants', { period: lastMonth, limit: 5 })).sections[0].rows).toEqual([
        { label: 'BigBasket', amount: 120000, detail: '1 payment', bar: 100 },
        { label: 'Swiggy', amount: 45000, detail: '1 payment', bar: 38 },
      ]);
    });

    it('compares two periods in words', async () => {
      const may = { preset: 'custom', start_date: '2026-05-01', end_date: '2026-05-31' };
      const thisMonth = { preset: 'this_month', start_date: null, end_date: null };
      expect(await view('compare_spending', { period_a: thisMonth, period_b: may, category: null })).toMatchObject({
        title: 'This month compared with May 2026', amount: 165000, note: 'less spent',
        sections: [{ rows: [{ label: 'This month', detail: '1 Jun to 15 Jun 2026', amount: 0, bar: 0 }, { label: 'May 2026', amount: 165000, bar: 100 }] }],
      });
    });

    it('shows money in and money out', async () => {
      expect((await view('net_savings', { period: lastMonth })).sections[0].rows.map(r => [r.label, r.amount])).toEqual([['Money in', 10000000], ['Money out', 165000]]);
      expect((await view('list_transactions', { period: lastMonth, limit: 2 }))).toMatchObject({
        note: 'Showing the latest 2',
        sections: [{ rows: [{ label: 'BigBasket', detail: '12 May 2026 · Groceries', amount: -120000, signed: true }, { label: 'Swiggy' }] }],
      });
    });

    it('says so when there is nothing to show', async () => {
      const future = { preset: 'custom', start_date: '2026-06-01', end_date: '2026-06-02' };
      expect(await view('total_spending', { period: future })).toMatchObject({ amount: 0, note: 'Nothing recorded for this.', period: '1 Jun to 2 Jun 2026' });
      expect(await view('top_merchants', { period: future })).toMatchObject({ note: 'No spending recorded.', sections: [] });
    });
  });

  it('keeps technical details out of what the user reads', async () => {
    const res = await ask({ name: 'total_spending', input: { period: lastMonth, category: 'Crypto', merchants: null } });
    expect(res.answer).not.toMatch(/query|tool|argument|invalid/i);
    expect((await ask(null)).answer).not.toMatch(/query|tool/i);
  });

  it('reports savings as income minus spending, and says so when negative', async () => {
    const saved = await ask({ name: 'net_savings', input: { period: lastMonth } });
    expect(saved.ok && saved.value).toBe(10000000 - 45000 - 120000);
    const may10 = { preset: 'custom', start_date: '2026-05-10', end_date: '2026-05-10' };
    const overspent = await ask({ name: 'net_savings', input: { period: may10 } });
    expect(overspent.ok && overspent.value).toBe(-45000);
    expect(overspent.answer).toContain('more than you earned');
  });

  it('forgives empty arguments but never ignores a filter it does not support', async () => {
    const run = async (name: string, input: unknown) => {
      const res = await ask({ name, input });
      return res.ok ? res.value : 'rejected';
    };
    const all = 45000 + 120000;
    // Seen from real models: placeholder fields, "None" for null, omitted nullables, a bare string
    expect(await run('total_spending', { period: { ...lastMonth, end_date_placeholder: null }, category: null, merchants: null })).toBe(all);
    expect(await run('total_spending', { period: lastMonth, category: 'None', merchants: 'None' })).toBe(all);
    expect(await run('total_spending', { period: { preset: 'last_month' } })).toBe(all);
    expect(await run('total_spending', { period: lastMonth, category: null, merchants: 'Swiggy' })).toBe(45000);
    // An unsupported filter with a value would otherwise yield an unfiltered figure
    expect(await run('total_income', { period: lastMonth, category: null, merchants: ['Swiggy'] })).toBe('rejected');
    expect(await run('total_spending', { period: lastMonth, category: null, merchants: null, merchant: 'Swiggy' })).toBe('rejected');
    expect(await run('total_spending', { category: null, merchants: null })).toBe('rejected'); // no period at all
    expect(await run('average_monthly_spending', { months: 'None', category: null })).toBe('rejected');
  });

  it('treats SQL in a merchant argument as a literal search string', async () => {
    const res = await ask({ name: 'total_spending', input: { period: lastMonth, category: null, merchants: ["x' OR '1'='1", 'zzz'] } });
    expect(res.ok && res.value).toBe(0);
    const count = (db.prepare('SELECT COUNT(*) as c FROM transactions').get() as any).c;
    expect(count).toBe(6);
  });

  it('declines when the model picks no tool', async () => {
    const res = await ask(null, 'delete everything');
    expect(res.ok).toBe(false);
  });

  it('resolves period presets deterministically and validates custom ranges', () => {
    expect(resolvePeriod({ preset: 'last_month', start_date: null, end_date: null }, '2026-03-31')).toMatchObject({ start: '2026-02-01', end: '2026-02-28' });
    expect(resolvePeriod({ preset: 'last_30_days', start_date: null, end_date: null }, today)).toMatchObject({ start: '2026-05-17', end: today });
    expect(() => resolvePeriod({ preset: 'custom', start_date: '2026-05-31', end_date: '2026-05-01' }, today)).toThrow();
  });
});
