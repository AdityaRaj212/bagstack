import { describe, expect, it } from 'vitest';
import { BANKS, parseStatement, parseStatementText, StatementError, type BankProfile, type ParsedStatement, type ParseOptions } from '../src/lib/statements';
import { otherBank } from '../src/lib/statements/banks/other';
import { payeeOf } from '../src/lib/statements/narration';
import { readPdf } from '../src/lib/statements/pdf-text';
import type { ColumnRole } from '../src/lib/statements/types';
import { readDate, readFigure, readPeriod, toIsoDate } from '../src/lib/statements/values';
import { PdfWriter } from './eval/statements/pdf-writer';
import { randomStatement } from './eval/statements/random';
import { BAD_SAMPLES, letter, lockedStatement, SAMPLES, sbiTwoAccounts, sbiWithoutTransactions, scan, unknownBank } from './eval/statements/samples';

const problem = async (pdf: Uint8Array, options?: ParseOptions) => {
  const error = await parseStatement(pdf, options).then(() => null, e => e);
  expect(error).toBeInstanceOf(StatementError);
  return error as StatementError;
};
const asExpected = (s: ParsedStatement) => ({
  opening: s.openingBalance, closing: s.closingBalance, period: s.periodStart ? [s.periodStart, s.periodEnd] : null, rows: s.transactions,
});

describe('statements the parser should read', () => {
  it.each(SAMPLES.map(s => [s.title, s] as const))('%s', async (_, sample) => {
    const statement = await parseStatement(sample.pdf);
    expect([statement.bank, statement.layout]).toEqual([sample.bank, sample.layout]);
    expect(asExpected(statement)).toEqual(sample.expected);
  });

  // What is wrong with these is for the balance check to find; see statement-import.test.ts
  it.each(BAD_SAMPLES.map(s => [s.title, s] as const))('as printed, even when it is wrong: %s', async (_, sample) => {
    expect(asExpected(await parseStatement(sample.pdf))).toEqual(sample.expected);
  });
});

describe('statements that need something from the user', () => {
  it('asks for the password of a locked PDF, and says when it is wrong', async () => {
    const pdf = lockedStatement('SAMP0101');
    expect((await problem(pdf)).code).toBe('password_needed');
    expect((await problem(pdf, { password: 'nope' })).code).toBe('password_wrong');
    expect((await parseStatement(pdf, { password: 'SAMP0101' })).transactions).toHaveLength(1);
  });

  it('asks for the year when none is printed, and follows it back over the new year', async () => {
    for (const newestFirst of [false, true]) {
      const { pdf, expected } = unknownBank({ years: false, newestFirst });
      expect((await problem(pdf)).code).toBe('year_needed');
      const { transactions } = await parseStatement(pdf, { year: 2026 });
      expect(transactions).toEqual(expected.rows);
    }
  });

  it('asks which account to read when there are several', async () => {
    const pdf = sbiTwoAccounts();
    const error = await problem(pdf);
    expect(error.code).toBe('account_needed');
    expect(error.accounts).toEqual([
      { label: 'DL/TL ACCOUNT ending 9876', transactions: 1 },
      { label: 'SAVING ACCOUNT ending 1234', transactions: 3 },
    ]);
    const savings = SAMPLES.find(s => s.id === 'sbi-yono')!;
    expect(asExpected(await parseStatement(pdf, { account: 1 }))).toEqual(savings.expected);
    expect((await parseStatement(pdf, { account: 0 })).openingBalance).toBe('947490.00');
  });
});

