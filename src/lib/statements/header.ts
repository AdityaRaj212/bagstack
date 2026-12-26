import { letters, overlap, spanOf, textOf } from './geometry';
import type { ColumnRole, Line, Span, StatementLayout, Word } from './types';

/** A column as found on the page: what it holds, and where its heading is printed. */
export interface Column extends Span {
  role: ColumnRole;
  /** Where its text starts, once that is known. */
  start?: number;
}

/** One set of column headings, which may be printed over several lines. */
export interface Heading {
  /** Index of its first line on the page, and of the line after its last. */
  start: number;
  end: number;
  /** Left to right. */
  columns: Column[];
}

/** Neighbouring lines that could be headings. */
export interface Band {
  start: number;
  lines: Line[];
  /** Their letters, to rule out most layouts quickly. */
  letters: string;
}

/** Text that belongs together: words side by side, plus whatever is printed right above or below them. */
interface Cell extends Span {
  words: Word[];
  /** Which lines of the band it is printed on. */
  lines: number[];
}

const MAX_LINES = 6;
/** No statement has more words in one line of headings than this. */
const MAX_WORDS = 40;
/** Widest gap between two words of one heading, in font sizes. Two are tried because banks space words differently. */
const WORD_GAPS = [0.6, 1];

/** Every group of lines on a page that could be headings, longest first for each starting line. */
export function headingBands(lines: Line[]): Band[] {
  const bands: Band[] = [];
  const texts = lines.map(line => letters(textOf(line.words)));
  for (let start = 0; start < lines.length; start++) {
    let end = start;
    while (end < lines.length && end - start < MAX_LINES && isLabel(lines[end]) && (end === start || lines[end].y - lines[end - 1].y <= 2 * lines[end].size)) end++;
    for (; end > start; end--) bands.push({ start, lines: lines.slice(start, end), letters: texts.slice(start, end).join('') });
  }
  return bands;
}

/** Where a layout's headings are printed on the page, top to bottom. */
export function findHeadings(bands: Band[], layout: StatementLayout): Heading[] {
  const required = layout.columns.filter(c => !c.optional).map(c => c.headings.map(heading => heading.split(' ').map(letters)));
  const mayMatch = (band: Band) => required.every(headings => headings.some(words => words.every(word => band.letters.includes(word))));
  const found: Heading[] = [];
  for (const band of bands) {
    if (band.start < (found.at(-1)?.end ?? 0) || !mayMatch(band)) continue;
    const columns = WORD_GAPS.map(gap => matchColumns(band, layout, gap)).find(Boolean);
    if (columns) found.push({ start: band.start, end: band.start + band.lines.length, columns });
  }
  return found;
}

const isLabel = ({ words }: Line) => words.length <= MAX_WORDS && words.every(w => !/\d/.test(w.text));
/** Headings are compared by their letters, leaving out the currency that some banks add. */
const labelOf = (text: string) => letters(text.replace(/\(\s*(inr|rs\.?|\W)\s*\)/gi, ''));

function matchColumns({ lines }: Band, layout: StatementLayout, gap: number): Column[] | null {
  const cells = cellsOf(lines, layout, gap).map(cell => ({ ...cell, label: labelOf(textOf(cell.words)) }));
  const roles = new Map<Cell, ColumnRole>();
  for (const { role, headings, optional } of layout.columns) {
    const wanted = headings.map(labelOf);
    const matches = cells.filter(cell => !roles.has(cell) && wanted.includes(cell.label));
    // The wording listed first is the surest sign of a column, e.g. "Transaction Date" before a plain "Date"
    const [best] = matches.sort((a, b) => wanted.indexOf(a.label) - wanted.indexOf(b.label) || a.x0 - b.x0);
    if (best) roles.set(best, role);
    else if (!optional) return null;
  }
  // A line above or below the headings we know is a title or a transaction. One beside them belongs to a heading we don't use
  const headed = [...roles.keys()].flatMap(cell => cell.lines);
  if (!lines.every(line => headed.some(i => Math.abs(lines[i].y - line.y) < line.size))) return null;
  return cells.map(cell => ({ role: roles.get(cell) ?? ('other' as const), x0: cell.x0, x1: cell.x1 })).sort((a, b) => a.x0 - b.x0);
}

function cellsOf(lines: Line[], layout: StatementLayout, gap: number): Cell[] {
  const headings = layout.columns.flatMap(column => column.headings.map(labelOf));
  const beginsHeading = (words: Word[]) => {
    const label = labelOf(textOf(words));
    return label !== '' && headings.some(heading => heading.startsWith(label));
  };
  let cells: Cell[] = [];
  lines.forEach((line, index) => {
    for (const phrase of phrasesOf(line, gap).flatMap(words => cutAtHeadings(words, beginsHeading))) {
      const place = spanOf(phrase);
      const touching = cells.filter(cell => overlap(cell, place) > 1);
      const words = [...touching.flatMap(cell => cell.words), ...phrase];
      cells = [...cells.filter(cell => !touching.includes(cell)), { ...spanOf(words), words, lines: [...touching.flatMap(cell => cell.lines), index] }];
    }
  });
  return cells;
}

function phrasesOf(line: Line, gap: number): Word[][] {
  const phrases: Word[][] = [];
  for (const word of line.words) {
    const phrase = phrases.at(-1);
    if (phrase && word.x0 - phrase[phrase.length - 1].x1 <= gap * line.size) phrase.push(word);
    else phrases.push([word]);
  }
  return phrases;
}

/**
 * Headings of neighbouring columns can be printed so close that they look like one. They are
 * cut apart where each part begins a known heading, but not at a slash: "Withdrawal / Deposit" is one column.
 */
function cutAtHeadings(phrase: Word[], beginsHeading: (words: Word[]) => boolean): Word[][] {
  if (beginsHeading(phrase)) return [phrase];
  // What begins no heading still doesn't with more words added
  const tooLong = phrase.findIndex((_, i) => !beginsHeading(phrase.slice(0, i + 1)));
  for (let i = tooLong; i > 0; i--) {
    if (phrase[i - 1].text.endsWith('/') || phrase[i].text.startsWith('/')) continue;
    const rest = cutAtHeadings(phrase.slice(i), beginsHeading);
    if (rest.every(beginsHeading)) return [phrase.slice(0, i), ...rest];
  }
  return [phrase];
}
