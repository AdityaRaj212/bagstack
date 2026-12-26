import { aligned, spanOf, textOf } from './geometry';
import type { Column } from './header';
import type { ColumnRole, Line, Span, Word } from './types';
import { readDate, readFigure, readMarkerCell, type Figure, type Marker, type PrintedDate } from './values';

const FIGURE_ROLES = ['debit', 'credit', 'amount', 'balance'] as const;
export type FigureRole = (typeof FIGURE_ROLES)[number];
const isFigureRole = (role: ColumnRole): role is FigureRole => (FIGURE_ROLES as readonly string[]).includes(role);
export const isFigureColumn = (column: Column) => isFigureRole(column.role);

/** What one line of the table says, column by column. */
export interface Reading {
  line: Line;
  date: PrintedDate | null;
  /** A year printed on its own, under the day and month it belongs to. */
  year: number | null;
  figures: Partial<Record<FigureRole, Figure>>;
  marker: Marker | null;
  narration: string;
  /** Text printed where the date should be, when it isn't one. */
  dateText: string;
  /** Something other than a figure is printed in a column of figures. */
  stray: boolean;
}

const EMPTY_CELL = /^[-–—]+$/;
/** Some statements add the time to the date: "02/01/2024 10:19:55 AM". */
const TIME = /^(\d{1,2}:\d{2}(:\d{2})?|[ap]m)$/i;
/** Figures end a little to the left of the next heading, never right at it. */
const EDGE = 2;

export function readLine(line: Line, columns: Column[], monthFirst: boolean): Reading {
  const reading: Reading = { line, date: null, year: null, figures: {}, marker: null, narration: '', dateText: '', stray: false };
  const dateColumn = columns.find(c => c.role === 'date')!;
  const printedDate = findDates(line.words, monthFirst).find(found => aligned(found.span, dateColumn));
  if (printedDate) reading.date = printedDate.date;
  const firstFigures = Math.min(...columns.filter(isFigureColumn).map(c => c.x0));

  const narration: Word[] = [];
  for (const word of line.words) {
    if (printedDate?.words.includes(word) || word.text === 'null' || (printedDate && !narration.length && TIME.test(word.text))) continue;
    if (word.x1 - EDGE > firstFigures) {
      const column = columns.findLast(c => Math.min(c.x0, c.start ?? c.x0) <= word.x1 - EDGE)!;
      if (column.role === 'narration') narration.push(word);
      else readFigureCell(reading, word, column);
      continue;
    }
    const { role } = textColumnOf(word, columns);
    if (role === 'narration') narration.push(word);
    else if (role === 'marker') reading.marker ??= readMarkerCell(word.text);
    else if (role === 'date' && /^(19|20)\d{2}$/.test(word.text)) reading.year = Number(word.text);
    else if (role === 'date') reading.dateText = `${reading.dateText} ${word.text}`.trim();
  }
  reading.narration = textOf(narration);
  return reading;
}

/** The column a word stands under, or else the last one whose text starts before it. */
function textColumnOf(word: Word, columns: Column[]): Column {
  const texts = columns.filter(c => !isFigureColumn(c));
  return (
    texts.find(c => c.role !== 'narration' && aligned(word, c)) ??
    texts.findLast(c => c.role !== 'date' && c.role !== 'valueDate' && c.start !== undefined && c.start <= word.x0 + 1) ??
    texts.find(c => c.role === 'narration')!
  );
}

function readFigureCell(reading: Reading, word: Word, { role }: Column) {
  if (role === 'marker') reading.marker ??= readMarkerCell(word.text);
  if (!isFigureRole(role) || EMPTY_CELL.test(word.text)) return;
  // Some banks print a bare 0 where nothing moved. Other whole numbers are not taken for money: they may be references
  const figure = readFigure(word.text === '0' ? '0.00' : word.text);
  if (figure && !reading.figures[role]) reading.figures[role] = figure;
  else reading.stray = true;
}

interface FoundDate {
  words: Word[];
  span: Span;
  date: PrintedDate;
}

/** The dates on a line, left to right. Each can be up to three words: "1 Apr 2026". */
export function findDates(words: Word[], monthFirst: boolean): FoundDate[] {
  const found: FoundDate[] = [];
  for (let i = 0; i < words.length; i++) {
    for (let n = 3; n > 0; n--) {
      const group = words.slice(i, i + n);
      if (group.length < n || group.some((w, k) => k > 0 && w.x0 - group[k - 1].x1 > 0.8 * w.size)) continue;
      const date = readDate(textOf(group), monthFirst);
      if (!date) continue;
      found.push({ words: group, span: spanOf(group), date });
      i += n - 1;
      break;
    }
  }
  return found;
}

/** Whether more dates can be read as month/day/year than as day/month/year. */
export function isMonthFirst(lines: Line[]): boolean {
  const readable = (monthFirst: boolean) => lines.reduce((n, line) => n + findDates(line.words, monthFirst).length, 0);
  return readable(true) > readable(false);
}
