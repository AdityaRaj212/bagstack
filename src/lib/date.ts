/**
 * Date Formatting Utilities
 * Standardizes user-facing dates to DD-MM-YYYY format across the application.
 * Database persistence and API contracts remain ISO (YYYY-MM-DD) for SQL indexing.
 */

const MONTH_NAMES_SHORT = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'
];

const WEEKDAY_NAMES_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/**
 * The YYYY-MM month a Date falls in, by local time. `toISOString()` converts to UTC first, which turns
 * midnight on the 1st in India into the previous month.
 */
export function toMonthKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

/**
 * The YYYY-MM-DD of a Date by local time, for the same reason.
 */
export function toDateKey(date: Date): string {
  return `${toMonthKey(date)}-${String(date.getDate()).padStart(2, '0')}`;
}

/**
 * Parses any date string (YYYY-MM-DD or ISO timestamp) into year, month (1-indexed), day
 */
export function parseDateParts(dateStr?: string | null): { year: number; month: number; day: number } | null {
  if (!dateStr) return null;
  const clean = dateStr.trim();
  if (!clean) return null;

  // If ISO with time e.g. 2026-09-08T12:00:00Z
  const dateOnly = clean.includes('T') ? clean.split('T')[0] : clean.split(' ')[0];
  const parts = dateOnly.split('-');

  if (parts.length === 3) {
    const year = parseInt(parts[0], 10);
    const month = parseInt(parts[1], 10);
    const day = parseInt(parts[2], 10);
    if (!isNaN(year) && !isNaN(month) && !isNaN(day)) {
      return { year, month, day };
    }
  }

  // Fallback via Date object
  const d = new Date(clean);
  if (isNaN(d.getTime())) return null;
  return {
    year: d.getFullYear(),
    month: d.getMonth() + 1,
    day: d.getDate(),
  };
}

/**
 * Formats date into DD-MM-YYYY string (e.g. "08-09-2026").
 * Replaces raw YYYY-MM-DD everywhere in the user interface.
 */
export function formatDateDMY(dateStr?: string | null): string {
  if (!dateStr) return '';
  const parsed = parseDateParts(dateStr);
  if (!parsed) return dateStr;

  const dd = parsed.day.toString().padStart(2, '0');
  const mm = parsed.month.toString().padStart(2, '0');
  const yyyy = parsed.year.toString();

  return `${dd}-${mm}-${yyyy}`;
}

/**
 * Formats date into DD-MM-YYYY with weekday abbreviation (e.g. "08-09-2026 (Tue)").
 * Ideal for date picker triggers and headers.
 */
export function formatDateWithWeekday(dateStr?: string | null): string {
  if (!dateStr) return '';
  const parsed = parseDateParts(dateStr);
  if (!parsed) return dateStr;

  const dd = parsed.day.toString().padStart(2, '0');
  const mm = parsed.month.toString().padStart(2, '0');
  const yyyy = parsed.year.toString();

  const d = new Date(parsed.year, parsed.month - 1, parsed.day);
  const weekday = WEEKDAY_NAMES_SHORT[d.getDay()] || '';

  return `${dd}-${mm}-${yyyy}${weekday ? ` (${weekday})` : ''}`;
}

/**
 * Formats a YYYY-MM or YYYY-MM-DD into "Month Year" (e.g. "Sep 2026")
 */
export function formatMonthYear(monthStr?: string | null): string {
  if (!monthStr) return '';
  const parts = monthStr.split('-');
  if (parts.length >= 2) {
    const y = parseInt(parts[0], 10);
    const m = parseInt(parts[1], 10);
    if (!isNaN(y) && !isNaN(m) && m >= 1 && m <= 12) {
      return `${MONTH_NAMES_SHORT[m - 1]} ${y}`;
    }
  }
  return monthStr;
}

/**
 * Formats date into words (e.g. "8 Sep 2026"), for reading rather than for tables.
 */
export function formatDateWords(dateStr?: string | null): string {
  const parsed = parseDateParts(dateStr);
  if (!parsed) return dateStr ?? '';
  return `${parsed.day} ${MONTH_NAMES_SHORT[parsed.month - 1]} ${parsed.year}`;
}

/**
 * Formats a range in as few words as it needs: "Nov 2026" for a whole month, "2026" for a whole year,
 * "8 Sep 2026" for one day, otherwise "1 Dec to 26 Dec 2026".
 */
export function formatPeriod(start: string, end: string): string {
  const a = parseDateParts(start);
  const b = parseDateParts(end);
  if (!a || !b) return `${start} to ${end}`;
  if (start === end) return formatDateWords(start);
  const wholeMonths = a.day === 1 && b.day === new Date(b.year, b.month, 0).getDate();
  if (a.year === b.year) {
    if (wholeMonths && a.month === b.month) return formatMonthYear(start);
    if (wholeMonths && a.month === 1 && b.month === 12) return String(a.year);
    return `${a.day} ${MONTH_NAMES_SHORT[a.month - 1]} to ${formatDateWords(end)}`;
  }
  return `${formatDateWords(start)} to ${formatDateWords(end)}`;
}

/**
 * Converts user input in DD-MM-YYYY format back to ISO YYYY-MM-DD
 */
export function parseDMYToISO(dmyStr: string): string | null {
  const parts = dmyStr.trim().split(/[-/.]/);
  if (parts.length !== 3) return null;

  const day = parseInt(parts[0], 10);
  const month = parseInt(parts[1], 10);
  const year = parseInt(parts[2], 10);

  if (isNaN(day) || isNaN(month) || isNaN(year)) return null;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;

  const yyyy = year < 100 ? (year > 50 ? 1900 + year : 2000 + year) : year;
  return `${yyyy.toString()}-${month.toString().padStart(2, '0')}-${day.toString().padStart(2, '0')}`;
}

/**
 * Whole days from today to a date, by the calendar: 0 today, 1 tomorrow, -3 three days ago.
 */
export function daysUntil(dateStr?: string | null, today: Date = new Date()): number | null {
  const date = parseDateParts(dateStr);
  if (!date) return null;
  const from = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.round((Date.UTC(date.year, date.month - 1, date.day) - from) / 86_400_000);
}

/**
 * Formats a due date the way people say it: "Today", "Tomorrow", "In 5 days", "3 days late", otherwise "8 Sep 2026".
 */
export function formatDue(dateStr?: string | null, today: Date = new Date()): string {
  const days = daysUntil(dateStr, today);
  if (days === null) return 'No date';
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days < 0) return `${-days} day${days === -1 ? '' : 's'} late`;
  return days <= 14 ? `In ${days} days` : formatDateWords(dateStr);
}