describe('the currency of a statement', () => {
  const printed = async (...above: string[]) => {
    const pdf = new PdfWriter().addPage();
    above.forEach((line, i) => pdf.text(30, 40 + i * 12, line));
    ['Date', 'Narration', 'Debit', 'Credit', 'Balance'].forEach((heading, i) => pdf.text([30, 90, 330, 400, 470][i], 90, heading));
    pdf.text(30, 110, '02/04/2026').text(90, 110, 'SAMPLE DAIRY').text(330, 110, '64.00').text(470, 110, '936.00');
    return (await parseStatement(pdf.bytes())).currency;
  };

  it('is rupees for an Indian bank, unless the statement prints another', async () => {
    for (const { id, pdf } of [...SAMPLES.filter(s => s.bank !== 'other'), unknownBank()]) expect([id, (await parseStatement(pdf)).currency]).toEqual([id, 'INR']);
    expect(await printed('IFSC : SSCB0000001', 'Currency : USD')).toBe('USD');
    expect(await printed('Statement of Transactions in Current Account 0001 in USD for the period April 1, 2026 - April 30, 2026')).toBe('USD');
  });

  it('is left open when nothing tells', async () => {
    expect(await printed('SAMPLE BANK OF SOMEWHERE', 'Currency risk is explained overleaf')).toBeNull();
  });
});

describe('files the parser cannot read', () => {
  it.each([
    ['a scan', scan(), 'no_text'],
    ['a letter', letter(), 'table_not_found'],
    ['a statement without transactions', sbiWithoutTransactions(), 'no_transactions'],
    ['something that is not a PDF', new TextEncoder().encode('hello'), 'not_a_pdf'],
  ] as const)('%s', async (_, pdf, code) => {
    expect((await problem(pdf)).code).toBe(code);
  });
});

describe('every bank profile', () => {
  const layouts = BANKS.flatMap(bank => bank.layouts.map(layout => [`${bank.id}/${layout.id}`, bank, layout] as const));

  it.each(layouts)('%s describes a table the parser can use', (_, bank, layout) => {
    const count = (role: ColumnRole) => layout.columns.filter(c => c.role === role && !c.optional).length;
    expect([count('date'), count('narration'), count('balance')]).toEqual([1, 1, 1]);
    expect([count('debit'), count('credit'), count('amount')]).toEqual(count('amount') ? [0, 0, 1] : [1, 1, 0]);
    expect(bank.ifscPrefix).toMatch(/^[A-Z]{4}$/);
    expect(bank.letterheads.length).toBeGreaterThan(0);
  });

  it('has an id and an IFSC prefix of its own', () => {
    for (const ids of [BANKS.map(b => b.id), BANKS.map(b => b.ifscPrefix), layouts.map(([id]) => id)]) expect(new Set(ids).size).toBe(ids.length);
  });

  // New banks are covered as soon as they are in BANKS
  const unknown = { ...otherBank(BANKS), ifscPrefix: 'SSCB' };
  it.each([...layouts, ...unknown.layouts.map(layout => [`other/${layout.id}`, unknown, layout] as const)])('%s is read exactly, however it is spaced', async (_, bank, layout) => {
    const squash = (text: string) => text.replace(/\s/g, '');
    for (let seed = 1; seed <= 15; seed++) {
      const { pdf, opening, closing, rows } = randomStatement(bank, layout, seed);
      const read = await parseStatement(pdf);
      expect([seed, read.bank, read.layout, read.openingBalance, read.closingBalance]).toEqual([seed, bank.id, layout.id, opening, closing]);
      expect(read.transactions.map(({ payee: _payee, ...t }) => ({ ...t, narration: squash(t.narration) }))).toEqual(rows.map(r => ({ ...r, narration: squash(r.narration) })));
    }
  });

  it('is all it takes to support another bank', async () => {
    const pdf = new PdfWriter().addPage().text(30, 40, 'SAMPLE GRAMIN BANK').text(30, 60, 'You had 1,000.00');
    ['On', 'What for', 'Gone', 'Come', 'Left'].forEach((heading, i) => pdf.text([30, 90, 330, 400, 470][i], 90, heading));
    pdf.text(30, 110, '02/04/2026').text(90, 110, 'SAMPLE DAIRY').text(330, 110, '64.00').text(470, 110, '936.00');
    expect((await problem(pdf.bytes())).code).toBe('table_not_found');

    const columns = (['date', 'narration', 'debit', 'credit', 'balance'] as const).map((role, i) => ({ role, headings: [['On', 'What for', 'Gone', 'Come', 'Left'][i]] }));
    const gramin: BankProfile = {
      id: 'gramin', name: 'Sample Gramin Bank', ifscPrefix: 'SSGB', letterheads: ['Sample Gramin Bank'],
      layouts: [{ id: 'passbook', name: 'passbook', columns, openingLabels: ['You had'] }],
    };
    const read = await parseStatement(pdf.bytes(), {}, [...BANKS, gramin]);
    expect(read).toMatchObject({ readAs: 'Sample Gramin Bank, passbook', openingBalance: '1000.00' });
    expect(read.transactions).toMatchObject([{ date: '2026-04-02', direction: 'debit', amount: '64.00', balance: '936.00', payee: 'SAMPLE DAIRY' }]);
  });
});

