import { aligned, centre, spanOf } from './geometry';
import type { Column } from './header';
import { findDates, isFigureColumn } from './line-reader';
import type { Line, Span, Word } from './types';
import { readFigure } from './values';

const isDate = ({ role }: Column) => role === 'date' || role === 'valueDate';

/**
 * Works out where the text of each column really stands. A heading can be centred over
 * a wide column whose text starts at the left, but both stay between the headings on
 * either side.
 */
export function placeColumns(lines: Line[], columns: Column[], monthFirst: boolean): Column[] {
  const placed = columns.map((column, i) => {
    if (!isDate(column)) return column;
    const [from, to] = [columns[i - 1]?.x1 ?? -Infinity, columns[i + 1]?.x0 ?? Infinity];
    const dates = lines.flatMap(line => findDates(line.words, monthFirst).find(({ span }) => span.x0 >= from - 1 && span.x1 <= to + 1)?.span ?? []);
    if (!dates.length) return column;
    const place = mainPlace(dates);
    return { ...column, ...place, start: place.x0 };
  });

  // The line with the date is the one that has something in the other columns too
  const dateColumn = placed.find(c => c.role === 'date')!;
  const dated = lines.filter(line => findDates(line.words, monthFirst).some(({ span }) => aligned(span, dateColumn)));
  const startOf = (i: number, end = Infinity) =>
    commonStart(dated, placed.filter(isDate), placed[i - 1]?.x1 ?? -Infinity, Math.min(end, columns[i + 1]?.x0 ?? Infinity, placed[i + 1]?.x0 ?? Infinity));
  const narrationAt = columns.findIndex(c => c.role === 'narration');
  const narrationStart = startOf(narrationAt);
  return placed.map((column, i) => {
    if (isDate(column) || isFigureColumn(column)) return column;
    // A column left of the narration ends where the narration starts, so that has to be known first
    return { ...column, start: i > narrationAt ? startOf(i) : i === narrationAt ? narrationStart : narrationStart && startOf(i, narrationStart) };
  });
}

/** Groups what stands in the same place, give or take a point. */
function byPlace<T>(items: T[], place: (item: T) => number): T[][] {
  const groups: T[][] = [];
  for (const item of [...items].sort((a, b) => place(a) - place(b))) {
    const group = groups.at(-1);
    if (group && place(item) - place(group[0]) <= 2) group.push(item);
    else groups.push([item]);
  }
  return groups;
}

/** The leftmost place where many dates line up by their left, middle or right. Stray ones are few, or further right in a narration. */
function mainPlace(dates: Span[]): Span {
  const groups = [(s: Span) => s.x0, centre, (s: Span) => s.x1].flatMap(edge => byPlace(dates, edge));
  const most = Math.max(...groups.map(group => group.length));
  const places = groups.filter(group => group.length * 3 >= most).map(spanOf);
  return places.reduce((best, place) => (place.x0 < best.x0 || (place.x0 === best.x0 && place.x1 > best.x1) ? place : best));
}

/** Where most lines start their text between two places. Undefined when they don't agree, as in a centred column. */
function commonStart(lines: Line[], dates: Column[], from: number, to: number): number | undefined {
  const inDates = (word: Word) => dates.some(column => aligned(word, column));
  // Text starts after a gap, or right after a date
  const startsText = (words: Word[], i: number, size: number) =>
    !inDates(words[i]) && !readFigure(words[i].text) && (i === 0 || words[i].x0 - words[i - 1].x1 > 0.6 * size || inDates(words[i - 1]));
  const starts = lines.flatMap(({ words, size }) => words.find((w, i) => w.x0 >= from && w.x0 < to && startsText(words, i, size))?.x0 ?? []);
  return byPlace(starts, x => x).find(group => group.length * 2 > starts.length)?.[0];
}
