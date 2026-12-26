import { StatementError } from './errors';
import { letters } from './geometry';
import type { Word } from './types';

/** Far more than any statement has. */
const MAX_CHARS = 5_000_000;
const DELIMITERS = [',', '\t', ';', '|'];

// Sizes of the page that the text is laid out on. Only their proportions matter
const SIZE = 10;
const LETTER = SIZE / 2;
const LINE = 1.5 * SIZE;
const COLUMN_GAP = 5 * SIZE;

/**
 * Lays a CSV or a plain-text statement out as a page, so that it is read by the same
 * engine as a PDF. The only file that knows about delimiters.
 */
export function layOutText(text: string): { words: Word[][]; delimited: boolean } {
  if (text.length > MAX_CHARS) throw new StatementError('too_long');
  const clean = text.replace(/^\uFEFF/, '');
  for (const delimiter of DELIMITERS) {
    const rows = splitCells(clean, delimiter);
    if (rows.some(isHeadingRow)) return { words: [inColumns(rows)], delimited: true };
  }
  const words = clean.split(/\r\n|\n|\r/).flatMap((line, i) => wordsAt(line, 0, i));
  return { words: [words], delimited: false };
}

/** Column headings have no digits, and one of them is about a date. An address with commas in it has neither. */
const isHeadingRow = (cells: string[]) =>
  cells.filter(Boolean).length >= 3 && !cells.some(cell => /\d/.test(cell)) && cells.some(cell => cell.length < 30 && letters(cell).includes('date'));

/** Cells may be quoted, and a quoted one can contain delimiters, line breaks and doubled quotes. */
function splitCells(text: string, delimiter: string): string[][] {
  const rows: string[][] = [[]];
  let cell = '';
  let quoted = false;
  const endCell = () => {
    rows[rows.length - 1].push(cell.replace(/\s+/g, ' ').trim());
    cell = '';
  };
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char !== '"') cell += char;
      else if (text[i + 1] === '"') cell += text[++i];
      else quoted = false;
    } else if (char === '"' && !cell.trim()) quoted = true;
    else if (char === delimiter) endCell();
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i++;
      endCell();
      rows.push([]);
    } else cell += char;
  }
  endCell();
  return rows;
}

function inColumns(rows: string[][]): Word[] {
  const starts: number[] = [0];
  const columns = rows.reduce((most, row) => Math.max(most, row.length), 0);
  for (let c = 0; c < columns; c++) {
    const widest = rows.reduce((most, row) => Math.max(most, withDecimals(row[c] ?? '').length), 0);
    starts.push(starts[c] + widest * LETTER + COLUMN_GAP);
  }
  return rows.flatMap((row, i) => row.flatMap((cell, c) => wordsAt(withDecimals(cell), starts[c], i)));
}

/** Spreadsheets drop trailing zeros, but the engine only takes a number with two decimals for an amount. */
function withDecimals(cell: string): string {
  const match = /^([^\d\w]*(?:rs\.?|inr)?\s*-?[\d,]*\d)(?:\.(\d?))?((?:\s*(?:dr|cr)\.?)?\)?)$/i.exec(cell);
  return match ? `${match[1]}.${(match[2] ?? '').padEnd(2, '0')}${match[3]}` : cell;
}

const wordsAt = (text: string, x: number, line: number): Word[] =>
  [...text.matchAll(/\S+/g)].map(({ 0: word, index }) => ({
    text: word, y: (line + 1) * LINE, size: SIZE, x0: x + index * LETTER, x1: x + (index + word.length) * LETTER,
  }));
