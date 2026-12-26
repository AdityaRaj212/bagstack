import { placeColumns } from './columns';
import type { Column } from './header';
import { isMonthFirst, readLine, type Reading } from './line-reader';
import type { Line, StatementLayout } from './types';
import { isZero, readFigure, type PrintedDate } from './values';

/** The part of a page that lies under one set of headings. */
export interface Slice {
  lines: Line[];
  columns: Column[];
}

/** One transaction as printed, before its figures are interpreted. */
export interface Row extends Pick<Reading, 'figures' | 'marker'> {
  /** Null when something is printed there that can't be read as a date. */
  date: PrintedDate | null;
  /** Line by line. */
  narration: string[];
  /** Its figures are printed twice or have other text among them. */
  unclear: boolean;
}

export interface Table {
  rows: Row[];
  /** What is printed above the first transaction and below the last one: balances, totals, letterheads, footers. */
  before: Reading[];
  after: Reading[];
}

// "Opening Balance", "Balance B/F", "Sub Total :", "TRANSACTION TOTAL"
const SUMMARY = /^\W*((opening|closing)\s+bal|(balance\s+)?([bc]\/f\b|brought\b|carried\b)|((sub|grand|page|transaction)[\s-]*)?totals?\W*$)/i;
const PAGE_NUMBER = /^page\W*(no\W*)?\d+(\s*(of|\/)\s*\d+)?$/i;

const hasFigures = (r: Reading) => Object.keys(r.figures).length > 0;
const amounts = ({ figures: { debit, credit, amount } }: Pick<Reading, 'figures'>) => [debit, credit, amount].filter(f => f && !isZero(f.value));
/** Shows both an amount and a balance, as every transaction does. */
export const isComplete = (r: Reading) => amounts(r).length > 0 && !!r.figures.balance;

/** A date starts a transaction. So does an unreadable one beside an amount and a balance: it must be shown, not lost. */
const startsRow = (r: Reading) => r.date !== null || (isComplete(r) && /\d/.test(r.dateText) && !readFigure(r.dateText));

function isOutside(r: Reading): boolean {
  if (startsRow(r)) return hasFigures(r) ? !amounts(r).length && SUMMARY.test(r.narration) : r.stray || !!r.dateText;
  return r.stray || !!r.dateText || PAGE_NUMBER.test(r.narration) || (hasFigures(r) && SUMMARY.test(r.narration));
}

const isBlank = (r: Reading) => !r.date && !r.year && !r.narration && !hasFigures(r);

/** Reads the body of a statement table, which can run over many pages. */
export function readTable(slices: Slice[], layout: StatementLayout): Table {
  const pages = readLines(slices, layout);
  // A run is a series of lines without a letterhead, total or footer in between. Those without a transaction are not part of the table
  const runs = pages.flatMap(toRuns).filter(run => run.some(startsRow) && run.some(hasFigures));
  const groups = runs.length ? groupByRow(runs) : [];
  const used = new Set(groups.flat());
  const all = pages.flat();
  const [first, last] = [all.findIndex(r => used.has(r)), all.findLastIndex(r => used.has(r))];
  return {
    rows: groups.flatMap(splitSharedDate).map(toRow),
    before: first < 0 ? all : all.slice(0, first),
    after: first < 0 ? [] : all.slice(last + 1),
  };
}

function readLines(slices: Slice[], layout: StatementLayout): Reading[][] {
  const monthFirst = !!layout.detectDateOrder && isMonthFirst(slices.flatMap(slice => slice.lines));
  const placed = new Map<Slice, Column[]>(sameHeadings(slices).flatMap(group => {
    const columns = placeColumns(group.flatMap(slice => slice.lines), group[0].columns, monthFirst);
    return group.map(slice => [slice, columns] as const);
  }));
  return slices.map(slice => slice.lines.map(line => readLine(line, placed.get(slice)!, monthFirst)));
}

/** Pages whose headings stand in the same places have their text there too, so together they tell most about it. */
function sameHeadings(slices: Slice[]): Slice[][] {
  const groups: Slice[][] = [];
  for (const slice of slices) {
    const same = ([{ columns }]: Slice[]) => columns.length === slice.columns.length && columns.every((c, i) => Math.abs(c.x0 - slice.columns[i].x0) <= 1);
    const group = groups.find(same);
    if (group) group.push(slice);
    else groups.push([slice]);
  }
  return groups;
}

function toRuns(readings: Reading[]): Reading[][] {
  const runs: Reading[][] = [[]];
  for (const reading of readings) {
    if (isOutside(reading)) runs.push([]);
    else if (!isBlank(reading)) runs[runs.length - 1].push(reading);
  }
  return runs;
}

