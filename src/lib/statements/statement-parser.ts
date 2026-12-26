import { BANKS } from './banks';
import { otherBank } from './banks/other';
import { layOutText } from './delimited-text';
import { StatementError } from './errors';
import { letters, textOf, toLines } from './geometry';
import { findHeadings, headingBands, type Band } from './header';
import { readPdf } from './pdf-text';
import { isComplete, readTable, type Slice } from './rows';
import { balancesOn, readCurrency, readSummary } from './summary';
import { toTransactions } from './transactions';
import type { BankProfile, Line, ParsedStatement, ParseOptions, StatementLayout, Word } from './types';
import { toIsoDates } from './years';

/** A labelled IFSC code. It names the bank, and only Indian banks have one. */
const IFSC = /\bIFSC?(?:\s*Code)?\W*([A-Z]{4})0[A-Z0-9]{6}\b/i;

/** Reads a statement PDF. Throws a StatementError that says what would help when it can't. */
export async function parseStatement(pdf: Uint8Array, options: ParseOptions = {}, banks: BankProfile[] = BANKS): Promise<ParsedStatement> {
  return parsePages(await readPdf(pdf, options.password), options, banks);
}

/** The text of a PDF, line by line, or null when it is a scan. For documents that aren't statements. */
export async function readPdfText(pdf: Uint8Array, password?: string): Promise<string | null> {
  try {
    const pages = await readPdf(pdf, password);
    return pages.flatMap(toLines).map(line => textOf(line.words)).join('\n');
  } catch (error) {
    if (error instanceof StatementError && error.code === 'no_text') return null;
    throw error;
  }
}

/** Reads a CSV, or a statement as plain text with its columns lined up. */
export function parseStatementText(text: string, options: ParseOptions = {}, banks: BankProfile[] = BANKS): ParsedStatement {
  const { words, delimited } = layOutText(text);
  return parsePages(words, options, banks, delimited);
}

/** The same, from the words on each page. Nothing below this line knows about file formats. */
export function parsePages(words: Word[][], options: ParseOptions = {}, banks: BankProfile[] = BANKS, balanceOptional = false): ParsedStatement {
  const pages = words.map(toPage);
  const found = identify(pages, banks, balanceOptional);
  if (!found) throw new StatementError(noTable(pages));
  const { bank, layout, accounts } = found;
  const tables = accounts.map(account => ({ account, table: readTable(account.slices, layout) }));
  const chosen = tables.length > 1 ? tables[options.account ?? -1] : tables[0];
  if (!chosen) {
    throw new StatementError('account_needed', tables.map(({ account, table }) => ({ label: accountLabel(account.above), transactions: table.rows.length })));
  }

  const { account, table } = chosen;
  if (!table.rows.some(row => row.date)) throw new StatementError(table.rows.length || table.before.some(isComplete) ? noTable(pages) : 'no_transactions');
  const { period, openingBalance, closingBalance } = readSummary(account.above, table, layout);
  const dates = toIsoDates(table.rows.map(row => row.date), period, options.year);
  return {
    bank: bank.id,
    layout: layout.id,
    readAs: `${bank.name}, ${layout.name}`,
    currency: readCurrency(textAbove(account.above)) ?? ('ifscPrefix' in bank || IFSC.test(textAbove(account.above)) ? 'INR' : null),
    periodStart: period?.[0] ?? null,
    periodEnd: period?.[1] ?? null,
    openingBalance,
    closingBalance,
    transactions: toTransactions(table.rows, dates, layout),
  };
}

interface Page {
  lines: Line[];
  bands: Band[];
}

function toPage(words: Word[]): Page {
  const lines = toLines(words);
  return { lines, bands: headingBands(lines) };
}

/** One account's table, and what is printed above it. */
interface Account {
  above: Line[];
  slices: Slice[];
  /** The closing balances its letterhead shows, which can be repeated on every page. */
  letterhead: string[];
  /** The closing balance printed last below its headings. */
  closing?: string;
}

/**
 * Finds a layout whose headings are on the page, in a statement that says it is from
 * that bank. The headings settle which column is which; the bank only adds details, so
 * a statement from an unknown bank can still be read by its headings alone.
 */
