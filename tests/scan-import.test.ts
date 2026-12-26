import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const holder = vi.hoisted(() => ({ db: null as unknown }));
vi.mock('../src/lib/db', async importOriginal => ({
  ...(await importOriginal<typeof import('../src/lib/db')>()),
  getDb: () => holder.db,
}));

import * as importRoute from '../src/app/api/ai/import/route';
import { joinScanPages, type ScanPage } from '../src/lib/ai/scan-reader';
import { DEFAULT_USER_ID } from '../src/lib/auth';
import { initSchema, seedDefaultCategories } from '../src/lib/db';
import { FinanceService } from '../src/lib/finance-service';
import { MAX_SCAN_PAGES, readPages } from '../src/lib/scan-pages';

const page = (over: Partial<ScanPage> = {}): ScanPage => ({
  columns: [], currency: null, period_start: null, period_end: null, opening_balance: null, closing_balance: null, rows: [], ...over,
});
const row = (date: string, amount: string, direction: 'debit' | 'credit', balance: string | null, merchant = 'SAMPLE SHOP') => ({ date, amount, merchant, direction, balance_after: balance });

/** Opening 1,000.00, closing 1,130.00, over three pages. */
const THREE_PAGES = [
  page({ columns: ['Date', 'Narration', 'Withdrawal', 'Deposit', 'Balance'], currency: 'INR', opening_balance: '1000.00', rows: [row('03/04/26', '100.00', 'debit', '900.00'), row('04/04/26', '50.00', 'debit', '850.00', 'SAMPLE CAFE')] }),
  page({ rows: [row('05/04/26', '300.00', 'credit', '1150.00', 'SAMPLE EMPLOYER')] }),
  page({ closing_balance: '1130.00', rows: [row('16/04/26', '20.00', 'debit', '1130.00', 'SAMPLE BUS')] }),
];

describe('joining the pages of a scan', () => {
  it('keeps the rows in order, and takes the balances from the pages that print them', () => {
    const joined = joinScanPages(THREE_PAGES);
    expect(joined).toMatchObject({ currency: 'INR', opening_balance: '1000.00', closing_balance: '1130.00' });
    expect(joined.rows.map(r => r.date)).toEqual(['2026-04-03', '2026-04-04', '2026-04-05', '2026-04-16']);
  });

  it('lets one clear date settle the day and month of every page', () => {
    const dates = (...printed: string[]) => joinScanPages(printed.map(d => page({ rows: [row(d, '1.00', 'debit', null)] }))).rows.map(r => r.date);
    expect(dates('03/04/2026', '04/16/2026')).toEqual(['2026-03-04', '2026-04-16']);
    expect(dates('03/04/2026', '16/04/2026')).toEqual(['2026-04-03', '2026-04-16']);
    expect(dates('03/04/2026', '05/04/2026')).toEqual(['2026-04-03', '2026-04-05']); // nothing says otherwise, so day first
    expect(dates('03/04/2026', '16/04/2026', '04/17/2026')).toEqual(['2026-04-03', '2026-04-16', '']); // can't be both: left to the user
  });

  it('takes a missing year from the period, also across new year, or asks for it', () => {
    const pages = [page({ period_start: '15 Dec 2025', period_end: '14 Jan 2026', rows: [row('28 Dec', '1.00', 'debit', null)] }), page({ rows: [row('02 Jan', '1.00', 'debit', null)] })];
    expect(joinScanPages(pages)).toMatchObject({ period_start: '2025-12-15', period_end: '2026-01-14', rows: [{ date: '2025-12-28' }, { date: '2026-01-02' }] });
    const unknown = pages.map(p => ({ ...p, period_start: null, period_end: null }));
    expect(() => joinScanPages(unknown)).toThrow(expect.objectContaining({ code: 'year_needed' }));
    expect(joinScanPages(unknown, 2026).rows.map(r => r.date)).toEqual(['2025-12-28', '2026-01-02']);
  });

  it('says so when no page has a transaction', () => {
    expect(() => joinScanPages([page()])).toThrow(expect.objectContaining({ code: 'no_transactions' }));
  });
});

