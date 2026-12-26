import type { BankProfile } from '../types';

export const kotak: BankProfile = {
  id: 'kotak',
  name: 'Kotak Mahindra Bank',
  ifscPrefix: 'KKBK',
  letterheads: ['Kotak Mahindra Bank'],
  layouts: [
    {
      id: 'one-amount',
      name: 'statement with one amount column',
      columns: [
        { role: 'date', headings: ['Date'] },
        { role: 'narration', headings: ['Narration'] },
        { role: 'reference', headings: ['Chq/Ref No.'], optional: true },
        { role: 'amount', headings: ['Withdrawal (Dr) / Deposit (Cr)'] },
        { role: 'balance', headings: ['Balance'] },
      ],
    },
    {
      id: 'two-amounts',
      name: 'statement with two amount columns',
      columns: [
        { role: 'date', headings: ['Date'] },
        { role: 'narration', headings: ['Narration'] },
        { role: 'reference', headings: ['Chq/Ref No.'], optional: true },
        { role: 'debit', headings: ['Withdrawal (Dr.)'] },
        { role: 'credit', headings: ['Deposit (Cr.)'] },
        { role: 'balance', headings: ['Balance'] },
      ],
    },
  ],
};
