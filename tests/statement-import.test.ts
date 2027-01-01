import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';

const holder = vi.hoisted(() => ({ db: null as unknown }));
vi.mock('../src/lib/db', async importOriginal => ({
  ...(await importOriginal<typeof import('../src/lib/db')>()),
  getDb: () => holder.db,
}));

import * as askRoute from '../src/app/api/ai/ask/route';
import * as importRoute from '../src/app/api/ai/import/route';
import type { DocumentReader } from '../src/lib/ai/document-reader';
import { AiImportService, type ImportBatchView } from '../src/lib/ai/import-service';
import { OfflineProvider } from '../src/lib/ai/offline-provider';
import { StatementReader } from '../src/lib/ai/statement-reader';
import { minorToDecimalString } from '../src/lib/ai/validation';
import { initSchema, seedDefaultCategories } from '../src/lib/db';
import { FinanceService } from '../src/lib/finance-service';
import { SAMPLE_STATEMENT, SAMPLE_TAMPERED } from '../src/lib/ai/samples';
import { PdfWriter } from './eval/statements/pdf-writer';
import { BAD_SAMPLES, lockedStatement, SAMPLES, sbiTwoAccounts, scan, unknownBank } from './eval/statements/samples';

const now = () => new Date('2026-06-15T12:00:00');
const base64 = (pdf: Uint8Array) => Buffer.from(pdf).toString('base64');
const paise = (amount: string) => Number(amount.replace('.', ''));

let db: DatabaseSync;
let finance: FinanceService;
let userId: string;
let users = 0;

beforeEach(() => {
  db = new DatabaseSync(':memory:');
  holder.db = db;
  initSchema(db);
  finance = new FinanceService(db);
  userId = addUser();
});

function addUser(): string {
  const id = `statement_user_${++users}`; // a new one each time, because rate limits are counted per user
  db.prepare('INSERT INTO users (id, email, name) VALUES (?, ?, ?)').run(id, `${id}@test.local`, id);
  seedDefaultCategories(db, id);
  return id;
}
const addAccount = (openingBalance = 0, owner = userId) => finance.createAccount({ userId: owner, name: 'Savings', type: 'savings', openingBalance })!.id;
const count = (table: 'transactions' | 'ai_import_batches') => (db.prepare(`SELECT COUNT(*) as c FROM ${table}`).get() as { c: number }).c;

