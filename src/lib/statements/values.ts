/** Reads printed figures and dates. Figures stay decimal strings: nothing here does arithmetic. */

export type Marker = 'dr' | 'cr';

export interface Figure {
  /** Plain decimal string, e.g. "-1234.50". */
  value: string;
  marker: Marker | null;
}

// 1,234.50 | 12,34,567.89 | 1234.50 | .00, with an optional currency sign, minus, brackets or Dr/Cr.
// The rupee sign often decodes as "C" or "`" because of broken fonts.
const FIGURE = /^([-+(])?(?:rs\.?|inr|c|[^\w\s.,()+-])?([-+])?(\d{1,3}(?:,\d{2,3})+|\d+)?(\.\d{2})([-+])?\)?(?:\(?(dr|cr)\.?\)?)?$/i;

export function readFigure(text: string): Figure | null {
  const match = FIGURE.exec(text.replace(/\s/g, ''));
  if (!match) return null;
  const [, before, sign, whole = '0', fraction, after, marker] = match;
  const value = whole.replace(/,/g, '').replace(/^0+(?=\d)/, '') + fraction;
  const negative = before === '(' || [before, sign, after].includes('-');
  return { value: negative && !isZero(value) ? `-${value}` : value, marker: (marker?.toLowerCase() as Marker) ?? null };
}

export const readMarker = (text: string): Marker | null => (/^\(?(dr|cr)\.?\)?$/i.exec(text)?.[1].toLowerCase() as Marker) ?? null;
const COLUMN_MARKERS: Record<Marker, RegExp> = { dr: /^(debit|withdrawal|expense)$/i, cr: /^(credit|deposit|income)$/i };
/** In a column of their own, markers can also be written out. */
export const readMarkerCell = (text: string): Marker | null =>
  readMarker(text) ?? (COLUMN_MARKERS.dr.test(text) ? 'dr' : COLUMN_MARKERS.cr.test(text) ? 'cr' : null);
export const isZero = (value: string) => /^-?0+\.0+$/.test(value);
export const negate = (value: string) => (isZero(value) ? value : value.startsWith('-') ? value.slice(1) : `-${value}`);

export interface PrintedDate {
  day: number;
  month: number;
  year: number | null;
}

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const NUMERIC = /^(\d{1,2})([-/.])(\d{1,2})(?:\2(\d{4}|\d{2}))?$/;
const YEAR_FIRST = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/;
const DAY_THEN_NAME = /^(\d{1,2})[\s\-/.]*([a-z]{3,9})[\s\-/.,']*(\d{4}|\d{2})?$/i;
const NAME_THEN_DAY = /^([a-z]{3,9})\.?\s*(\d{1,2})(?:[\s,]+(\d{4}))?$/i;

const monthNumber = (name: string) => MONTHS.findIndex(m => m.startsWith(name.toLowerCase())) + 1;
const fullYear = (year?: string) => (year ? Number(year.length === 2 ? `20${year}` : year) : null);

/** Reads a date printed any of the ways statements do. The year may be missing. */
export function readDate(text: string, monthFirst = false): PrintedDate | null {
  const s = text.trim().replace(/\s*([-/.])\s*/g, '$1');
  let date: PrintedDate | null = null;
  let m: RegExpExecArray | null;
  if ((m = NUMERIC.exec(s))) {
    // "12.04" is more likely an amount than a date
    if (m[2] === '.' && !m[4]) return null;
    const [day, month] = monthFirst ? [m[3], m[1]] : [m[1], m[3]];
    date = { day: Number(day), month: Number(month), year: fullYear(m[4]) };
  } else if ((m = YEAR_FIRST.exec(s))) date = { day: Number(m[3]), month: Number(m[2]), year: Number(m[1]) };
  else if ((m = DAY_THEN_NAME.exec(s))) date = { day: Number(m[1]), month: monthNumber(m[2]), year: fullYear(m[3]) };
  else if ((m = NAME_THEN_DAY.exec(s))) date = { day: Number(m[2]), month: monthNumber(m[1]), year: fullYear(m[3]) };
  return date && date.month >= 1 && date.month <= 12 && date.day >= 1 && date.day <= 31 ? date : null;
}

const DATE_TEXT = String.raw`\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}|\d{1,2}[\s-]*[a-z]{3,9}[\s,-]*(?:\d{4}|\d{2}\b)?|[a-z]{3,9}\s+\d{1,2}(?:,?\s*\d{4})?`;
const DATE_RANGE = new RegExp(String.raw`(?<![\w/-])(${DATE_TEXT})\W*(?:to|till|until|-|\u2013)\W*(${DATE_TEXT})(?![\w/-])`, 'i');

/** The first "from ... to ..." in a line of text, as ISO dates. */
export function readPeriod(text: string): [string, string] | null {
  const match = DATE_RANGE.exec(text);
  const [from, to] = [match?.[1], match?.[2]].map(part => (part ? readDate(part) : null));
  if (!from || !to?.year) return null;
  const [start, end] = [toIsoDate(from, from.year ?? to.year), toIsoDate(to, to.year)];
  return start && end && start <= end ? [start, end] : null;
}

/** ISO form, or null when the calendar has no such day. */
export function toIsoDate({ day, month }: Pick<PrintedDate, 'day' | 'month'>, year: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return date.toISOString().slice(0, 10);
}