describe('reading the pages', () => {
  const headed = (columns: string[] = []) => ({ columns });

  it('finds the headings first, then gives them to every later page', async () => {
    const seen: Array<[number, string[]]> = [];
    let atOnce = 0;
    let most = 0;
    const pages = Array<{ columns: string[] } | null>(6).fill(null);
    const failure = await readPages(pages, async (n, columns) => {
      seen.push([n, columns]);
      most = Math.max(most, ++atOnce);
      if (n <= 2) expect(atOnce).toBe(1);
      await new Promise(resolve => setTimeout(resolve, 2));
      atOnce--;
      return headed(n === 2 ? ['Date', 'Debit'] : []); // page 1 is a cover letter
    });
    expect(failure).toBeNull();
    expect(pages.every(Boolean)).toBe(true);
    expect(seen).toEqual([[1, []], [2, []], ...[3, 4, 5, 6].map(n => [n, ['Date', 'Debit']])]);
    expect(most).toBe(3);
  });

  it('stops at a failure, and reads only the missing pages when tried again', async () => {
    const pages = Array<{ columns: string[] } | null>(8).fill(null);
    const asked: number[] = [];
    const read = (broken: boolean) => async (n: number) => {
      asked.push(n);
      if (broken && n === 3) throw new Error('busy');
      return headed(['Date']);
    };
    expect(await readPages(pages, read(true))).toMatchObject({ page: 3, error: { message: 'busy' } });
    expect(asked.length).toBeLessThan(8);
    expect(pages[2]).toBeNull();

    const missing = pages.flatMap((p, i) => (p ? [] : [i + 1]));
    asked.length = 0;
    expect(await readPages(pages, read(false))).toBeNull();
    expect(asked).toEqual(missing);
  });
});

