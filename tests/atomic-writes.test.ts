import { describe, it, expect, beforeEach, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';

const holder = vi.hoisted(() => ({ db: null as any }));
vi.mock('../src/lib/db', async importOriginal => ({
  ...(await importOriginal<typeof import('../src/lib/db')>()),
  getDb: () => holder.db,
}));

import { attachAutoSync, initSchema, inTransaction, seedDefaultCategories } from '../src/lib/db';
import { DEFAULT_USER_ID, deleteUser } from '../src/lib/auth';
import { FinanceService } from '../src/lib/finance-service';
import { AiImportService } from '../src/lib/ai/import-service';
import { OfflineProvider } from '../src/lib/ai/offline-provider';
import * as exportRoute from '../src/app/api/export/route';

const ME = 'user_a';
const DAY = '2026-12-01';

let real: DatabaseSync;
/** The same database, except that write number `failAt` breaks, as it does when the connection drops. */
let db: DatabaseSync;
let writes: number;
let failAt: number;
let service: FinanceService;

beforeEach(() => {
  real = new DatabaseSync(':memory:');
  real.exec('PRAGMA foreign_keys = ON');
  initSchema(real);
  for (const id of [DEFAULT_USER_ID, ME]) {
    real.prepare('INSERT OR IGNORE INTO users (id, email, name) VALUES (?, ?, ?)').run(id, `${id}@test.local`, id);
  }
  seedDefaultCategories(real, DEFAULT_USER_ID);
  writes = 0;
  failAt = Infinity;
  db = {
    exec: (sql: string) => real.exec(sql),
    prepare: (sql: string) => {
      const stmt = real.prepare(sql);
      return {
        get: (...args: any[]) => stmt.get(...args),
        all: (...args: any[]) => stmt.all(...args),
        run: (...args: any[]) => {
          if (++writes === failAt) throw new Error('connection lost');
          return stmt.run(...args);
        },
      };
    },
  } as unknown as DatabaseSync;
  holder.db = db;
  service = new FinanceService(db);
});

const everything = () => {
  const tables = real.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as any[];
  return JSON.stringify(tables.map(t => [t.name, real.prepare(`SELECT * FROM "${t.name}"`).all()]));
};
const account = (openingBalance: number, type = 'savings', userId = ME) =>
  service.createAccount({ userId, name: `${type} account`, type, openingBalance })!.id as string;
const spend = (accountId: string, extra: object = {}) =>
  service.createTransaction({ userId: ME, accountId, type: 'expense', amount: 1000, date: DAY, merchantName: 'Shop', ...extra }) as any;
const move = (accountId: string, destinationAccountId: string, extra: object = {}) =>
  service.createTransaction({ userId: ME, accountId, destinationAccountId, type: 'transfer', amount: 1000, date: DAY, ...extra }) as any;
const loan = (accountId: string) => service.createLoan({
  userId: ME, accountId, name: 'Car', principal: 50000, outstandingPrincipal: 50000, interestRate: 0, tenureMonths: 10, startDate: DAY,
});
const splits = [{ categoryId: 'cat-food', amount: 400 }, { categoryId: 'cat-transport', amount: 600 }];

/** Each one sets up what it needs, and returns the operation to break. */
const operations: Record<string, () => () => unknown> = {
  'a new expense with splits and tags': () => { const a = account(90000); return () => spend(a, { splits, tags: ['x', 'y'] }); },
  'a transfer': () => { const a = account(90000), b = account(0); return () => move(a, b, { tags: ['x'] }); },
  'an edited expense': () => {
    const a = account(90000), b = account(90000), tx = spend(a, { splits, tags: ['x'] });
    return () => service.updateTransaction(tx.id, ME, { accountId: b, merchantName: 'Other', splits: [...splits].reverse(), tags: ['y'] });
  },
  'an edited transfer': () => { const a = account(90000), b = account(0), tx = move(a, b); return () => service.updateTransaction(tx.id, ME, { amount: 2000, tags: ['y'] }); },
  'a deleted transfer': () => { const a = account(90000), b = account(0), tx = move(a, b); return () => service.deleteTransaction(tx.id, ME); },
  'a restored transfer': () => {
    const a = account(90000), b = account(0), tx = move(a, b);
    service.deleteTransaction(tx.id, ME);
    return () => service.restoreTransaction(tx.transferGroupId, ME);
  },
  'a loan payment': () => { const a = account(90000), id = loan(a); return () => service.recordLoanPayment({ userId: ME, loanId: id, accountId: a, date: DAY }); },
  'a deleted loan payment': () => {
    const a = account(90000), card = account(0, 'credit_card');
    const paid = service.recordLoanPayment({ userId: ME, loanId: loan(card), accountId: a, date: DAY });
    return () => service.deleteTransaction(paid.transactionId, ME);
  },
  'a goal contribution': () => {
    const a = account(90000), goal = service.createGoal({ userId: ME, name: 'G', targetAmount: 1000, targetDate: DAY });
    return () => service.contributeToGoal(goal, ME, 1000, a);
  },
  'a subscription already paid': () => { const a = account(90000); return () => service.createSubscription({ userId: ME, name: 'S', amount: 1000, nextBillingDate: DAY, accountId: a, alreadyPaid: true }); },
  'a subscription payment': () => {
    const a = account(90000), id = service.createSubscription({ userId: ME, name: 'S', amount: 1000, nextBillingDate: DAY, accountId: a, autoDeduct: false });
    return () => service.recordSubscriptionPayment({ userId: ME, subscriptionId: id });
  },
  'a reconciliation': () => { const a = account(90000), tx = spend(a); return () => service.createReconciliation({ userId: ME, accountId: a, statementDate: DAY, statementBalance: 0, reconciledTransactionIds: [tx.id] }); },
  'a new default account': () => { account(90000); return () => service.createAccount({ userId: ME, name: 'B', type: 'cash', openingBalance: 0, isDefault: true }); },
  'another default account': () => { account(90000); const b = account(0); return () => service.setDefaultAccount(ME, b); },
  'a changed opening balance': () => { const a = account(90000); return () => service.updateAccount(a, ME, { openingBalance: 5 }); },
  'a deleted account': () => { const a = account(90000), b = account(0); spend(a, { splits, tags: ['x'] }); move(a, b); return () => service.deleteAccount(a, ME); },
  'a deleted tag': () => { spend(account(90000), { tags: ['x'] }); const tag = service.getTags(ME)[0]; return () => service.deleteTag(ME, tag.id); },
  'two tags merged': () => {
    spend(account(90000), { tags: ['x', 'y'] });
    const tag = service.getTags(ME).find(t => t.name === 'x');
    return () => service.updateTag(ME, tag.id, { name: 'y', color: '#000000' });
  },
  'a deleted profile': () => { spend(account(90000)); return () => deleteUser(ME); },
};

describe('When a write fails partway', () => {
  it.each(Object.keys(operations))('%s leaves nothing behind', name => {
    const run = operations[name]();
    const before = everything();
    let broken = 0;
    for (; ; broken++) {
      writes = 0;
      failAt = broken + 1;
      let failed = false;
      try { run(); } catch (err: any) {
        failed = true;
        expect(err.message).toBe('connection lost');
      }
      if (!failed) break;
      expect(everything(), `write ${failAt} failed`).toBe(before);
    }
    expect(broken).toBeGreaterThan(1); // it does write more than once
    expect(everything()).not.toBe(before);
  });

  it('an imported row is not posted while still open to post again', async () => {
    const a = account(1000000);
    const imports = new AiImportService(new OfflineProvider(), db, () => new Date('2026-06-15T12:00:00'));
    const batch = await imports.extract(ME, { accountId: a, kind: 'statement', source: { format: 'text', text: [
      'Statement Period: 01/05/2026 to 31/05/2026', 'Opening Balance: 10,000.00',
      '02/05/2026  SWIGGY ORDER        450.00 Dr   9,550.00', '05/05/2026  ACME SALARY       5,000.00 Cr  14,550.00',
      'Closing Balance: 14,550.00',
    ].join('\n') } });
    const ids = batch.rows.map(r => r.id);
    const state = () => ({
      posted: (real.prepare("SELECT COUNT(*) AS n FROM ai_import_rows WHERE status = 'posted'").get() as any).n,
      ledger: (real.prepare('SELECT COUNT(*) AS n FROM transactions').get() as any).n,
    });
    for (let n = 1; state().posted < 2; n++) {
      writes = 0;
      failAt = n;
      try { imports.confirm(ME, batch.id, ids); } catch { /* the user tries again */ }
      expect(state().ledger).toBe(state().posted);
    }
    expect(state()).toEqual({ posted: 2, ledger: 2 });
  });

  it('a backup is restored whole or not at all', async () => {
    const a = account(90000, 'savings', DEFAULT_USER_ID);
    const row = { ...service.getAccountById(a, DEFAULT_USER_ID), name: 'Restored' };
    const post = () => exportRoute.POST(new Request('http://localhost/api/export', {
      method: 'POST', headers: { cookie: 'apex_demo_mode=true' },
      body: JSON.stringify({ version: '2.0.0', data: { accounts: [row, { ...row, id: 'acc_2' }] } }),
    }));
    const before = everything();
    writes = 0;
    failAt = 2;
    expect((await post()).status).toBe(500);
    expect(everything()).toBe(before);
    failAt = Infinity;
    expect((await post()).status).toBe(200);
    expect(service.getAccounts(DEFAULT_USER_ID).map(x => x.name)).toEqual(['Restored', 'Restored']);
  });
});

describe('inTransaction', () => {
  const add = (name: string) => db.prepare("INSERT INTO tags (id, user_id, name) VALUES (?, ?, ?)").run(name, ME, name);
  const names = () => (real.prepare('SELECT name FROM tags ORDER BY name').all() as any[]).map(t => t.name);

  it('undoes an inner one that had finished when the outer one fails', () => {
    expect(() => inTransaction(db, () => {
      inTransaction(db, () => add('inner'));
      throw new Error('later');
    })).toThrow('later');
    expect(names()).toEqual([]);
    inTransaction(db, () => add('next'));
    expect(names()).toEqual(['next']);
  });

  it('refuses async work', async () => {
    expect(() => inTransaction(db, async () => { add('early'); })).toThrow(/async/);
    expect(names()).toEqual([]);
  });
});

describe('A connection that syncs with Turso', () => {
  it('never uses the get() of the driver, which keeps showing old data afterwards', () => {
    // Only happens against a real server, so this is a stand-in for the driver
    const rows = [{ n: 1 }];
    const turso: any = { sync() {}, prepare: () => ({ run() {}, get: () => ({ n: 0 }), all: (...args: any[]) => (args[0] === 'none' ? [] : rows) }) };
    attachAutoSync(turso);
    expect(turso.prepare('SELECT 1').get()).toEqual({ n: 1 });
    expect(turso.prepare('SELECT 1').get('none')).toBeUndefined();
  });
});
