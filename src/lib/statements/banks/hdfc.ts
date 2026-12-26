import type { BankProfile } from '../types';

export const hdfc: BankProfile = {
  id: 'hdfc',
  name: 'HDFC Bank',
  ifscPrefix: 'HDFC',
  letterheads: ['HDFC Bank'],
  layouts: [
    {
      id: 'net-banking',
      name: 'net banking statement',
      columns: [
        { role: 'date', headings: ['Date'] },
        { role: 'narration', headings: ['Narration'] },
        { role: 'reference', headings: ['Chq./Ref.No.'], optional: true },
        { role: 'valueDate', headings: ['Value Dt', 'Value Date'], optional: true },
        { role: 'debit', headings: ['Withdrawal Amt.', 'Withdrawal Amount'] },
        { role: 'credit', headings: ['Deposit Amt.', 'Deposit Amount'] },
        { role: 'balance', headings: ['Closing Balance'] },
      ],
      wrapAt: 40,
    },
    {
      id: 'emailed',
      name: 'emailed statement',
      columns: [
        { role: 'date', headings: ['Txn Date'] },
        { role: 'narration', headings: ['Narration'] },
        { role: 'debit', headings: ['Withdrawals'] },
        { role: 'credit', headings: ['Deposits'] },
        { role: 'balance', headings: ['Closing Balance'] },
      ],
      narrationNoise: [/\s*Value Dt \d{2}\/\d{2}\/\d{4}(\s+Ref \S+)?/i],
    },
  ],
};
