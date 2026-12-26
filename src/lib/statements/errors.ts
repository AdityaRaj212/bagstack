import type { AccountChoice } from './types';

const MESSAGES = {
  password_needed: 'This PDF is locked. Enter its password to open it.',
  password_wrong: 'That password did not open the PDF. Check it and try again.',
  not_a_pdf: 'This file could not be opened as a PDF.',
  too_long: 'This statement is too long. Download a shorter period and try again.',
  no_text: 'This PDF is a scan or a photo, so there is no text for our reader to use.',
  table_not_found: 'We could not read a table of transactions in this file.',
  looks_like_card: 'This is a credit card statement. Our own parser only reads bank accounts, so AI has to read this one.',
  looks_like_receipt: 'This looks like a receipt or an invoice, not a bank statement.',
  no_transactions: 'This statement has no transactions to import.',
  year_needed: 'The dates on this statement do not show a year. Which year does it end in?',
  account_needed: 'This statement covers more than one account. Which one do you want to import?',
} as const;

export type StatementProblem = keyof typeof MESSAGES;

/** The statement can't be read as given. `code` says what would help: a password, a year, an account, another reader. */
export class StatementError extends Error {
  constructor(
    readonly code: StatementProblem,
    readonly accounts?: AccountChoice[]
  ) {
    super(MESSAGES[code]);
    this.name = 'StatementError';
  }
}
