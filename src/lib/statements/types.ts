/**
 * Vocabulary of the bank-statement parser.
 *
 * The engine (header, rows, summary) knows how statement tables work in general.
 * A BankProfile describes what one bank prints, as data. Supporting another bank
 * means adding a profile; the engine never needs to know which bank it is reading.
 */

/** A horizontal stretch of the page, in PDF points. */
export interface Span {
  x0: number;
  x1: number;
}

/** One printed word. x grows to the right, y grows down the page. */
export interface Word extends Span {
  text: string;
  y: number;
  size: number;
}

/** Words that share a baseline, left to right. */
export interface Line {
  y: number;
  size: number;
  words: Word[];
}

export type ColumnRole =
  | 'date'
  | 'valueDate'
  | 'narration'
  | 'reference'
  | 'debit' // money out
  | 'credit' // money in
  | 'amount' // one column for both, told apart by a Dr/Cr marker or a sign
  | 'marker' // Dr/Cr printed in a column of its own
  | 'balance'
  | 'other';

export interface ColumnSpec {
  role: ColumnRole;
  /** Each wording of the heading, as printed. Only its letters are compared. */
  headings: string[];
  optional?: boolean;
}

export interface StatementLayout {
  id: string;
  /** Shown to the user, e.g. "net banking statement". */
  name: string;
  columns: ColumnSpec[];
  /** Labels printed next to the opening and closing balance, besides the usual ones. */
  openingLabels?: string[];
  closingLabels?: string[];
  /** Text the bank adds to its narrations that says nothing about the transaction. */
  narrationNoise?: RegExp[];
  /** Set when the bank cuts narrations after this many characters, even inside a word. */
  wrapAt?: number;
  /** Work out day/month order from the dates. Leave unset for Indian banks: day first. */
  detectDateOrder?: boolean;
}

export interface BankProfile {
  id: string;
  name: string;
  /** First four letters of the bank's IFSC codes. */
  ifscPrefix: string;
  /** Phrases above the table that only this bank prints. */
  letterheads: string[];
  layouts: StatementLayout[];
}

export type Direction = 'debit' | 'credit';

export interface ParsedTransaction {
  /** ISO date, or '' when the printed date can't be read. */
  date: string;
  direction: Direction;
  /** Plain decimal string, or '' when the printed amount can't be read. */
  amount: string;
  balance: string | null;
  /** Who the money went to or came from, as far as the narration says. */
  payee: string;
  /** The bank's own text for this transaction. */
  narration: string;
}

export interface ParsedStatement {
  /** Ids of the profile and layout that matched. */
  bank: string;
  layout: string;
  /** The same for people, e.g. "HDFC Bank, net banking statement". */
  readAs: string;
  /** Currency code of the amounts, or null when nothing on the statement tells. */
  currency: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  openingBalance: string | null;
  closingBalance: string | null;
  transactions: ParsedTransaction[];
}

export interface AccountChoice {
  label: string;
  transactions: number;
}

export interface ParseOptions {
  password?: string;
  /** The year the statement ends in, for statements that don't print one. */
  year?: number;
  /** Which account to read when the PDF covers several, as an index into the offered choices. */
  account?: number;
}
