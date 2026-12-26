import type { BankProfile, ColumnRole, ColumnSpec, StatementLayout } from '../types';

/** Common wordings, surest first. The wordings of every bank we know are added to these. */
const HEADINGS: Partial<Record<ColumnRole, string[]>> = {
  date: ['Transaction Date', 'Txn Date', 'Tran Date', 'Trans Date', 'Date', 'Txn Posted Date', 'Posted Date', 'Post Date', 'Posting Date'],
  valueDate: ['Value Date', 'Value Dt', 'Val Date'],
  narration: ['Narration', 'Description', 'Particulars', 'Transaction Details', 'Transaction Description', 'Transaction Particulars', 'Transaction Remarks', 'Remarks', 'Details', 'Transaction', 'Merchant', 'Merchant Name', 'Payee'],
  reference: ['Reference', 'Reference No', 'Ref No', 'Cheque No', 'Chq No', 'Instrument No', 'Instrument ID', 'Cheque/Reference No'],
  debit: ['Debit', 'Debits', 'Debit Amount', 'Withdrawal', 'Withdrawals', 'Withdrawal Amount', 'Dr', 'Paid Out', 'Money Out'],
  credit: ['Credit', 'Credits', 'Credit Amount', 'Deposit', 'Deposits', 'Deposit Amount', 'Cr', 'Paid In', 'Money In'],
  amount: ['Amount', 'Transaction Amount', 'Txn Amount'],
  marker: ['Dr/Cr', 'Cr/Dr', 'Type'],
  balance: ['Balance', 'Closing Balance', 'Running Balance', 'Available Balance', 'Balance Amount'],
};

/**
 * Reads statements of banks without a profile, by what their column headings usually say.
 * On a page of a PDF, a balance column is what tells a statement from any other table. The
 * columns of a CSV are certain, so there it can be left out; the user then checks each row.
 */
export function otherBank(banks: BankProfile[], balanceOptional = false): Pick<BankProfile, 'id' | 'name' | 'layouts'> {
  const known = banks.flatMap(bank => bank.layouts).flatMap(layout => layout.columns);
  const column = (role: ColumnRole, optional = false): ColumnSpec => ({
    role, optional, headings: [...(HEADINGS[role] ?? []), ...known.filter(c => c.role === role).flatMap(c => c.headings)],
  });
  const common = { detectDateOrder: true } satisfies Partial<StatementLayout>;
  const text = [column('date'), column('valueDate', true), column('narration'), column('reference', true)];
  return {
    id: 'other',
    name: 'other bank',
    layouts: [
      { ...common, id: 'debit-credit', name: 'by its column headings', columns: [...text, column('debit'), column('credit'), column('balance', balanceOptional)] },
      { ...common, id: 'amount', name: 'by its column headings', columns: [...text, column('amount'), column('marker', true), column('balance', balanceOptional)] },
    ],
  };
}
