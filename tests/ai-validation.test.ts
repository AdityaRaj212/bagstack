import { describe, it, expect } from 'vitest';
import {
  parseDecimalToMinor,
  minorToDecimalString,
  validateExtraction,
  collectSourceAmounts,
  isApprovable,
} from '../src/lib/ai/validation';
import type { Extraction } from '../src/lib/ai/schemas';

const ctx = { today: '2026-06-15', accountCurrency: 'INR' };

function statement(rows: Extraction['rows'], extra: Partial<Extraction> = {}): Extraction {
  return {
    document_type: 'statement',
    currency: 'INR',
    period_start: null,
    period_end: null,
    opening_balance: null,
    closing_balance: null,
    stated_total: null,
    rows,
    ...extra,
  };
}

const row = (date: string, amount: string, direction: 'debit' | 'credit', balance_after: string | null = null, merchant = 'SWIGGY') => ({
  date,
  amount,
  direction,
  merchant,
  balance_after,
});

describe('parseDecimalToMinor', () => {
  it('parses decimal strings into integer minor units without float drift', () => {
    expect(parseDecimalToMinor('0.10')).toEqual({ ok: true, value: 10 });
    expect(parseDecimalToMinor('0.20')).toEqual({ ok: true, value: 20 });
    expect(parseDecimalToMinor('1245.5')).toEqual({ ok: true, value: 124550 });
    expect(parseDecimalToMinor('12.500')).toEqual({ ok: true, value: 1250 });
    expect(parseDecimalToMinor('100')).toEqual({ ok: true, value: 10000 });
  });

  it('accepts western and Indian digit grouping', () => {
    expect(parseDecimalToMinor('1,234,567.89')).toEqual({ ok: true, value: 123456789 });
    expect(parseDecimalToMinor('12,34,567.89')).toEqual({ ok: true, value: 123456789 });
  });

  it('rejects malformed input instead of guessing', () => {
    for (const bad of ['', 'abc', '1.2.3', '₹100', '1,23', '12,3456.00', '1e5', ' . ']) {
      expect(parseDecimalToMinor(bad).ok).toBe(false);
    }
  });

  it('rejects precision the currency cannot hold rather than rounding', () => {
    expect(parseDecimalToMinor('10.005')).toEqual({ ok: false, reason: 'amount_precision' });
    expect(parseDecimalToMinor('10.5', 'JPY')).toEqual({ ok: false, reason: 'amount_precision' });
    expect(parseDecimalToMinor('1050', 'JPY')).toEqual({ ok: true, value: 1050 });
  });

  it('only allows a sign where explicitly permitted (balances)', () => {
    expect(parseDecimalToMinor('-50.00').ok).toBe(false);
    expect(parseDecimalToMinor('-50.00', 'INR', true)).toEqual({ ok: true, value: -5000 });
  });

  it('round-trips through minorToDecimalString', () => {
    for (const v of [0, 5, 99, 100, 123456789, -4250]) {
      const back = parseDecimalToMinor(minorToDecimalString(v), 'INR', true);
      expect(back).toEqual({ ok: true, value: v });
    }
  });
});

describe('collectSourceAmounts', () => {
  it('finds amounts in CSV lines where commas are delimiters', () => {
    const found = collectSourceAmounts('05/05/26,UPI-SWIGGY,26,450.00,,"1,23,456.50"');
    expect(found.has(45000)).toBe(true);
    expect(found.has(12345650)).toBe(true);
  });
});

