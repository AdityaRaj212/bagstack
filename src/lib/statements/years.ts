import { StatementError } from './errors';
import { toIsoDate, type PrintedDate } from './values';

/** Long enough that every month fits; only used to compare days, never as real day numbers. */
const MONTH = 31;
const YEAR = 12 * MONTH;

/**
 * Turns printed dates into ISO dates; one that can't be read becomes ''. Where no year
 * is printed it has to follow from the statement period, or from the user saying which
 * year the statement ends in. It is never guessed.
 */
export function toIsoDates(dates: Array<PrintedDate | null>, period: [string, string] | null, endYear?: number): string[] {
  const inYears = (years: number[]) => dates.map((date, i) => (date && toIsoDate(date, date.year ?? years[i])) || '');
  if (dates.every(date => !date || date.year !== null)) return inYears([]);
  if (endYear) return inYears(yearsEndingIn(dates, endYear));
  const fitting = yearsIn(period).map(year => inYears(yearsEndingIn(dates, year))).filter(isos => isos.every(iso => !iso || (iso >= period![0] && iso <= period![1])));
  if (fitting.length !== 1) throw new StatementError('year_needed');
  return fitting[0];
}

function yearsIn(period: [string, string] | null): number[] {
  if (!period) return [];
  const [from, to] = period.map(iso => Number(iso.slice(0, 4)));
  return Array.from({ length: to - from + 1 }, (_, i) => from + i);
}

/** Follows the dates row by row, in whichever order they are printed, counting a year each time they pass 1 January. */
function yearsEndingIn(dates: Array<PrintedDate | null>, endYear: number): number[] {
  let year = 0;
  let previous: number | null = null;
  const years = dates.map(date => {
    if (!date) return year;
    const day = date.month * MONTH + date.day;
    // Neighbouring rows are never half a year apart, so a jump that big means the year has changed
    if (previous !== null) year -= Math.round((day + year * YEAR - previous) / YEAR);
    previous = day + year * YEAR;
    return year;
  });
  return years.map(y => endYear - Math.max(...years) + y);
}
