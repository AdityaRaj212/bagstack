import { describe, it, expect, beforeEach, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';

const holder = vi.hoisted(() => ({ db: null as unknown }));
vi.mock('../src/lib/db', async importOriginal => ({
  ...(await importOriginal<typeof import('../src/lib/db')>()),
  getDb: () => holder.db,
}));

import { initSchema, seedDefaultCategories } from '../src/lib/db';
import { DEFAULT_USER_ID } from '../src/lib/auth';
import { FinanceService } from '../src/lib/finance-service';
import { transferAccounts } from '../src/lib/transfer-accounts';
import { processCsvRows } from '../src/lib/csv-importer';
import * as transactionsRoute from '../src/app/api/transactions/route';
import * as importRoute from '../src/app/api/import/route';

// Same first eight characters, as real generated ids have.
const ME = 'user_1766000000001_aaaa';
const OTHER = 'user_1766000000002_bbbb';
const DAY = '2026-12-01';

let db: DatabaseSync;
let service: FinanceService;

const account = (userId: string, type = 'savings', openingBalance = 1000000) =>
  (service.createAccount({ userId, name: `${type} account`, type, openingBalance }) as any).id as string;
const balance = (id: string) =>
  (db.prepare('SELECT current_balance AS b FROM accounts WHERE id = ?').get(id) as any).b as number;
const count = (table: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as any).n as number;
const expense = (userId: string, accountId: string, amount = 5000, extra: object = {}) =>
  service.createTransaction({ userId, accountId, type: 'expense', amount, date: DAY, ...extra }) as any;

beforeEach(() => {
  db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  holder.db = db;
  initSchema(db);
  const addUser = db.prepare('INSERT OR IGNORE INTO users (id, email, name) VALUES (?, ?, ?)');
  addUser.run(DEFAULT_USER_ID, 'demo@test.local', 'Demo');
  addUser.run(ME, 'me@test.local', 'Me');
  addUser.run(OTHER, 'other@test.local', 'Other');
  seedDefaultCategories(db, DEFAULT_USER_ID);
  service = new FinanceService(db);
});

describe('Loan payments', () => {
  const loan = (accountId: string) => service.createLoan({
    userId: ME, accountId, name: 'Car', principal: 1000000, outstandingPrincipal: 1000000,
    interestRate: 0, tenureMonths: 10, startDate: '2026-01-01',
  });
  const outstanding = (id: string) =>
    (db.prepare('SELECT outstanding_principal AS o FROM loans WHERE id = ?').get(id) as any).o;

  it('reduces the loan when it is paid from the account it is linked to', () => {
    const bank = account(ME);
    const id = loan(bank);
    const result = service.recordLoanPayment({ userId: ME, loanId: id, accountId: bank, amount: 100000, date: DAY });

    expect(result.newOutstandingPrincipal).toBe(900000);
    expect(outstanding(id)).toBe(900000);
    expect(balance(bank)).toBe(900000);
    expect(db.prepare('SELECT transaction_id FROM loan_payments').get()).toEqual({ transaction_id: result.transactionId });

    service.deleteTransaction(result.transactionId, ME);
    expect(outstanding(id)).toBe(1000000);
    expect(balance(bank)).toBe(1000000);
  });

  it('reports a payment it could not record', () => {
    const bank = account(ME);
    const id = loan(bank);
    db.exec('DROP TABLE loan_payments');
    expect(() => service.recordLoanPayment({ userId: ME, loanId: id, accountId: bank, amount: 100000, date: DAY })).toThrow();
  });

  it.each(['loan', 'liability'])('lowers what is owed on a %s account when it is repaid', type => {
    const bank = account(ME);
    const debt = account(ME, type, 50000);
    service.createTransaction({ userId: ME, accountId: bank, destinationAccountId: debt, type: 'transfer', amount: 10000, date: DAY });
    expect(balance(debt)).toBe(40000);
    expense(ME, debt, 2500); // interest charged to it
    expect(balance(debt)).toBe(42500);
  });
});

describe('Editing a transfer', () => {
  let from: string, to: string, transfer: any;
  beforeEach(() => {
    from = account(ME);
    to = account(ME, 'savings', 5000);
    transfer = service.createTransaction({ userId: ME, accountId: from, destinationAccountId: to, type: 'transfer', amount: 1000, date: DAY });
  });

  it('keeps its direction when the received half is edited', () => {
    service.updateTransaction(transfer.linkedId, ME, { notes: 'rent' });
    expect([balance(from), balance(to)]).toEqual([999000, 6000]);

    // What the edit dialog shows, and sends back, for either half
    for (const [id, amount] of [[transfer.id, 3000], [transfer.linkedId, 2000]] as const) {
      const shown = transferAccounts(service.getTransactionById(id, ME) as any);
      expect(shown).toEqual({ from, to });
      service.updateTransaction(id, ME, { accountId: shown.from, destinationAccountId: shown.to, type: 'transfer', amount });
      expect([balance(from), balance(to)]).toEqual([1000000 - amount, 5000 + amount]);
    }
  });

  it.each(['id', 'linkedId'])('can still be reversed or moved to another account (%s)', half => {
    service.updateTransaction(transfer[half], ME, { accountId: to, destinationAccountId: from });
    expect([balance(from), balance(to)]).toEqual([1001000, 4000]);

    const third = account(ME, 'savings', 0);
    service.updateTransaction(transfer[half], ME, { accountId: from, destinationAccountId: third });
    expect([balance(from), balance(to), balance(third)]).toEqual([999000, 5000, 1000]);
  });
});

describe('Amounts and dates', () => {
  const bad = [10.5, -500, 0, NaN, Infinity, '1000', null, 2 ** 53];

  it.each(bad)('refuses %s as an amount, and changes nothing', amount => {
    const bank = account(ME);
    const second = account(ME);
    const tx = expense(ME, bank);
    const loan = service.createLoan({ userId: ME, accountId: bank, name: 'L', principal: 1000, outstandingPrincipal: 1000, interestRate: 0, tenureMonths: 1, startDate: DAY });
    const goal = service.createGoal({ userId: ME, name: 'G', targetAmount: 1000, targetDate: DAY });
    const tables = ['transactions', 'subscriptions', 'recurring_transactions', 'budgets', 'goals', 'loans', 'loan_payments', 'investments', 'merchants'];
    const before = tables.map(count);
    const a = amount as any;

    const writes: Array<() => unknown> = [
      () => expense(ME, bank, a, { merchantName: 'Shop' }),
      () => service.createTransaction({ userId: ME, accountId: bank, destinationAccountId: second, type: 'transfer', amount: a, date: DAY }),
      () => service.updateTransaction(tx.id, ME, { amount: a }),
      () => service.createSubscription({ userId: ME, name: 'S', amount: a, nextBillingDate: DAY, accountId: bank, alreadyPaid: true }),
      () => service.createRecurring({ userId: ME, accountId: bank, type: 'expense', amount: a, frequency: 'monthly', nextDate: DAY }),
      () => service.createBudget({ userId: ME, categoryId: 'cat-food', amount: a }),
      () => service.createGoal({ userId: ME, name: 'G2', targetAmount: a, targetDate: DAY }),
      () => service.updateGoal(goal, ME, { targetAmount: a }),
      () => service.contributeToGoal(goal, ME, a),
      () => service.createLoan({ userId: ME, accountId: bank, name: 'L2', principal: a, outstandingPrincipal: 1, interestRate: 0, tenureMonths: 1, startDate: DAY }),
      () => service.createInvestment({ userId: ME, accountId: bank, symbol: 'X', name: 'X', assetType: 'stock', quantity: 1, costBasis: 100, currentPrice: a }),
    ];
    for (const write of writes) expect(write, write.toString()).toThrow(/minor units|greater than zero/);
    if (amount !== null) { // no amount means the usual instalment
      expect(() => service.recordLoanPayment({ userId: ME, loanId: loan, accountId: bank, amount: a })).toThrow(/minor units|greater than zero/);
    }

    expect(tables.map(count)).toEqual(before);
    expect(balance(bank)).toBe(995000);
  });

  it('allows a negative opening balance but not a fractional one', () => {
    expect(balance(account(ME, 'savings', -5000))).toBe(-5000);
    expect(() => account(ME, 'savings', 10.5)).toThrow(/minor units/);
    expect(() => service.updateAccount(account(ME), ME, { openingBalance: NaN })).toThrow(/minor units/);
  });

  it.each(['2026-02-30', '01/12/2026', '', '2026-13-01'])('refuses %j as a date', date => {
    const bank = account(ME);
    const tx = expense(ME, bank);
    expect(() => expense(ME, bank, 100, { date })).toThrow(/valid date/);
    expect(() => service.updateTransaction(tx.id, ME, { date })).toThrow(/valid date/);
  });

  it('refuses an unknown type, which no balance would count', () => {
    const bank = account(ME);
    const tx = expense(ME, bank);
    expect(() => expense(ME, bank, 100, { type: 'gift' })).toThrow(/type/);
    expect(() => service.updateTransaction(tx.id, ME, { type: 'gift' as any })).toThrow(/type/);
  });

  it('skips a CSV row with an impossible date instead of stopping the import halfway', () => {
    const mapping = { dateColumn: 'Date', descriptionColumn: 'Text', amountColumn: 'Amount' };
    const rows = [{ Date: '31/02/2026', Text: 'Bad', Amount: '-10' }, { Date: '28/02/2026', Text: 'Good', Amount: '-20' }];
    expect(processCsvRows(rows, mapping as any).map(r => r.description)).toEqual(['Good']);
  });

  it('gives every split its own id, however many are saved at once', () => {
    const bank = account(ME);
    const splits = Array.from({ length: 1000 }, () => ({ categoryId: 'cat-food', amount: 1 }));
    const tx = expense(ME, bank, 1000, { splits });
    service.updateTransaction(tx.id, ME, { splits });
    expect(count('transaction_splits')).toBe(1000);
    expect(balance(bank)).toBe(999000);
  });

  it('keeps splits equal to the total when a transaction is edited', () => {
    const bank = account(ME);
    const tx = expense(ME, bank, 1000, { splits: [{ categoryId: 'cat-food', amount: 400 }, { categoryId: 'cat-transport', amount: 600 }] });
    const split = (a: number, b: number) => [{ categoryId: 'cat-food', amount: a }, { categoryId: 'cat-transport', amount: b }];

    expect(() => service.updateTransaction(tx.id, ME, { amount: 2000 })).toThrow(/split/i);
    expect(() => service.updateTransaction(tx.id, ME, { splits: split(400, 700) })).toThrow(/split/i);
    expect(balance(bank)).toBe(999000);

    const edited = service.updateTransaction(tx.id, ME, { amount: 2000, splits: split(500, 1500) }) as any;
    expect(edited.splits.map((s: any) => s.amount)).toEqual([500, 1500]);
    expect(service.updateTransaction(tx.id, ME, { notes: 'lunch' })!.notes).toBe('lunch');
  });
});

describe('Another user\'s accounts and categories', () => {
  it('cannot be used in anything I save', () => {
    const mine = account(ME);
    const theirs = account(OTHER);
    const theirCategory = (service.createCategory(OTHER, { name: 'Private' }) as any).id;
    const tx = expense(ME, mine);
    const transfer = service.createTransaction({ userId: ME, accountId: mine, destinationAccountId: account(ME), type: 'transfer', amount: 100, date: DAY }) as any;
    const tables = ['transactions', 'subscriptions', 'recurring_transactions', 'budgets', 'loans', 'investments', 'reconciliations'];
    const before = tables.map(count);

    const writes: Array<() => unknown> = [
      () => expense(ME, theirs),
      () => expense(ME, mine, 100, { categoryId: theirCategory }),
      () => expense(ME, mine, 100, { splits: [{ categoryId: theirCategory, amount: 100 }] }),
      () => service.updateTransaction(tx.id, ME, { accountId: theirs }),
      () => service.updateTransaction(tx.id, ME, { categoryId: theirCategory }),
      () => service.updateTransaction(tx.id, ME, { splits: [{ categoryId: theirCategory, amount: 5000 }] }),
      () => service.updateTransaction(transfer.id, ME, { destinationAccountId: theirs }),
      () => service.updateTransaction(transfer.id, ME, { accountId: theirs }),
      () => service.createSubscription({ userId: ME, name: 'S', amount: 100, nextBillingDate: DAY, accountId: theirs }),
      () => service.createSubscription({ userId: ME, name: 'S', amount: 100, nextBillingDate: DAY, accountId: mine, categoryId: theirCategory }),
      () => service.createRecurring({ userId: ME, accountId: theirs, type: 'expense', amount: 100, frequency: 'monthly', nextDate: DAY }),
      () => service.createBudget({ userId: ME, categoryId: theirCategory, amount: 100 }),
      () => service.createLoan({ userId: ME, accountId: theirs, name: 'L', principal: 100, outstandingPrincipal: 100, interestRate: 0, tenureMonths: 1, startDate: DAY }),
      () => service.createInvestment({ userId: ME, accountId: theirs, symbol: 'X', name: 'X', assetType: 'stock', quantity: 1, costBasis: 100, currentPrice: 100 }),
      () => service.createReconciliation({ userId: ME, accountId: theirs, statementDate: DAY, statementBalance: 0, reconciledTransactionIds: [tx.id] }),
    ];
    for (const write of writes) expect(write, write.toString()).toThrow(/not found/);

    expect(tables.map(count)).toEqual(before);
    expect(balance(theirs)).toBe(1000000);
    expect((service.getTransactionById(tx.id, ME) as any).reconciled).toBe(0);
  });

  it('are not shared through the categories the app creates for goals and subscriptions', () => {
    for (const userId of [ME, OTHER]) {
      const bank = account(userId);
      const goal = service.createGoal({ userId, name: 'Trip', targetAmount: 10000, targetDate: '2027-01-01' });
      service.contributeToGoal(goal, userId, 1000, bank);
      service.createSubscription({ userId, name: 'Music', amount: 100, nextBillingDate: '2027-01-01', accountId: bank, alreadyPaid: true });
      const owners = db.prepare(`
        SELECT DISTINCT c.user_id AS owner FROM transactions t JOIN categories c ON c.id = t.category_id WHERE t.user_id = ?
      `).all(userId);
      expect(owners).toEqual([{ owner: userId }]);
    }
  });
});

describe('PUT /api/transactions', () => {
  const put = (body: object) => transactionsRoute.PUT(new Request('http://localhost/api/transactions', {
    method: 'PUT', headers: { cookie: 'apex_demo_mode=true' }, body: JSON.stringify(body),
  }));

  it('answers bad input with 400 and someone else\'s account with 404', async () => {
    const tx = expense(DEFAULT_USER_ID, account(DEFAULT_USER_ID));
    const theirs = account(OTHER);
    expect((await put({ id: tx.id, amount: -500 })).status).toBe(400);
    expect((await put({ id: tx.id, accountId: theirs })).status).toBe(404);
    expect((await put({ id: tx.id, amount: 700 })).status).toBe(200);
    expect(balance(theirs)).toBe(1000000);
  });
});

describe('Spending more than an account holds', () => {
  const refusal = /^Not enough money in savings account\. It has ₹500, so this is ₹200 short\.$/;

  it('is refused before anything is saved, wherever it starts', () => {
    const bank = account(ME, 'savings', 50000);
    const card = account(ME, 'credit_card', 0);
    const other = account(ME, 'cash', 0);
    const loan = service.createLoan({ userId: ME, accountId: card, name: 'L', principal: 100000, outstandingPrincipal: 100000, interestRate: 0, tenureMonths: 1, startDate: DAY });
    const goal = service.createGoal({ userId: ME, name: 'G', targetAmount: 100000, targetDate: DAY });
    const sub = service.createSubscription({ userId: ME, name: 'Gym', amount: 70000, nextBillingDate: DAY, accountId: bank, autoDeduct: false });
    const tables = ['transactions', 'merchants', 'subscriptions', 'loan_payments'];
    const before = tables.map(count);

    const writes: Array<() => unknown> = [
      () => expense(ME, bank, 70000, { merchantName: 'Shop' }),
      () => service.createTransaction({ userId: ME, accountId: bank, destinationAccountId: other, type: 'transfer', amount: 70000, date: DAY }),
      () => service.recordLoanPayment({ userId: ME, loanId: loan, accountId: bank, amount: 70000, date: DAY }),
      () => service.contributeToGoal(goal, ME, 70000, bank),
      () => service.recordSubscriptionPayment({ userId: ME, subscriptionId: sub }),
      () => service.createSubscription({ userId: ME, name: 'S', amount: 70000, nextBillingDate: DAY, accountId: bank, alreadyPaid: true }),
    ];
    for (const write of writes) expect(write, write.toString()).toThrow(refusal);

    expect(tables.map(count)).toEqual(before);
    expect([balance(bank), balance(other), balance(card)]).toEqual([50000, 0, 0]);
    expect((service.getGoals(ME) as any[])[0].current_amount).toBe(0);
  });

  it('allows spending all of it, and lets a card or loan owe more', () => {
    const bank = account(ME, 'savings', 50000);
    expense(ME, bank, 50000);
    expect(balance(bank)).toBe(0);
    expect(() => expense(ME, bank, 1)).toThrow(/Not enough money/);
    for (const type of ['credit_card', 'loan', 'liability']) {
      const debt = account(ME, type, 0);
      expense(ME, debt, 70000);
      expect(balance(debt)).toBe(70000);
    }
  });

  it('is refused when an edit causes it', () => {
    const bank = account(ME, 'savings', 50000);
    const empty = account(ME, 'cash', 0);
    const spent = expense(ME, bank, 40000);
    const earned = service.createTransaction({ userId: ME, accountId: empty, type: 'income', amount: 1000, date: DAY }) as any;
    const moved = service.createTransaction({ userId: ME, accountId: bank, destinationAccountId: empty, type: 'transfer', amount: 5000, date: DAY }) as any;
    expense(ME, empty, 6000);

    const edits: Array<() => unknown> = [
      () => service.updateTransaction(spent.id, ME, { amount: 60000 }),
      () => service.updateTransaction(spent.id, ME, { accountId: empty }),
      () => service.updateTransaction(earned.id, ME, { amount: 500 }),
      () => service.updateTransaction(earned.id, ME, { type: 'expense' }),
      () => service.updateTransaction(moved.id, ME, { amount: 20000 }),
      () => service.updateTransaction(moved.id, ME, { amount: 1000 }), // already spent where it arrived
      () => service.updateTransaction(moved.id, ME, { accountId: empty, destinationAccountId: bank }),
    ];
    for (const edit of edits) expect(edit, edit.toString()).toThrow(/Not enough money/);
    expect([balance(bank), balance(empty)]).toEqual([5000, 0]);

    service.updateTransaction(spent.id, ME, { amount: 45000 }); // counts the 40000 it gives back
    expect(balance(bank)).toBe(0);
  });

  it('still lets an account that is already below zero be corrected', () => {
    const bank = account(ME, 'savings', 50000);
    const tx = expense(ME, bank, 40000);
    service.updateAccount(bank, ME, { openingBalance: 10000 });
    expect(balance(bank)).toBe(-30000);

    service.updateTransaction(tx.id, ME, { notes: 'rent' });
    service.updateTransaction(tx.id, ME, { amount: 35000 });
    service.createTransaction({ userId: ME, accountId: bank, type: 'income', amount: 1000, date: DAY });
    expect(balance(bank)).toBe(-24000);
    expect(() => service.updateTransaction(tx.id, ME, { amount: 36000 })).toThrow(/Not enough money/);
  });

  it('leaves an automatic subscription due until the money is there', () => {
    const bank = account(ME, 'savings', 0);
    service.createSubscription({ userId: ME, name: 'Gym', amount: 1000, billingFrequency: 'yearly', nextBillingDate: DAY, accountId: bank });
    const due = () => (service.getSubscriptions(ME).subscriptions[0] as any).next_billing_date;
    expect([due(), balance(bank)]).toEqual([DAY, 0]);

    service.createTransaction({ userId: ME, accountId: bank, type: 'income', amount: 1500, date: DAY });
    expect([due(), balance(bank)]).toEqual(['2027-12-01', 500]);
  });

  it('is told to the person adding it, but does not stop a CSV import of past transactions', async () => {
    const bank = account(DEFAULT_USER_ID, 'savings', 50000);
    const post = (route: { POST: (req: Request) => Promise<Response> }, body: object) => route.POST(new Request('http://localhost/api', {
      method: 'POST', headers: { cookie: 'apex_demo_mode=true' }, body: JSON.stringify(body),
    }));
    const entry = { accountId: bank, type: 'expense', amount: 70000, date: DAY };

    for (const body of [entry, { ...entry, skipBalanceCheck: true }]) {
      const refused = await post(transactionsRoute, body);
      expect(refused.status).toBe(400);
      expect((await refused.json()).error).toMatch(refusal);
    }

    const imported = await post(importRoute, {
      action: 'execute', accountId: bank, csvText: 'Date,Text,Amount\n02/12/2026,Rent,-700\n01/12/2026,Salary,900',
      mapping: { dateColumn: 'Date', descriptionColumn: 'Text', amountColumn: 'Amount' },
    });
    expect((await imported.json()).importedCount).toBe(2);
    expect(balance(bank)).toBe(70000);
  });
});