describe('printed values', () => {
  it.each([
    ['1,234.50', '1234.50', null],
    ['12,34,567.89', '1234567.89', null],
    ['.00', '0.00', null],
    ['-1,234.50', '-1234.50', null],
    ['1,234.50-', '-1234.50', null],
    ['(1,234.50)', '-1234.50', null],
    ['-0.00', '0.00', null],
    ['\u20b9 1,234.50', '1234.50', null],
    ['Rs. 1,234.50', '1234.50', null],
    ['1,234.50Cr', '1234.50', 'cr'],
    ['1,234.50 (Dr)', '1234.50', 'dr'],
  ])('reads the figure %s', (text, value, marker) => {
    expect(readFigure(text)).toEqual({ value, marker });
  });

  it.each(['1234', '12/04/2026', '12.5', '0.125', 'N1234.50', '1,2345.00', ''])('does not take "%s" for a figure', text => {
    expect(readFigure(text)).toBeNull();
  });

  it.each(['01/04/2026', '1/4/26', '01-04-2026', '01.04.2026', '1 Apr 2026', '01-Apr-26', '01APR2026', 'April 1, 2026', '2026-04-01'])('reads the date %s', text => {
    expect(readDate(text)).toEqual({ day: 1, month: 4, year: 2026 });
  });

  it('knows when a date has no year, reads as an amount or is not in the calendar', () => {
    expect(readDate('1 Apr')).toEqual({ day: 1, month: 4, year: null });
    expect([readDate('12.04'), readDate('13/13/2026'), readDate('Apr'), readDate('5 Nights')]).toEqual([null, null, null, null]);
    expect(toIsoDate({ day: 29, month: 2 }, 2028)).toBe('2028-02-29');
    expect(toIsoDate({ day: 29, month: 2 }, 2026)).toBeNull();
  });

  it.each([
    'Statement period 01/04/2026 to 30/04/2026', 'From : 01-04-2026 To : 30-04-2026', 'for the period April 1, 2026 - April 30, 2026', 'Account Statement from 1 Apr 2026 to 30 Apr 2026',
  ])('reads the period in "%s"', text => {
    expect(readPeriod(text)).toEqual(['2026-04-01', '2026-04-30']);
  });

  it('keeps cells apart that are printed edge to edge', async () => {
    const pdf = new PdfWriter().addPage().text(30, 40, '12/04/202643,192.94').text(30, 60, '10 May 202610 May 2026').text(30, 80, 'N20260412 12/04/2026').bytes();
    expect((await readPdf(pdf))[0].map(word => word.text)).toEqual(['12/04/2026', '43,192.94', '10', 'May', '2026', '10', 'May', '2026', 'N20260412', '12/04/2026']);
  });
});

