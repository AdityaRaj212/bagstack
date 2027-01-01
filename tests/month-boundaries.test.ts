import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initSchema, seedDefaultCategories } from '../src/lib/db';
import { FinanceService } from '../src/lib/finance-service';
import { formatPeriod } from '../src/lib/date';
import { formatShortRupees } from '../src/lib/money';

function setup() {
  const db = new DatabaseSync(':memory:');
  initSchema(db);
  db.prepare("INSERT INTO users (id, email, name) VALUES ('u1', 'u1@example.test', 'Test')").run();
  seedDefaultCategories(db, 'u1');
  const service = new FinanceService(db);
  const account = service.createAccount({ userId: 'u1', name: 'Bank', type: 'savings', openingBalance: 0 });
  return { service, accountId: account!.id as string };
}

describe("months in India's time zone", () => {
  const originalTz = process.env.TZ;

  beforeEach(() => {
    process.env.TZ = 'Asia/Kolkata';
    vi.useFakeTimers({ now: new Date('2026-12-26T12:00:00+05:30'), toFake: ['Date'] });
  });

  afterEach(() => {
    vi.useRealTimers();
    if (originalTz === undefined) delete process.env.TZ;
    else process.env.TZ = originalTz;
  });

  it("puts each month's money under that month in the cash flow chart", () => {
    expect(new Date(2026, 11, 1).getTimezoneOffset()).toBe(-330);

    const { service, accountId } = setup();
    service.createTransaction({ userId: 'u1', accountId, type: 'income', amount: 7000000, date: '2026-12-01' });
    service.createTransaction({ userId: 'u1', accountId, type: 'expense', amount: 170000, date: '2026-11-30' });

    const trend = service.getMonthlyCashFlowTrend('u1', 3);
    expect(trend.map(t => [t.month, t.monthLabel, t.income, t.expense])).toEqual([
      ['2026-10', 'Oct 26', 0, 0],
      ['2026-11', 'Nov 26', 0, 170000],
      ['2026-12', 'Dec 26', 7000000, 0],
    ]);
  });

  it('lists the first loan payment in the month after the loan starts', () => {
    const { schedule } = setup().service.calculateLoanAmortization(1200000, 0, 12, '2026-12-05');
    expect([schedule[0].paymentDate, schedule[1].paymentDate, schedule[11].paymentDate]).toEqual(['2027-01', '2027-02', '2027-12']);
  });

  it.each([
    ['2026-12-31', '2026-11-10', '2026-12-10'],
    ['2027-03-30', '2027-02-10', '2027-03-10'],
    ['2027-01-15', '2026-12-10', '2027-01-10'],
  ])('compares spending on %s with the month before it', (today, lastMonth, thisMonth) => {
    vi.setSystemTime(new Date(`${today}T12:00:00+05:30`));
    const { service, accountId } = setup();
    service.createTransaction({ userId: 'u1', accountId, type: 'expense', amount: 100000, date: lastMonth, skipBalanceCheck: true });
    service.createTransaction({ userId: 'u1', accountId, type: 'expense', amount: 150000, date: thisMonth, skipBalanceCheck: true });
    expect(service.getDeterministicInsights('u1')).toContainEqual(
      expect.objectContaining({ title: 'Spending is up', description: 'You have spent ₹500 more this month than last month.' })
    );
  });

  it('labels amounts in rupees, not paise', () => {
    expect(formatShortRupees(6830000)).toBe('+₹68k'); // ₹68,300
    expect(formatShortRupees(-12000000)).toBe('-₹1.2L');
    expect(formatShortRupees(9999900)).toBe('+₹1L');
    expect(formatShortRupees(3400000000)).toBe('+₹3.4Cr');
    expect(formatShortRupees(-45000)).toBe('-₹450');
    expect(formatShortRupees(0)).toBe('₹0');
  });
});

describe('periods in words', () => {
  it.each([
    ['2026-11-01', '2026-11-30', 'Nov 2026'],
    ['2028-02-01', '2028-02-28', '1 Feb to 28 Feb 2028'], // a leap year
    ['2026-01-01', '2026-12-31', '2026'],
    ['2026-12-01', '2026-12-26', '1 Dec to 26 Dec 2026'],
    ['2025-12-28', '2026-01-03', '28 Dec 2025 to 3 Jan 2026'],
    ['2026-05-10', '2026-05-10', '10 May 2026'],
  ])('%s to %s is "%s"', (start, end, words) => {
    expect(formatPeriod(start, end)).toBe(words);
  });
});