describe('validateExtraction', () => {
  it('validates a statement whose opening + rows = closing', () => {
    const res = validateExtraction(
      statement([row('2026-05-02', '100.00', 'debit', '900.00'), row('2026-05-03', '50.25', 'credit', '950.25')], {
        opening_balance: '1000.00',
        closing_balance: '950.25',
      }),
      ctx
    );
    expect(res.reconciliation).toEqual({ status: 'balanced', diff: 0 });
    expect(res.rows.map(r => r.status)).toEqual(['validated', 'validated']);
    expect(res.rows[1].amount).toBe(5025);
  });

  it('holds rows whose date breaks the order, when a model read them', () => {
    const doc = (...days: string[]) => statement(days.map(day => row(`2026-05-${day}`, '10.00', 'debit')), { opening_balance: '100.00', closing_balance: `${100 - 10 * days.length}.00` });
    const held = (...days: string[]) => validateExtraction(doc(...days), { ...ctx, readByModel: true }).rows.flatMap((r, i) => (r.reasons.includes('date_out_of_order') ? [i] : []));
    expect(held('01', '02', '09', '03', '04')).toEqual([2, 3]);
    expect(held('09', '08', '01', '07', '07')).toEqual([2, 3]); // newest first
    expect(held('01', '01', '02', '05')).toEqual([]);
    expect(held('05', '05', '02', '01')).toEqual([]);
    expect(validateExtraction(doc('01', '09', '03'), ctx).rows.every(r => r.status === 'validated')).toBe(true); // our own parser copies dates
  });

  it('sends every row to review when the statement does not reconcile', () => {
    const res = validateExtraction(
      statement([row('2026-05-02', '100.00', 'debit'), row('2026-05-03', '50.00', 'debit')], {
        opening_balance: '1000.00',
        closing_balance: '800.00',
      }),
      ctx
    );
    expect(res.reconciliation).toEqual({ status: 'mismatch', diff: -5000 });
    expect(res.rows.every(r => r.status === 'review' && r.reasons.includes('statement_unreconciled'))).toBe(true);
  });

  describe('credit card balances (amount owed)', () => {
    const owed = { ...ctx, balanceConvention: 'owed' as const };

    describe('a total due in whole rupees', () => {
      const bill = (due: string, purchase = '950.05') => card([row('2026-05-02', purchase, 'debit'), row('2026-05-03', '4.00', 'credit')], '0.00', due);

      it('is right when it is the exact sum rounded', () => {
        const res = validateExtraction(bill('946.00'), owed);
        expect(res.reconciliation).toEqual({ status: 'rounded', diff: -5 });
        expect(res.rows.map(r => [r.status, r.reasons])).toEqual([['validated', []], ['validated', []]]);
        expect(validateExtraction(bill('947.00', '950.50'), owed).reconciliation).toEqual({ status: 'rounded', diff: 50 });
      });

      it.each([
        ['off by more than rounding', '947.00', '950.05'],
        ['a rupee out', '946.00', '951.00'],
        ['off by paise, on a total that shows paise', '946.10', '950.05'],
      ])('does not match when it is %s', (_, due, purchase) => {
        expect(validateExtraction(bill(due, purchase), owed).reconciliation.status).toBe('mismatch');
      });

      it('works the same on bank statements, whatever the bank', () => {
        expect(validateExtraction(card([row('2026-05-02', '4.05', 'credit')], '100.00', '104.00'), ctx).reconciliation).toEqual({ status: 'rounded', diff: -5 });
      });

      it('is not for receipts: a shop that rounds the bill is paid the rounded amount', () => {
        const receipt = (amount: string) => validateExtraction({ ...card([row('2026-05-02', amount, 'debit')], '', ''), document_type: 'receipt', opening_balance: null, closing_balance: null, stated_total: '250.00' }, ctx).reconciliation.status;
        expect([receipt('250.00'), receipt('249.60')]).toEqual(['balanced', 'mismatch']);
      });

      it('does not excuse a running balance that is off by paise', () => {
        const doc = card([row('2026-05-02', '4.05', 'credit', '104.00'), row('2026-05-03', '1.00', 'credit', '105.05')], '100.00', '105.00');
        const res = validateExtraction(doc, ctx);
        expect(res.reconciliation.status).toBe('rounded');
        expect(res.rows.every(r => r.reasons.includes('balance_chain_break'))).toBe(true);
      });
    });
    const card = (rows: ReturnType<typeof row>[], opening: string, closing: string) =>
      statement(rows, { opening_balance: opening, closing_balance: closing });

    it('raises the balance on purchases and lowers it on payments', () => {
      const doc = card([row('2026-05-02', '500.00', 'debit', '1500.00'), row('2026-05-03', '200.00', 'credit', '1300.00')], '1000.00', '1300.00');
      const res = validateExtraction(doc, owed);
      expect(res.reconciliation).toEqual({ status: 'balanced', diff: 0 });
      expect(res.rows.map(r => r.status)).toEqual(['validated', 'validated']);
      // The same document posted into a bank account must still be blocked
      expect(validateExtraction(doc, ctx).reconciliation.status).toBe('mismatch');
    });

    it('blocks a card statement whose debit and credit columns were swapped', () => {
      const res = validateExtraction(card([row('2026-05-02', '500.00', 'credit'), row('2026-05-03', '200.00', 'debit')], '1000.00', '1300.00'), owed);
      expect(res.reconciliation.status).toBe('mismatch');
      expect(res.rows.every(r => r.status === 'review')).toBe(true);
    });

    it('handles an overpaid card, where the balance is negative', () => {
      const res = validateExtraction(card([row('2026-05-02', '1500.00', 'credit', '-500.00')], '1000.00', '-500.00'), owed);
      expect(res.reconciliation.status).toBe('balanced');
      expect(res.rows[0].status).toBe('validated');
    });
  });

  it('marks reconciliation unverifiable when any amount fails to parse', () => {
    const res = validateExtraction(
      statement([row('2026-05-02', '1OO.00', 'debit'), row('2026-05-03', '50.00', 'debit')], {
        opening_balance: '1000.00',
        closing_balance: '850.00',
      }),
      ctx
    );
    expect(res.reconciliation.status).toBe('unverifiable');
    expect(res.rows[0].reasons).toContain('amount_unparseable');
    expect(res.rows[1].reasons).toContain('statement_unreconciled');
  });

  it('pinpoints the row whose running balance breaks the chain', () => {
    const res = validateExtraction(
      statement([
        row('2026-05-01', '100.00', 'credit', '1100.00'),
        row('2026-05-02', '200.00', 'debit', '900.00'),
        row('2026-05-03', '30.00', 'debit', '880.00'), // should be 870.00
        row('2026-05-04', '10.00', 'debit', '870.00'),
      ]),
      ctx
    );
    expect(res.rows.map(r => r.reasons.includes('balance_chain_break'))).toEqual([false, false, true, false]);
    // First row has no prior balance to check against
    expect(res.rows[0].reasons).toEqual(['no_balance_evidence']);
    expect(res.rows[1].status).toBe('validated');
  });

  it('verifies newest-first statements by checking the chain in reverse', () => {
    const res = validateExtraction(
      statement([
        row('2026-05-04', '10.00', 'debit', '870.00'),
        row('2026-05-03', '20.00', 'debit', '880.00'),
        row('2026-05-02', '100.00', 'credit', '900.00'),
      ], { opening_balance: '800.00', closing_balance: '870.00' }),
      ctx
    );
    expect(res.reconciliation.status).toBe('balanced');
    expect(res.rows.every(r => r.status === 'validated')).toBe(true);
  });

  it('rejects amounts and dates that do not appear in the source text', () => {
    const source = 'Date,Narration,Debit\n02/05/2026,SWIGGY,450.00\n03/05/2026,UBER,120.00';
    const res = validateExtraction(
      statement([row('2026-05-02', '4500.00', 'debit'), row('2026-03-05', '120.00', 'debit')], {
        opening_balance: '1000.00',
        closing_balance: '-3620.00',
      }),
      { ...ctx, sourceText: source }
    );
    expect(res.rows[0].reasons).toContain('amount_not_in_source');
    // Day/month swapped by the model: 3 May printed, 5 March extracted
    expect(res.rows[1].reasons).toContain('date_not_in_source');
  });

  it('skips grounding for user-edited rows but still checks everything else', () => {
    const res = validateExtraction(statement([row('2026-05-02', '999.00', 'debit')]), {
      ...ctx,
      sourceText: 'nothing relevant',
      userEditedIndices: new Set([0]),
    });
    expect(res.rows[0].reasons).toEqual(['no_balance_evidence']);
  });

  it('flags future, ancient and invalid dates', () => {
    const res = validateExtraction(
      statement([row('2026-07-01', '1.00', 'debit'), row('2010-01-01', '1.00', 'debit'), row('2026-02-30', '1.00', 'debit')]),
      ctx
    );
    expect(res.rows[0].reasons).toContain('date_future');
    expect(res.rows[1].reasons).toContain('date_too_old');
    expect(res.rows[2].reasons).toContain('date_invalid');
  });

  it('flags in-batch and ledger duplicates as soft review reasons', () => {
    const res = validateExtraction(
      statement([row('2026-05-02', '345.00', 'debit'), row('2026-05-02', '345.00', 'debit'), row('2026-05-04', '99.00', 'debit', null, 'NETFLIX')]),
      { ...ctx, isLedgerDuplicate: r => r.merchant === 'NETFLIX' }
    );
    expect(res.rows[1].reasons).toContain('duplicate_in_batch');
    expect(res.rows[2].reasons).toContain('duplicate_in_ledger');
    expect(isApprovable(res.rows[1].reasons)).toBe(true);
  });

  it('checks receipts against the printed total and the account currency', () => {
    const receipt = (amount: string, currency = 'INR'): Extraction => ({
      ...statement([row('2026-06-01', amount, 'debit', null, 'CAFE')]),
      document_type: 'receipt',
      currency,
      stated_total: '803.26',
    });
    expect(validateExtraction(receipt('803.26'), ctx).rows[0].status).toBe('validated');
    expect(validateExtraction(receipt('8032.60'), ctx).rows[0].reasons).toContain('statement_unreconciled');
    const usd = validateExtraction(receipt('803.26', 'USD'), ctx);
    expect(usd.rows[0].reasons).toContain('currency_mismatch');
    expect(isApprovable(usd.rows[0].reasons)).toBe(false);
  });

  it('re-validates the schema instead of trusting the provider', () => {
    expect(() => validateExtraction({ rows: [{ amount: 5 }] }, ctx)).toThrow();
  });
});
