import { formatPeriod } from '../date';

/**
 * How an answer is laid out for the user. Built by code from the query result, never by a model.
 * All amounts are in minor units; the page formats them.
 */
export interface AnswerView {
  title: string;
  /** The dates the answer covers, in words. */
  period?: string;
  /** The one figure that answers the question, when there is one. */
  amount?: number;
  note?: string;
  currency: string;
  sections: AnswerSection[];
}

export interface AnswerSection {
  title?: string;
  total?: number;
  rows: AnswerRow[];
}

export interface AnswerRow {
  label: string;
  detail?: string;
  amount: number;
  /** Length of the row's bar, 0-100. Left out when the rows are not being compared. */
  bar?: number;
  /** Shows the amount as money in or money out. */
  signed?: boolean;
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const PRESET_NAMES: Record<string, string> = {
  this_month: 'This month',
  last_month: 'Last month',
  this_year: 'This year',
  last_year: 'Last year',
  last_7_days: 'Last 7 days',
  last_30_days: 'Last 30 days',
  last_90_days: 'Last 90 days',
};

export interface ResolvedPeriod {
  preset: string;
  start: string;
  end: string;
}

/** "Last month", or the dates themselves when the user named them. */
export function periodName({ preset, start, end }: ResolvedPeriod): string {
  if (preset === 'all_time') return 'All time';
  return PRESET_NAMES[preset] ?? formatPeriod(start, end);
}

/** "Last month (Nov 2026)" */
export function periodText(period: ResolvedPeriod): string {
  const name = periodName(period);
  return PRESET_NAMES[period.preset] ? `${name} (${formatPeriod(period.start, period.end)})` : name;
}

/** Gives every row a bar, measured against the largest. */
export function withBars(rows: AnswerRow[]): AnswerRow[] {
  const largest = Math.max(0, ...rows.map(row => row.amount));
  return rows.map(row => ({ ...row, bar: largest > 0 ? Math.round((Math.max(0, row.amount) * 100) / largest) : 0 }));
}

/** "34% of spending". Whole percentages, so a small share is not shown as nothing. */
export function shareOf(amount: number, total: number, of: string): string {
  const percent = Math.round((amount * 100) / total);
  return `${percent < 1 ? 'Less than 1' : percent}% of ${of}`;
}