describe('a statement read by the parser', () => {
  const service = (reader: DocumentReader = new StatementReader()) => new AiImportService(new OfflineProvider(), db, now, reader);
  const extract = (pdf: Uint8Array, accountId: string) =>
    service().extract(userId, { accountId, kind: 'statement', source: { format: 'pdf', base64: base64(pdf) } });
  const everyRow = (batch: ImportBatchView) => batch.rows.map(row => row.id);

  it.each(SAMPLES.map(s => [s.title, s] as const))('is checked, approved and posted: %s', async (_, { pdf, expected }) => {
    const [first, last] = [expected.rows[0], expected.rows[expected.rows.length - 1]];
    const opening = expected.opening ? paise(expected.opening) : paise(first.balance) + paise(first.amount) * (first.direction === 'debit' ? 1 : -1);
    const accountId = addAccount(opening);

    let batch = await extract(pdf, accountId);
    expect(batch.rows.map(r => ({ date: r.date, amount: minorToDecimalString(r.amount!), direction: r.direction, balance: minorToDecimalString(r.balanceAfter!), payee: r.merchant, narration: r.narration }))).toEqual(expected.rows);
    expect(batch.reconciliation.status).toBe(expected.opening && expected.closing ? 'balanced' : 'not_provided');
    expect(count('transactions')).toBe(0);

    // Without an opening balance nothing vouches for the first row, so the user has to
    const inReview = batch.rows.filter(r => r.status === 'review');
    expect(inReview.map(r => [r.index, r.reasons.map(reason => reason.code)])).toEqual(expected.opening ? [] : [[0, ['no_balance_evidence']]]);
    for (const row of inReview) batch = service().approveRow(userId, row.id);

    expect(service().confirm(userId, batch.id, everyRow(batch))).toMatchObject({ posted: expected.rows.length, refused: [], batch: { status: 'completed' } });
    expect(finance.getAccountById(accountId, userId)!.current_balance).toBe(paise(expected.closing ?? last.balance));
  });

  it.each(BAD_SAMPLES.map(s => [s.title, s] as const))('is stopped by the balance check: %s', async (_, { pdf, mustReject }) => {
    const batch = await extract(pdf, addAccount(40000000));
    const stopped = batch.rows.filter(r => r.reasons.some(reason => reason.code === mustReject));
    expect(stopped.length).toBeGreaterThan(0);
    for (const row of stopped) expect(() => service().approveRow(userId, row.id)).toThrow(/blocking/);

    const { batch: after } = service().confirm(userId, batch.id, everyRow(batch));
    const posted = after.rows.filter(r => r.status === 'posted').map(r => r.id);
    expect(stopped.filter(r => posted.includes(r.id))).toEqual([]);
    if (mustReject === 'statement_unreconciled') expect(posted).toEqual([]);
  });

  it("keeps the bank's own text as the note, and lets rules use it", async () => {
    db.prepare(`INSERT INTO rules (id, user_id, name, condition_field, condition_operator, condition_value, action_category_id) VALUES ('r1', ?, 'UPI', 'notes', 'contains', 'upi/dr', 'cat-food-delivery')`).run(userId);
    const yono = SAMPLES.find(s => s.id === 'sbi-yono')!;
    const batch = await extract(yono.pdf, addAccount(432621));
    expect(batch.rows.map(r => [r.merchant, r.categoryId, r.categorySource])).toContainEqual(['SAMPLE CHEMIST', 'cat-food-delivery', 'rule']);

    service().confirm(userId, batch.id, everyRow(batch));
    const saved = db.prepare('SELECT merchant_name, notes FROM transactions ORDER BY date').all();
    expect(saved).toEqual(yono.expected.rows.map(r => ({ merchant_name: r.payee, notes: r.narration })));
  });

  it('is stopped when the account is in another currency', async () => {
    const dollars = finance.createAccount({ userId, name: 'Dollars', type: 'savings', openingBalance: 1245050, currency: 'USD' })!.id;
    const batch = await extract(SAMPLES[0].pdf, dollars);
    expect(new Set(batch.rows.map(r => `${r.approvable} ${r.reasons.map(reason => reason.code)}`))).toEqual(new Set(['false currency_mismatch']));
    expect(service().confirm(userId, batch.id, everyRow(batch)).posted).toBe(0);
  });

  it('does not credit AI with a row that the user adds', async () => {
    const batch = await extract(BAD_SAMPLES.find(s => s.id === 'hdfc-missing-row')!.pdf, addAccount(40000000));
    const { rows, reconciliation } = service().addRow(userId, batch.id, { date: '2026-04-16', amount: '2315.40', merchant: 'SAMPLE SUPERMARKET', direction: 'debit' });
    expect(reconciliation.status).toBe('balanced');
    const added = rows[rows.length - 1];
    service().confirm(userId, batch.id, [added.id]);
    expect(db.prepare('SELECT merchant_name, notes FROM transactions').all()).toEqual([{ merchant_name: 'SAMPLE SUPERMARKET', notes: 'Imported from a bank statement' }]);
  });

  describe('with many rows', () => {
    const [opening, each, total] = [5000000, 2000, 1100];
    /** The same amount three times a day, so any row could pass for a duplicate of its neighbours. */
    const longStatement: DocumentReader = {
      read: async () => ({
        provider: 'parser', model: 'made up',
        extraction: {
          document_type: 'statement', currency: '', period_start: null, period_end: null, stated_total: null,
          opening_balance: minorToDecimalString(opening), closing_balance: minorToDecimalString(opening - total * each),
          rows: Array.from({ length: total }, (_, i) => ({
            date: new Date(Date.UTC(2025, 5, 1 + Math.floor(i / 3))).toISOString().slice(0, 10),
            amount: minorToDecimalString(each), merchant: `SHOP ${i}`, direction: 'debit' as const, balance_after: minorToDecimalString(opening - (i + 1) * each),
          })),
        },
      }),
    };
    const start = async () => {
      const accountId = addAccount(opening);
      return { accountId, batch: await service(longStatement).extract(userId, { accountId, kind: 'statement', source: { format: 'pdf', base64: '' } }) };
    };

    it('keeps every row, in order', async () => {
      const { batch } = await start();
      expect(batch.rows.map(r => [r.index, r.merchant, r.status])).toEqual(Array.from({ length: total }, (_, i) => [i, `SHOP ${i}`, 'validated']));
    });

    it('can be posted a few rows at a time', async () => {
      const { accountId, batch } = await start();
      for (const from of [0, 25, 50]) {
        expect(service().confirm(userId, batch.id, everyRow(batch).slice(from, from + 25))).toMatchObject({ posted: 25, refused: [], batch: { status: 'pending' } });
      }
      expect(finance.getAccountById(accountId, userId)!.current_balance).toBe(opening - 75 * each);
    });

    it('only writes what changed, because every write goes to the cloud', async () => {
      const { batch } = await start();
      const changes = () => (db.prepare('SELECT total_changes() as n').get() as { n: number }).n;
      let before = changes();
      service().confirm(userId, batch.id, []);
      expect(changes() - before).toBe(0);
      before = changes();
      service().editRow(userId, batch.rows[0].id, { categoryId: 'cat-food-delivery' });
      expect(changes() - before).toBe(1);
    });
  });
});