describe('the import route', () => {
  let db: DatabaseSync;
  let userId: string;
  let accountId: string;
  let users = 0;
  let sent: any[];

  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-06-15T12:00:00Z'), toFake: ['Date'] });
    vi.stubEnv('AI_IMPORTS_PROVIDER', 'openrouter');
    vi.stubEnv('OPEN_ROUTER_API_KEY_PAID', 'test-key');
    vi.stubEnv('AI_MAX_RETRIES', '0');
    db = new DatabaseSync(':memory:');
    holder.db = db;
    initSchema(db);
    userId = addUser();
    accountId = new FinanceService(db).createAccount({ userId, name: 'Savings', type: 'savings', openingBalance: 100000 })!.id;
    sent = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      sent.push(body);
      const answer = body.response_format.json_schema.name === 'extract' ? THREE_PAGES[0] : { assignments: [] };
      return Response.json({ model: 'openai/gpt-6-luna', choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(answer) } }], usage: { prompt_tokens: 10, completion_tokens: 5, cost: 0.001 } });
    }));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  function addUser() {
    const id = `scan_user_${++users}`; // rate limits are counted per user
    db.prepare('INSERT INTO users (id, email, name) VALUES (?, ?, ?)').run(id, `${id}@test.local`, id);
    db.prepare('INSERT INTO user_sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(`t-${id}`, id, Date.now() + 86_400_000);
    seedDefaultCategories(db, id);
    return id;
  }
  const post = async (body: Record<string, unknown>) => {
    const res = await importRoute.POST(new Request('http://localhost/api/ai/import', { method: 'POST', headers: { cookie: `apex_session_token=t-${userId}` }, body: JSON.stringify(body) }));
    return { status: res.status, body: await res.json() };
  };
  const readPage = (over = {}) => post({ action: 'read_page', base64: 'AAAA', mediaType: 'image/jpeg', columns: [], ...over });
  const join = (pages: unknown, over = {}) => post({ action: 'join_pages', accountId, pages, fileName: 'april.pdf', ...over });
  const spend = () => db.prepare(`INSERT INTO ai_usage_log (id, user_id, provider, model, task, cost_micro_usd, status) VALUES ('l1', ?, 'openrouter', 'm', 'extract', 99000000, 'ok')`).run(userId);
  const count = (table: string) => (db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as { c: number }).c;

  it('reads one page as a picture, with the headings of an earlier one, and stores nothing but the cost', async () => {
    expect(await readPage({ columns: ['Date', 'Withdrawal'] })).toEqual({ status: 200, body: { page: THREE_PAGES[0] } });
    const [image, text] = sent[0].messages[1].content;
    expect(image).toEqual({ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAAA' } });
    expect(text.text).toContain('["Date","Withdrawal"]');
    expect(sent[0].plugins).toBeUndefined(); // no PDF, so none of OpenRouter's rules for files apply
    expect(count('ai_import_batches')).toBe(0);
    expect(db.prepare('SELECT task, cost_micro_usd FROM ai_usage_log').all()).toEqual([{ task: 'extract', cost_micro_usd: 1000 }]);
  });

  it('checks the joined pages like any other statement, and posts only what is confirmed', async () => {
    const { status, body } = await join(THREE_PAGES);
    expect(status).toBe(200);
    expect(body.batch).toMatchObject({ provider: 'openrouter', sourceFormat: 'scan', fileName: 'april.pdf', reconciliation: { status: 'balanced', diff: 0 } });
    expect(body.batch.rows.map((r: any) => r.status)).toEqual(Array(4).fill('validated'));
    expect(count('transactions')).toBe(0);
    const { body: done } = await post({ action: 'confirm', batchId: body.batch.id, rowIds: body.batch.rows.map((r: any) => r.id) });
    expect(done).toMatchObject({ posted: 4, refused: [] });
    expect(new FinanceService(db).getAccountById(accountId, userId)!.current_balance).toBe(113000);
  });

  it.each([
    ['a page is left out', [THREE_PAGES[0], THREE_PAGES[2]]],
    ['the pages are swapped', [THREE_PAGES[1], THREE_PAGES[0], THREE_PAGES[2]]],
    ['an amount is misread', [THREE_PAGES[0], page({ rows: [row('05/04/26', '800.00', 'credit', '1150.00')] }), THREE_PAGES[2]]],
    ['money in and out are mixed up', [THREE_PAGES[0], page({ rows: [row('05/04/26', '300.00', 'debit', '1150.00')] }), THREE_PAGES[2]]],
    ['a figure is unreadable', [THREE_PAGES[0], page({ rows: [row('05/04/26', '', 'credit', '1150.00')] }), THREE_PAGES[2]]],
  ])('posts nothing unchecked when %s', async (_, pages) => {
    const { batch } = (await join(pages)).body;
    const suspicious = batch.rows.filter((r: any) => r.status === 'review');
    expect(suspicious.length).toBeGreaterThan(0);
    const { body } = await post({ action: 'confirm', batchId: batch.id, rowIds: batch.rows.map((r: any) => r.id) });
    expect(body.batch.rows.filter((r: any) => r.status === 'posted' && suspicious.some((s: any) => s.id === r.id))).toEqual([]);
    if (batch.reconciliation.status !== 'balanced') expect(body.posted).toBe(0);
  });

  it('refuses a scan with a missing page, no pages or too many', async () => {
    for (const pages of [[THREE_PAGES[0], null, THREE_PAGES[2]], [], undefined, Array(MAX_SCAN_PAGES + 1).fill(THREE_PAGES[0]), [{ ...THREE_PAGES[0], rows: 'x' }]]) {
      expect((await join(pages)).status).toBe(400);
    }
    expect(count('ai_import_batches')).toBe(0);
  });

  it('asks for the year without reading anything again', async () => {
    const pages = [page({ opening_balance: '10.00', closing_balance: '9.00', rows: [row('03 Apr', '1.00', 'debit', '9.00')] })];
    expect(await join(pages)).toMatchObject({ status: 422, body: { code: 'year_needed' } });
    expect(sent).toEqual([]);
    expect((await join(pages, { year: 2026 })).body.batch.rows).toMatchObject([{ date: '2026-04-03', status: 'validated' }]);
  });

  it('stops reading when the budget is used up, but still joins pages that are paid for', async () => {
    spend();
    expect((await readPage()).status).toBe(429);
    expect((await join(THREE_PAGES)).status).toBe(200);
    expect(sent).toEqual([]);
  });

  it('limits how many pages are read, and refuses bad images', async () => {
    expect((await readPage({ base64: '' })).status).toBe(400);
    expect((await readPage({ mediaType: 'application/pdf' })).status).toBe(400);
    for (let i = 0; i < 3 * MAX_SCAN_PAGES; i++) expect((await readPage()).status).toBe(200);
    expect((await readPage()).status).toBe(429);
  });

  it("refuses somebody else's account, and the shared demo", async () => {
    const own = userId;
    userId = addUser();
    expect((await join(THREE_PAGES)).status).toBe(403);
    userId = own;
    db.prepare('INSERT OR IGNORE INTO users (id, email, name) VALUES (?, ?, ?)').run(DEFAULT_USER_ID, 'demo@test.local', 'Demo');
    const demo = (body: object) => importRoute.POST(new Request('http://localhost/api/ai/import', { method: 'POST', headers: { cookie: 'apex_demo_mode=true' }, body: JSON.stringify(body) }));
    for (const action of ['read_page', 'join_pages']) expect((await demo({ action, base64: 'AAAA', mediaType: 'image/jpeg', pages: THREE_PAGES })).status).toBe(403);
    expect(sent.filter(b => b.response_format.json_schema.name === 'extract')).toEqual([]);
  });
});