describe('who a transaction was with', () => {
  it.each([
    ['UPI-ASHA RAO-ASHA.RAO@OKHDFCBANK-HDFC0000314-120555000001-DINNER', 'ASHA RAO'],
    ['UPI/DR/609312345678/SWIGGY/YESB/swiggy@yb/Payment', 'SWIGGY'],
    ['UPI/P2M/645900000000/Sample Services Indi/UPI/AXIS BANK', 'Sample Services Indi'],
    ['UPI/909112345678/NA/sample.kirana@payt/State Bank Of India', 'sample.kirana@payt'],
    ['BY TRANSFER-NEFT*HDFC0000240*N091260012345678*ACME WIDGETS PVT LTD--', 'ACME WIDGETS PVT LTD'],
    ['IMPS-607112345678-ASHA RAO-HDFC-XXXXXXXXXX1234-RENT', 'ASHA RAO'],
    ['ACH D- SAMPLE BROKING LTD-44820001', 'SAMPLE BROKING LTD'],
    ['POS 416021XXXXXX1234 SAMPLE SUPERMARKET', 'SAMPLE SUPERMARKET'],
    ['ATM WDL-ATM CASH 5815 SAMPLE NAGAR', 'ATM withdrawal'],
    ['CREDIT INTEREST', 'CREDIT INTEREST'],
    ['609312345678', '609312345678'],
  ])('%s', (narration, payee) => {
    expect(payeeOf(narration)).toBe(payee);
  });
});

describe('text statements', () => {
  const read = (text: string, options?: ParseOptions) => parseStatementText(text, options);
  const rows = (text: string) => read(text).transactions.map(t => [t.date, t.direction, t.amount, t.balance, t.payee]);

  it.each([
    ['semicolons, a sign and the month first', 'Posted Date;Description;Amount;Balance\n12/25/2025;SHOP;-500;1500\n12/26/2025;REFUND;200;1700'],
    ['tabs, a Dr/Cr column and month names', 'Txn Date\tDescription\tRef No\tAmount\tDr/Cr\tBalance\n25 Dec 2025\tSHOP\t99887766\t500\tDR\t1500\n26 Dec 2025\tREFUND\t\t200\tCR\t1700'],
    ['spaces after commas, and times', 'Date, Description, Debit, Credit, Balance\n2025-12-25 10:22:11, SHOP, 500, , 1500\n2025-12-26 09:00, REFUND, , 200, 1700'],
    ['line breaks in quotes, and a byte order mark', '\uFEFFDate,Narration,Debit,Credit,Balance\r\n25/12/2025,"SHOP\n",500.00,,"1,500.00"\r\n26/12/2025,REFUND,,200.00,"1,700.00"'],
    ['narration after the amounts', 'Date,Debit,Credit,Balance,Remarks\n25/12/2025,500,,1500,SHOP\n26/12/2025,,200,1700,REFUND'],
    ['columns lined up with spaces', 'Main Road, Sample Nagar, Sample City, Sample State\n\nDate        Description      Debit     Credit    Balance\n25/12/2025  SHOP            500.00              1,500.00\n26/12/2025  REFUND                    200.00    1,700.00'],
  ])('reads %s', (_, text) => {
    expect(rows(text)).toEqual([['2025-12-25', 'debit', '500.00', '1500.00', 'SHOP'], ['2025-12-26', 'credit', '200.00', '1700.00', 'REFUND']]);
  });

  it('does not guess the direction of an amount', () => {
    expect(rows('Date,Description,Amount\n25/12/2025,SHOP,500')).toEqual([['2025-12-25', 'debit', '', null, 'SHOP']]);
  });

  it('asks for a missing year', () => {
    const text = 'Date,Description,Debit,Credit,Balance\n25 Dec,SHOP,500,,1500';
    expect(() => read(text)).toThrow(expect.objectContaining({ code: 'year_needed' }));
    expect(read(text, { year: 2025 }).transactions[0].date).toBe('2025-12-25');
  });

  it.each(['', 'hello', 'a,b,c\n1,2,3'])('finds no table in %j', text => {
    expect(() => read(text)).toThrow(expect.objectContaining({ code: 'table_not_found' }));
  });
});
