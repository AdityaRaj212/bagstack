import type { BankProfile } from '../types';

export const icici: BankProfile = {
  id: 'icici',
  name: 'ICICI Bank',
  ifscPrefix: 'ICIC',
  // The bank's name is often only in its logo, which has no text
  letterheads: ['ICICI Bank', 'Statement of Transactions in Saving Account', 'Statement of Transactions in Savings Account'],
  layouts: [
    {
      id: 'current',
      name: 'current statement',
      columns: [
        { role: 'other', headings: ['S No.'], optional: true },
        { role: 'date', headings: ['Transaction Date'] },
        { role: 'valueDate', headings: ['Value Date'], optional: true },
        { role: 'reference', headings: ['Cheque Number'], optional: true },
        { role: 'narration', headings: ['Transaction Remarks'] },
        { role: 'debit', headings: ['Withdrawal Amount'] },
        { role: 'credit', headings: ['Deposit Amount'] },
        { role: 'balance', headings: ['Balance'] },
      ],
      narrationNoise: [/\s*\b(Debit|Credit|ATM) trxn$/i],
    },
    {
      // Deposits are printed before Withdrawals here
      id: 'older',
      name: 'older statement',
      columns: [
        { role: 'date', headings: ['Date'] },
        { role: 'other', headings: ['Mode'], optional: true },
        { role: 'narration', headings: ['Particulars'] },
        { role: 'credit', headings: ['Deposits'] },
        { role: 'debit', headings: ['Withdrawals'] },
        { role: 'balance', headings: ['Balance'] },
      ],
    },
  ],
};
