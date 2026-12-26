import type { BankProfile } from '../types';

export const axis: BankProfile = {
  id: 'axis',
  name: 'Axis Bank',
  ifscPrefix: 'UTIB',
  letterheads: ['Axis Bank', 'Statement of Axis Account'],
  layouts: [
    {
      id: 'statement',
      name: 'account statement',
      columns: [
        { role: 'date', headings: ['Tran Date'] },
        { role: 'reference', headings: ['Chq No'], optional: true },
        { role: 'narration', headings: ['Particulars'] },
        { role: 'debit', headings: ['Debit'] },
        { role: 'credit', headings: ['Credit'] },
        { role: 'balance', headings: ['Balance'] },
        { role: 'other', headings: ['Init. Br'], optional: true },
      ],
    },
  ],
};