describe('uploading a statement', () => {
  let accountId: string;
  let cookie: string;

  beforeEach(() => {
    vi.useFakeTimers({ now: now(), toFake: ['Date'] });
    // A model is configured, but any attempt to reach it is recorded and fails
    vi.stubEnv('AI_PROVIDER', 'gemini');
    vi.stubEnv('GEMINI_API_KEY', 'test-key');
    vi.stubEnv('AI_MAX_RETRIES', '0');
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('unexpected network call'); }));
    db.prepare('INSERT INTO user_sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run('token', userId, Date.now() + 3_600_000);
    cookie = 'apex_session_token=token';
    accountId = addAccount();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const upload = async (pdf: Uint8Array, extra: Record<string, unknown> = {}) => {
    const res = await importRoute.POST(new Request('http://localhost/api/ai/import', {
      method: 'POST', headers: { cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'extract', accountId, kind: 'statement', format: 'pdf', base64: base64(pdf), fileName: 'april.pdf', ...extra }),
    }));
    return { status: res.status, body: await res.json() };
  };
  const good = SAMPLES[0].pdf;

  it('reads it here, without calling the model that is configured', async () => {
    const { status, body } = await upload(good);
    expect(status).toBe(200);
    expect(body.batch).toMatchObject({ provider: 'parser', model: 'State Bank of India, net banking statement', fileName: 'april.pdf', currency: 'INR' });
    expect(fetch).not.toHaveBeenCalled();
    expect(db.prepare('SELECT COUNT(*) as c FROM ai_usage_log').get()).toEqual({ c: 0 });
  });

  it('goes to the model only when the user asks for that', async () => {
    expect((await upload(good, { reader: 'ai' })).status).toBe(503);
    expect(fetch).toHaveBeenCalled();
    expect(count('ai_import_batches')).toBe(0);
  });

  it('says in plain words that the model is overloaded', async () => {
    const overloaded = async () => new Response(JSON.stringify({ error: { code: 503, message: 'This model is currently experiencing high demand.', status: 'UNAVAILABLE' } }), { status: 503, headers: { 'Content-Type': 'application/json' } });
    vi.mocked(fetch).mockImplementation(overloaded);
    const busy = { error: expect.stringMatching(/too busy/) };
    expect(await upload(good, { reader: 'ai' })).toEqual({ status: 503, body: busy });
    const asked = await askRoute.POST(new Request('http://localhost/api/ai/ask', { method: 'POST', headers: { cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ question: 'How much did I spend?' }) }));
    expect([asked.status, await asked.json()]).toEqual([503, busy]);
    expect(db.prepare('SELECT DISTINCT error FROM ai_usage_log').get()).toEqual({ error: expect.stringContaining('high demand') }); // the log keeps the details
  });

  it('asks for a password, and never keeps it', async () => {
    const logged = (['log', 'info', 'warn', 'error'] as const).map(method => vi.spyOn(console, method).mockImplementation(() => {}));
    const pdf = lockedStatement('SAMP0101');
    expect(await upload(pdf)).toEqual({ status: 422, body: { error: expect.any(String), code: 'password_needed' } });
    expect(await upload(pdf, { password: 'WRONG999' })).toMatchObject({ status: 422, body: { code: 'password_wrong' } });
    const opened = await upload(pdf, { password: 'SAMP0101' });
    expect(opened).toMatchObject({ status: 200, body: { batch: { rows: [{ merchant: 'INTEREST CREDIT', amount: 1200 }] } } });

    const tables = (db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all() as Array<{ name: string }>).map(t => db.prepare(`SELECT * FROM "${t.name}"`).all());
    const seen = JSON.stringify([tables, opened.body, logged.map(spy => spy.mock.calls)]);
    expect(seen).toContain('INTEREST CREDIT');
    expect(seen).not.toMatch(/SAMP0101|WRONG999/);
  });

  it('asks for the year or the account when the statement leaves them open', async () => {
    const noYear = unknownBank({ years: false }).pdf;
    expect(await upload(noYear)).toMatchObject({ status: 422, body: { code: 'year_needed' } });
    expect((await upload(noYear, { year: 2026 })).body.batch.rows[0].date).toBe('2025-12-28');

    const two = sbiTwoAccounts();
    expect((await upload(two)).body).toMatchObject({ code: 'account_needed', accounts: [{ transactions: 1 }, { label: 'SAVING ACCOUNT ending 1234', transactions: 3 }] });
    expect((await upload(two, { account: 1 })).body.batch.rows).toHaveLength(3);
  });

  it('recognises a credit card statement, which our parser does not read', async () => {
    const pdf = new PdfWriter().addPage().text(30, 40, 'TOTAL CREDIT LIMIT').text(200, 40, 'AVAILABLE CREDIT LIMIT').text(30, 60, 'MINIMUM DUE').text(30, 100, 'DATE & TIME').text(200, 100, 'TRANSACTION DESCRIPTION').text(400, 100, 'AMOUNT').text(30, 120, '19/04/2026| 23:43').text(200, 120, 'SAMPLE FOODS').text(400, 120, '193.00');
    expect(await upload(pdf.bytes())).toMatchObject({ status: 422, body: { code: 'looks_like_card' } });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('says when it cannot read the file, and stores nothing', async () => {
    expect(await upload(scan())).toMatchObject({ status: 422, body: { code: 'no_text' } });
    expect(await upload(new TextEncoder().encode('hello'))).toMatchObject({ status: 422, body: { code: 'not_a_pdf' } });
    expect(count('ai_import_batches')).toBe(0);
  });

  it.each([{ password: '' }, { password: 1234 }, { year: '2026' }, { year: 26 }, { account: -1 }, { account: 0.5 }])('refuses the answer %o', async answer => {
    expect((await upload(good, answer)).status).toBe(400);
  });

  it("refuses somebody else's account", async () => {
    accountId = addAccount(0, addUser());
    expect((await upload(good)).status).toBe(403);
    expect(count('ai_import_batches')).toBe(0);
  });

  it('works when the AI budget is used up, but not without limit', async () => {
    db.prepare(`INSERT INTO ai_usage_log (id, user_id, provider, model, task, cost_micro_usd, status, created_at) VALUES ('l1', ?, 'gemini', 'm', 'query', 99000000, 'ok', ?)`).run(userId, now().toISOString().replace('T', ' ').slice(0, 19));
    expect((await upload(good, { reader: 'ai' })).status).toBe(429);
    for (let i = 0; i < 30; i++) expect((await upload(scan())).status).toBe(422);
    expect((await upload(scan())).status).toBe(429);
    expect(fetch).not.toHaveBeenCalled();
  });

  describe('as text', () => {
    const uploadText = (text: string, extra: Record<string, unknown> = {}) => upload(new Uint8Array(), { format: 'text', text, base64: undefined, fileName: 'april.csv', ...extra });
    const HDFC = `HDFC BANK LTD,,,,,,
Date,Narration,Chq./Ref.No.,Value Dt,Withdrawal Amt.,Deposit Amt.,Closing Balance
Opening Balance,,,,,,10000
01/04/26,UPI-SAMPLE FOODS-FOODS@SAMPLE-SAMP0000001-612345678901-LUNCH,612345678901,01/04/26,250,,"9,750"
02/04/26,"NEFT CR-ACME, INC-SALARY",N123,02/04/26,,"50,000.5",59750.5`;

    it('reads a CSV here, and checks its balances', async () => {
      const { status, body } = await uploadText(HDFC);
      expect(status).toBe(200);
      expect(body.batch).toMatchObject({ provider: 'parser', model: 'HDFC Bank, net banking statement' });
      expect(body.batch.rows.map((r: any) => [r.date, r.direction, r.amount, r.merchant, r.status])).toEqual([
        ['2026-04-01', 'debit', 25000, 'SAMPLE FOODS', 'validated'],
        ['2026-04-02', 'credit', 5000050, 'ACME, INC', 'validated'],
      ]);
      expect(fetch).not.toHaveBeenCalled();
      expect(db.prepare('SELECT source_text FROM ai_import_batches').get()).toEqual({ source_text: null });
    });

    it('stops a CSV whose balances do not add up', async () => {
      const { body } = await uploadText(HDFC.replace('26,250,,', '26,520,,'));
      expect(body.batch.rows[0]).toMatchObject({ status: 'review', approvable: false });
      expect(body.batch.rows[0].reasons.map((r: any) => r.code)).toContain('balance_chain_break');
    });

    it('reads the sample statement without a model', async () => {
      const { body } = await uploadText(SAMPLE_STATEMENT);
      expect(body.batch).toMatchObject({ provider: 'parser', reconciliation: { status: 'balanced' } });
      expect(body.batch.rows).toHaveLength(8);
      expect((await uploadText(SAMPLE_TAMPERED)).body.batch.reconciliation).toEqual({ status: 'mismatch', diff: 100000 });
      expect(fetch).not.toHaveBeenCalled();
    });

    it('offers AI when it finds no table, but does not call it by itself', async () => {
      expect(await uploadText('Lunch with friends, 450')).toMatchObject({ status: 422, body: { code: 'table_not_found' } });
      expect(fetch).not.toHaveBeenCalled();
      expect((await uploadText('Lunch with friends, 450', { reader: 'ai' })).status).toBe(503);
      expect(fetch).toHaveBeenCalled();
    });

    it("reads the app's own export, and lets all rows without a balance be approved at once", async () => {
      finance.createTransaction({ userId, accountId, type: 'expense', amount: 8000, date: '2026-04-03', merchantName: 'Tea Stall', skipBalanceCheck: true });
      const { body } = await uploadText(`Date,Type,Amount,Currency,Account,Category,Merchant,Tags,Notes
"2026-04-05","expense",450.00,"INR","Savings","Food Delivery","Sample Foods","","lunch, office"
"2026-04-04","income",52000.00,"INR","Savings","Salary","Acme ""India"" Ltd","#work",""
"2026-04-03","expense",80.00,"INR","Savings","Coffee","Tea Stall","",""
"2026-04-02","transfer",1500.00,"INR","Savings","","Internal Transfer","",""`);
      expect(body.batch.rows.map((r: any) => [r.direction, r.amount, r.merchant])).toEqual([
        ['debit', 45000, 'Sample Foods'], ['credit', 5200000, 'Acme "India" Ltd'], ['debit', 8000, 'Tea Stall'],
        ['debit', null, 'Internal Transfer'], // a transfer does not say which way, so it is not guessed
      ]);
      expect(body.batch.rows.every((r: any) => r.status === 'review')).toBe(true);

      const service = new AiImportService(new OfflineProvider(), db, now);
      expect(() => service.approveUnverified(addUser(), body.batch.id)).toThrow(/Forbidden/);
      // Neither the likely duplicate nor the unreadable row goes along
      expect(service.approveUnverified(userId, body.batch.id).rows.map(r => r.status)).toEqual(['validated', 'validated', 'review', 'review']);
    });
  });

  describe('a receipt as PDF', () => {
    const receipt = (password?: string) => new PdfWriter().addPage().text(30, 40, 'Placeholder Retail').text(30, 60, 'Invoice date: 8 June 2026').text(30, 80, 'Grand Total').text(300, 80, '1,248.00').bytes({ password });
    /** Stands in for the model, and keeps what it was sent. */
    const answerWith = (amount: string) => {
      const sent: string[] = [];
      vi.mocked(fetch).mockImplementation(async (_, init) => {
        sent.push(String(init?.body));
        const data = sent.length > 1 ? { assignments: [] } : {
          document_type: 'receipt', currency: 'INR', period_start: null, period_end: null, opening_balance: null, closing_balance: null, stated_total: amount,
          rows: [{ date: '2026-06-08', amount, merchant: 'Placeholder Retail', direction: 'debit', balance_after: null }],
        };
        return new Response(JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: JSON.stringify(data) }] }, finishReason: 'STOP' }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      });
      return sent;
    };

    it('sends the model its text, not the file', async () => {
      const sent = answerWith('1248.00');
      const { status, body } = await upload(receipt(), { kind: 'receipt' });
      expect([status, body.batch.rows.map((r: any) => [r.date, r.amount, r.status])]).toEqual([200, [['2026-06-08', 124800, 'validated']]]);
      expect(sent[0]).toContain('Grand Total 1,248.00');
      expect(sent[0]).not.toContain('application/pdf');
    });

    it('is recognised when it was uploaded as a statement', async () => {
      expect(await upload(receipt())).toMatchObject({ status: 422, body: { code: 'looks_like_receipt', error: expect.stringContaining('receipt or an invoice') } });
      expect(fetch).not.toHaveBeenCalled(); // it waits for the user to say so
    });

    it('can hold two invoices, which then wait for approval', async () => {
      const pdf = new PdfWriter();
      for (const total of ['15,498.00', '5.00']) pdf.addPage().text(30, 40, 'Tax Invoice').text(30, 60, 'Invoice Date : 08.06.2026').text(30, 80, 'TOTAL:').text(300, 80, total);
      expect((await upload(pdf.bytes())).body.code).toBe('looks_like_receipt');
      const row = (amount: string) => ({ date: '2026-06-08', amount, merchant: 'Placeholder Retail', direction: 'debit', balance_after: null });
      vi.mocked(fetch).mockImplementation(async (_, init) => {
        const data = String(init?.body).includes('DOCUMENT START')
          ? { document_type: 'receipt', currency: 'INR', period_start: null, period_end: null, opening_balance: null, closing_balance: null, stated_total: null, rows: [row('15498.00'), row('5.00')] }
          : { assignments: [] };
        return Response.json({ candidates: [{ content: { role: 'model', parts: [{ text: JSON.stringify(data) }] }, finishReason: 'STOP' }] });
      });
      const { body } = await upload(pdf.bytes(), { kind: 'receipt' });
      expect(body.batch.rows.map((r: any) => [r.amount, r.status, r.approvable, r.reasons.map((x: any) => x.code)])).toEqual([
        [1549800, 'review', true, ['no_balance_evidence']],
        [500, 'review', true, ['no_balance_evidence']],
      ]);
    });

    it('catches an amount that is not on it', async () => {
      answerWith('1284.00');
      const { body } = await upload(receipt(), { kind: 'receipt' });
      expect(body.batch.rows[0]).toMatchObject({ status: 'review', approvable: false, reasons: [{ code: 'amount_not_in_source' }] });
    });

    it('is unlocked here, and the password goes nowhere', async () => {
      const sent = answerWith('1248.00');
      expect(await upload(receipt('SAMP0101'), { kind: 'receipt' })).toMatchObject({ status: 422, body: { code: 'password_needed' } });
      expect(sent).toEqual([]);
      expect((await upload(receipt('SAMP0101'), { kind: 'receipt', password: 'SAMP0101' })).status).toBe(200);
      expect(sent.join()).not.toContain('SAMP0101');
    });

    it('is not sent as a file when it is a scan: the page sends a picture instead', async () => {
      const sent = answerWith('1248.00');
      expect(await upload(scan(), { kind: 'receipt' })).toMatchObject({ status: 422, body: { code: 'no_text' } });
      expect(sent).toEqual([]);
      expect((await upload(new Uint8Array([1]), { kind: 'receipt', format: 'image', mediaType: 'image/jpeg' })).status).toBe(200);
      expect(sent[0]).toContain('image/jpeg');
    });
  });

  it("tells the page when the model runs on Google's free tier", async () => {
    const status = async () => (await askRoute.GET(new Request('http://localhost/api/ai/ask', { headers: { cookie } }))).json();
    expect((await status()).imports).toMatchObject({ provider: 'gemini', freeTier: true });
    vi.stubEnv('GEMINI_PAID_TIER', 'true');
    expect((await status()).imports).toMatchObject({ provider: 'gemini', freeTier: false });
  });
});

it('adds the narration column to a database from before the parser', () => {
  const columns = () => (db.prepare(`SELECT name FROM pragma_table_info('ai_import_rows')`).all() as Array<{ name: string }>).map(c => c.name);
  db.exec('ALTER TABLE ai_import_rows DROP COLUMN narration');
  expect(columns()).not.toContain('narration');
  initSchema(db);
  expect(columns()).toContain('narration');
});