function identify(pages: Page[], banks: BankProfile[], balanceOptional: boolean) {
  for (const bank of banks) {
    for (const layout of bank.layouts) {
      const accounts = findAccounts(pages, layout);
      if (accounts.length && isIssuedBy(bank, accounts[0].above)) return { bank, layout, accounts };
    }
  }
  const bank = otherBank(banks, balanceOptional);
  for (const layout of bank.layouts) {
    const accounts = findAccounts(pages, layout);
    if (accounts.length) return { bank, layout, accounts };
  }
  return null;
}

const RECEIPT_WORDS = /\b(?:tax invoice|invoice (?:no|number|date|value)|bill of supply|cash memo|receipt (?:no|number)|bill no|grand total)\b/i;
const CARD_WORDS = /\b(?:minimum (?:amount |payment )?due|(?:total|available) credit limit|credit card statement)\b/i;
const STATEMENT_WORDS = /\b(?:statement of account|account statement|(?:opening|closing|available) balance)\b/i;

/** Without a table to read, the words tell whether the user picked the wrong kind of document. */
function noTable(pages: Page[]): 'looks_like_card' | 'looks_like_receipt' | 'table_not_found' {
  const text = pages.map(page => textAbove(page.lines)).join('\n');
  if (CARD_WORDS.test(text)) return 'looks_like_card';
  return RECEIPT_WORDS.test(text) && !STATEMENT_WORDS.test(text) ? 'looks_like_receipt' : 'table_not_found';
}

/** A labelled IFSC code settles which bank it is. Without one, the bank's letterhead has to be there. */
function isIssuedBy(bank: BankProfile, above: Line[]): boolean {
  const text = textAbove(above);
  const ifsc = IFSC.exec(text);
  if (ifsc) return ifsc[1].toUpperCase() === bank.ifscPrefix;
  return bank.letterheads.some(phrase => letters(text).includes(letters(phrase)));
}

const textAbove = (above: Line[]) => above.map(line => textOf(line.words)).join('\n');

/** Follows the headings through the document. Pages without headings of their own continue the table before them. */
function findAccounts(pages: Page[], layout: StatementLayout): Account[] {
  const accounts: Account[] = [];
  const cover: Line[] = [];
  const extend = (account: Account, slice: Slice) => {
    account.slices.push(slice);
    account.closing = balancesOn(slice.lines, 'closing', layout).findLast(balance => !account.letterhead.includes(balance)) ?? account.closing;
  };
  for (const page of pages) {
    const headings = findHeadings(page.bands, layout);
    const top = page.lines.slice(0, headings[0]?.start);
    const last = accounts.at(-1);
    if (last) extend(last, { lines: top, columns: last.slices[last.slices.length - 1].columns });
    else cover.push(...top);
    headings.forEach(({ start, end, columns }, i) => {
      const above = page.lines.slice(headings[i - 1]?.end ?? 0, start);
      const slice = { lines: page.lines.slice(end, headings[i + 1]?.start), columns };
      const current = accounts.at(-1);
      if (!current || !continues(current, [...above, ...slice.lines], layout)) {
        const own = current ? above : cover;
        accounts.push({ above: own, slices: [], letterhead: balancesOn(own, 'closing', layout) });
      }
      extend(accounts[accounts.length - 1], slice);
    });
  }
  return accounts;
}

/** A closing balance ends an account, unless it is only carried forward: then the next page opens with it. */
const continues = ({ closing }: Account, next: Line[], layout: StatementLayout) => closing === undefined || balancesOn(next, 'opening', layout).includes(closing);

/** Enough for the user to recognise an account: its type and the last digits of its number. */
function accountLabel(above: Line[]): string {
  const lines = above.map(line => textOf(line.words));
  const type = lines.findLast(line => /\b(account|a\/c)\b/i.test(line) && !/\d|name|number|holder|branch/i.test(line));
  const number = lines.join('\n').match(/\b[x*\d]{5,}\d{4}\b/gi)?.at(-1);
  return [type ?? 'Account', number && `ending ${number.slice(-4)}`].filter(Boolean).join(' ');
}
