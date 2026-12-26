import type { BankProfile } from '../types';

export const sbi: BankProfile = {
  id: 'sbi',
  name: 'State Bank of India',
  ifscPrefix: 'SBIN',
  letterheads: ['State Bank of India', 'sbi.co.in', 'onlinesbi'],
  layouts: [
    {
      id: 'net-banking',
      name: 'net banking statement',
      columns: [
        { role: 'date', headings: ['Txn Date'] },
        { role: 'valueDate', headings: ['Value Date'], optional: true },
        { role: 'narration', headings: ['Description'] },
        { role: 'reference', headings: ['Ref No./Cheque No.'], optional: true },
        { role: 'debit', headings: ['Debit'] },
        { role: 'credit', headings: ['Credit'] },
        { role: 'balance', headings: ['Balance'] },
      ],
      openingLabels: ['Balance as on'],
    },
    {
      // Credit is printed before Debit here
      id: 'yono',
      name: 'YONO app statement',
      columns: [
        { role: 'date', headings: ['Date'] },
        { role: 'narration', headings: ['Transaction Reference'] },
        { role: 'reference', headings: ['Ref.No./Chq.No.'], optional: true },
        { role: 'credit', headings: ['Credit'] },
        { role: 'debit', headings: ['Debit'] },
        { role: 'balance', headings: ['Balance'] },
      ],
    },
  ],
};