/**
 * Decides which transaction each line belongs to. Usually the date is on the first
 * line and the rest follows below it. Some statements centre the date beside the
 * narration instead, so that part of the text stands above the date it belongs to.
 */
function groupByRow(runs: Reading[][]): Reading[][] {
  const touches = closeness(runs);
  const centred = isCentred(runs, touches);
  const groups: Reading[][] = [];
  for (const run of runs) {
    const starts = run.flatMap((r, i) => (startsRow(r) ? [i] : []));
    // Text above the first date of a page continues the last transaction of the page before
    let top = starts[0];
    while (top > 0 && touches(run[top - 1], run[top])) top--;
    let above = centred ? starts[0] - top : 0;
    if (!centred) groups.at(-1)?.push(...run.slice(top, starts[0]));
    groups.push(run.slice(starts[0] - above, starts[0] + 1));
    for (let n = 1; n < starts.length; n++) {
      const between = run.slice(starts[n - 1] + 1, starts[n]);
      const split = centred ? splitPoint(gapsIn(run.slice(starts[n - 1], starts[n] + 1)), above) : between.length;
      groups[groups.length - 1].push(...between.slice(0, split));
      groups.push([...between.slice(split), run[starts[n]]]);
      above = between.length - split;
    }
    const end = starts[starts.length - 1];
    for (let i = end + 1; i < run.length && touches(run[i - 1], run[i]) && (!centred || i - end <= above); i++) groups[groups.length - 1].push(run[i]);
  }
  return groups;
}

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
const gapsIn = (lines: Reading[]) => lines.slice(1).map((r, i) => r.line.y - lines[i].line.y);

/** The lines from each date to the next, where there are any in between. */
const stretches = (run: Reading[]) => {
  const starts = run.flatMap((r, i) => (startsRow(r) ? [i] : []));
  return starts.slice(1).flatMap((to, n) => (to - starts[n] > 1 ? [run.slice(starts[n], to + 1)] : []));
};

/** Tells whether two lines are close enough to belong to the same table, going by how this statement spaces its lines. */
function closeness(runs: Reading[][]): (a: Reading, b: Reading) => boolean {
  const beforeText = 1.2 * median(runs.flatMap(stretches).flatMap(lines => gapsIn(lines).slice(0, -1)));
  const beforeDate = 1.2 * median(runs.flatMap(run => gapsIn(run).filter((_, i) => startsRow(run[i + 1]))));
  return (a, b) => b.line.y - a.line.y <= Math.max(startsRow(b) ? beforeDate : beforeText, 2.5 * Math.max(a.line.size, b.line.size));
}

/** Gaps count as equal when they differ by less than a tenth. */
const widest = (gaps: number[]) => gaps.flatMap((gap, i) => (gap * 1.1 > Math.max(...gaps) ? [i] : []));

function isCentred(runs: Reading[][], touches: (a: Reading, b: Reading) => boolean): boolean {
  const start = runs[0].findIndex(startsRow);
  let above = start > 0 && touches(runs[0][start - 1], runs[0][start]) ? 1 : 0;
  let below = 0;
  for (const lines of runs.flatMap(stretches)) {
    const [split, ...ties] = widest(gapsIn(lines));
    if (ties.length) above += lines[lines.length - 1].narration ? 0 : 1;
    else if (split === lines.length - 2) below++;
    else above++;
  }
  return above > 0 && above * 3 >= below;
}

/** How many of the lines between two dates belong to the first: up to the widest gap, or as many as it has above it. */
function splitPoint(gaps: number[], above: number): number {
  return widest(gaps).reduce((best, i) => (Math.abs(i - above) < Math.abs(best - above) ? i : best));
}

/** Some statements print a date once for all transactions of that day. Each new amount and balance is another transaction. */
function splitSharedDate(group: Reading[]): Reading[][] {
  const groups: Reading[][] = [[]];
  for (const line of group) {
    const current = groups[groups.length - 1];
    if (isComplete(line) && current.some(hasFigures)) groups.push([{ ...line, date: group.find(startsRow)!.date }]);
    else current.push(line);
  }
  return groups;
}

function toRow(group: Reading[]): Row {
  const row: Row = { date: null, figures: {}, marker: null, narration: [], unclear: false };
  for (const { date, year, figures, marker, narration, stray } of group) {
    if (date) row.date = date;
    if (year && row.date) row.date = { ...row.date, year: row.date.year ?? year };
    row.unclear ||= stray || Object.keys(figures).some(role => role in row.figures);
    row.figures = { ...figures, ...row.figures };
    row.marker ??= marker;
    if (narration) row.narration.push(narration);
  }
  return row;
}
