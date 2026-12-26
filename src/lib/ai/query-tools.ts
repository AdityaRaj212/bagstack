import { z } from 'zod';
import type { DatabaseSync } from 'node:sqlite';
import { FinanceService } from '../finance-service';
import { formatMoney } from '../money';
import { formatDateDMY, formatDateWords, formatPeriod } from '../date';
import { periodName, periodText, plural, shareOf, withBars, type AnswerRow, type AnswerView } from './answer-view';
import type { ToolDefinition } from './provider';
import { isValidIsoDate } from './validation';

/**
 * Fixed set of read-only query functions the model may choose from.
 *
 * The model supplies only arguments. The profile (userId) is bound when the
 * executor is constructed from the authenticated session and is never an
 * argument, so a question cannot reach another profile's data. All SQL is
 * static and parameterised.
 */

export const PERIOD_PRESETS = [
  'this_month',
  'last_month',
  'this_year',
  'last_year',
  'last_7_days',
  'last_30_days',
  'last_90_days',
  'all_time',
  'custom',
] as const;

const PeriodSchema = z.strictObject({
  preset: z.enum(PERIOD_PRESETS),
  start_date: z.string().nullable().describe('YYYY-MM-DD, only with preset "custom"'),
  end_date: z.string().nullable().describe('YYYY-MM-DD inclusive, only with preset "custom"'),
});
export type Period = z.infer<typeof PeriodSchema>;

function buildArgSchemas(categoryNames: [string, ...string[]]) {
  const category = z.enum(categoryNames).nullable().describe('Category name from the list, or null for all categories');
  const limit = z.number().int().nullable().describe('Max rows to return (1-50), null for default');
  const merchants = z
    .array(z.string())
    .nullable()
    .describe('Merchant name fragments, e.g. ["Uber"]. Several are combined into one result. Null for all merchants');
  return {
    total_spending: z.strictObject({
      period: PeriodSchema,
      category,
      merchants,
    }),
    total_income: z.strictObject({ period: PeriodSchema, category }),
    net_savings: z.strictObject({ period: PeriodSchema }),
    spending_by_category: z.strictObject({ period: PeriodSchema, limit }),
    top_merchants: z.strictObject({ period: PeriodSchema, limit }),
    account_balances: z.strictObject({}),
    list_transactions: z.strictObject({
      period: PeriodSchema,
      category,
      merchants,
      direction: z.enum(['debit', 'credit']).nullable().describe('debit = spending, credit = income'),
      limit,
    }),
    compare_spending: z.strictObject({ period_a: PeriodSchema, period_b: PeriodSchema, category }),
    average_monthly_spending: z.strictObject({
      months: z.number().int().describe('Number of complete past months to average over (1-24)'),
      category,
    }),
  };
}

export type QueryToolName = keyof ReturnType<typeof buildArgSchemas>;

const DESCRIPTIONS: Record<QueryToolName, string> = {
  total_spending: 'Total amount spent (expenses) in a period, optionally for one category (includes its subcategories) or for one or more merchants.',
  total_income: 'Total income received in a period, optionally for one income category.',
  net_savings: 'How much was saved in a period: total income minus total spending.',
  spending_by_category: 'Breakdown of spending by top-level category for a period, largest first.',
  top_merchants: 'Merchants with the highest total spending in a period.',
  account_balances: 'Current balance of every active account and the net total.',
  list_transactions: 'List individual transactions in a period, newest first, with optional filters.',
  compare_spending: 'Compare total spending between two periods, optionally for one category.',
  average_monthly_spending: 'Average monthly spending over the last N complete months, optionally for one category.',
};

export interface QueryResult {
  tool: QueryToolName;
  args: unknown;
  /** Primary numeric answer in minor units (or a count), used for scoring. */
  value: number | null;
  /** The answer in one sentence. */
  answer: string;
  /** The same answer, laid out for the page. */
  view: AnswerView;
  data: unknown;
}

function isoOf(d: Date) {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

export function resolvePeriod(p: Period, today: string): { start: string; end: string; label: string } {
  const [y, m, d] = today.split('-').map(Number);
  const utc = (yy: number, mm: number, dd: number) => isoOf(new Date(Date.UTC(yy, mm - 1, dd)));
  const daysBack = (n: number) => utc(y, m, d - (n - 1));
  switch (p.preset) {
    case 'this_month':
      return { start: utc(y, m, 1), end: today, label: 'this month' };
    case 'last_month':
      return { start: utc(y, m - 1, 1), end: utc(y, m, 0), label: 'last month' };
    case 'this_year':
      return { start: `${y}-01-01`, end: today, label: 'this year' };
    case 'last_year':
      return { start: `${y - 1}-01-01`, end: `${y - 1}-12-31`, label: 'last year' };
    case 'last_7_days':
      return { start: daysBack(7), end: today, label: 'in the last 7 days' };
    case 'last_30_days':
      return { start: daysBack(30), end: today, label: 'in the last 30 days' };
    case 'last_90_days':
      return { start: daysBack(90), end: today, label: 'in the last 90 days' };
    case 'all_time':
      return { start: '0000-01-01', end: '9999-12-31', label: 'in total' };
    case 'custom': {
      if (!p.start_date || !p.end_date || !isValidIsoDate(p.start_date) || !isValidIsoDate(p.end_date) || p.start_date > p.end_date) {
        throw new QueryArgError('Custom period needs valid start_date <= end_date');
      }
      return { start: p.start_date, end: p.end_date, label: `from ${formatDateDMY(p.start_date)} to ${formatDateDMY(p.end_date)}` };
    }
  }
}

export class QueryArgError extends Error {}

const MAX_MERCHANTS = 10;

function isBlank(v: unknown): boolean {
  return v === null || v === undefined || (typeof v === 'string' && /^(?:none|null)?$/i.test(v.trim()));
}

/**
 * Forgives the ways models phrase "nothing here": leaving a nullable argument out,
 * writing "None" or "" for null, or adding an extra empty field. Never changes what was
 * asked for: an unexpected field that holds a value is kept so strict parsing rejects it,
 * because ignoring a filter would present an unfiltered figure as if it were filtered.
 */
export function normalizeArgs(schema: z.ZodObject, raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const input = raw as Record<string, unknown>;
  const fields = schema.shape as Record<string, z.ZodType>;
  const known = (k: string) => Object.prototype.hasOwnProperty.call(fields, k);
  if (Object.keys(input).some(k => !known(k) && !isBlank(input[k]))) return raw;

  const out: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(fields)) {
    const value = Object.prototype.hasOwnProperty.call(input, key) ? input[key] : undefined;
    if (field instanceof z.ZodObject) out[key] = normalizeArgs(field, value);
    else if (!(field instanceof z.ZodNullable)) out[key] = value;
    else {
      const inner = field.unwrap();
      if (inner instanceof z.ZodArray) {
        const list = (Array.isArray(value) ? value : [value]).filter(v => !isBlank(v));
        out[key] = list.length ? list : null;
      } else {
        // A category may really be called "None"
        const literal = inner instanceof z.ZodEnum && inner.safeParse(value).success;
        out[key] = isBlank(value) && !literal ? null : value;
      }
    }
  }
  return out;
}

/** Strict tool schemas reject numeric bounds; ranges are clamped in the executors instead. */
function stripNumericBounds(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(stripNumericBounds);
  if (!node || typeof node !== 'object') return node;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node)) {
    if (k === 'minimum' || k === 'maximum' || k === 'exclusiveMinimum' || k === 'exclusiveMaximum') continue;
    out[k] = stripNumericBounds(v);
  }
  return out;
}

const lowerFirst = (s: string) => (/^(This|Last|All) /.test(s) ? s[0].toLowerCase() + s.slice(1) : s);

/** Says what is unusual about an account's place in the list. */
function accountDetail({ type, worth, include_in_net_worth }: { type: string; worth: number; include_in_net_worth: number }): string {
  const kind = type.replace(/_/g, ' ');
  return [
    kind[0].toUpperCase() + kind.slice(1),
    type === 'credit_card' ? worth > 0 && 'paid in advance' : worth < 0 && type !== 'loan' && type !== 'liability' && 'overdrawn',
    !include_in_net_worth && 'not counted in the total',
  ].filter(Boolean).join(', ');
}

export class QueryExecutor {
  private readonly finance: FinanceService;
  private readonly categories: Array<{ id: string; name: string; parent_id: string | null; type: string }>;
  private readonly schemas: ReturnType<typeof buildArgSchemas>;

  constructor(
    private readonly db: DatabaseSync,
    private readonly userId: string,
    private readonly today: string,
    private readonly currency = 'INR'
  ) {
    this.finance = new FinanceService(db);
    this.categories = this.finance.getCategories(userId).categories;
    const names = [...new Set(this.categories.map(c => c.name))];
    this.schemas = buildArgSchemas((names.length ? names : ['Uncategorized']) as [string, ...string[]]);
  }

  toolDefinitions(): ToolDefinition[] {
    return (Object.keys(this.schemas) as QueryToolName[]).map(name => {
      const { $schema: _ignored, ...inputSchema } = stripNumericBounds(z.toJSONSchema(this.schemas[name])) as Record<string, unknown>;
      return { name, description: DESCRIPTIONS[name], inputSchema };
    });
  }

  isTool(name: string): name is QueryToolName {
    return Object.prototype.hasOwnProperty.call(this.schemas, name);
  }

  /** Validates model-supplied arguments and runs the matching read-only query. */
  execute(name: string, rawArgs: unknown): QueryResult {
    if (!this.isTool(name)) throw new QueryArgError(`Unknown tool ${name}`);
    const parsed = this.schemas[name].safeParse(normalizeArgs(this.schemas[name], rawArgs));
    if (!parsed.success) throw new QueryArgError(`Invalid arguments for ${name}: ${parsed.error.issues[0]?.message}`);
    const args = parsed.data as any;

    switch (name) {
      case 'total_spending':
        return this.totalByType('expense', name, args);
      case 'total_income':
        return this.totalByType('income', name, args);
      case 'net_savings':
        return this.netSavings(args);
      case 'spending_by_category':
        return this.spendingByCategory(args);
      case 'top_merchants':
        return this.topMerchants(args);
      case 'account_balances':
        return this.accountBalances();
      case 'list_transactions':
        return this.listTransactions(args);
      case 'compare_spending':
        return this.compareSpending(args);
      case 'average_monthly_spending':
        return this.averageMonthly(args);
    }
  }

  private money(v: number) {
    return formatMoney(v, this.currency);
  }

  /** Category plus its subcategories, so "Food & Dining" includes "Groceries". */
  private categoryIds(name: string | null): string[] | null {
    if (!name) return null;
    const matches = this.categories.filter(c => c.name === name);
    if (matches.length === 0) throw new QueryArgError(`Unknown category ${name}`);
    const ids = new Set(matches.map(c => c.id));
    for (const c of this.categories) if (c.parent_id && ids.has(c.parent_id)) ids.add(c.id);
    return [...ids];
  }

  /** JSON array for json_each, or null for no filter. Matching any fragment is enough, so no row counts twice. */
  private merchantFilter(merchants: string[] | null | undefined): string | null {
    if (!merchants) return null;
    if (merchants.length > MAX_MERCHANTS) throw new QueryArgError(`Too many merchants (max ${MAX_MERCHANTS})`);
    return JSON.stringify(merchants.map(m => m.trim()));
  }

  private sumExpenses(start: string, end: string, catIds: string[] | null, merchants: string | null, type: 'expense' | 'income' = 'expense') {
    // Static SQL; the optional filters are bound to placeholders, never interpolated.
    const catJson = catIds ? JSON.stringify(catIds) : null;
    const row = this.db.prepare(`
      SELECT COALESCE(SUM(amount), 0) as total, COUNT(*) as count
      FROM transactions
      WHERE user_id = ? AND type = ? AND is_deleted = 0 AND date >= ? AND date <= ?
        AND (? IS NULL OR category_id IN (SELECT value FROM json_each(?)))
        AND (? IS NULL OR EXISTS (SELECT 1 FROM json_each(?) m WHERE LOWER(merchant_name) LIKE '%' || LOWER(m.value) || '%'))
    `).get(this.userId, type, start, end, catJson, catJson, merchants, merchants) as { total: number; count: number };
    return row;
  }

  private totalByType(type: 'expense' | 'income', tool: QueryToolName, args: { period: Period; category: string | null; merchants?: string[] | null }): QueryResult {
    const p = resolvePeriod(args.period, this.today);
    const { total, count } = this.sumExpenses(p.start, p.end, this.categoryIds(args.category), this.merchantFilter(args.merchants), type);
    const what = `${args.category ? ` on ${args.category}` : ''}${args.merchants ? ` at ${args.merchants.join(' and ')}` : ''}`;
    const verb = type === 'expense' ? 'You spent' : 'You received';
    return {
      tool,
      args,
      value: total,
      answer: `${verb} ${this.money(total)}${what} ${p.label} (${count} transaction${count === 1 ? '' : 's'}).`,
      view: {
        title: `${type === 'expense' ? 'You spent' : 'You received'}${what}`,
        period: periodText({ ...args.period, ...p }),
        amount: total,
        note: count === 0 ? 'Nothing recorded for this.' : `Across ${plural(count, type === 'expense' ? 'payment' : 'deposit')}`,
        currency: this.currency,
        sections: [],
      },
      data: { start: p.start, end: p.end, total, count },
    };
  }

  /** Same definition as the dashboard: income minus expenses, transfers excluded. */
  private netSavings(args: { period: Period }): QueryResult {
    const p = resolvePeriod(args.period, this.today);
    const income = this.sumExpenses(p.start, p.end, null, null, 'income').total;
    const spending = this.sumExpenses(p.start, p.end, null, null).total;
    const net = income - spending;
    const detail = `${this.money(income)} income, ${this.money(spending)} spending`;
    return {
      tool: 'net_savings',
      args,
      value: net,
      answer: net >= 0
        ? `You saved ${this.money(net)} ${p.label} (${detail}).`
        : `You spent ${this.money(-net)} more than you earned ${p.label} (${detail}).`,
      view: {
        title: net >= 0 ? 'You saved' : 'You spent more than you earned, by',
        period: periodText({ ...args.period, ...p }),
        amount: Math.abs(net),
        currency: this.currency,
        sections: [{ rows: withBars([{ label: 'Money in', amount: income }, { label: 'Money out', amount: spending }]) }],
      },
      data: { start: p.start, end: p.end, income, spending, net },
    };
  }

  private spendingByCategory(args: { period: Period; limit: number | null }): QueryResult {
    const p = resolvePeriod(args.period, this.today);
    const limit = Math.min(Math.max(args.limit ?? 10, 1), 50);
    const rows = this.db.prepare(`
      SELECT COALESCE(parent.name, c.name, 'Uncategorized') as category, SUM(t.amount) as total
      FROM transactions t
      LEFT JOIN categories c ON c.id = t.category_id
      LEFT JOIN categories parent ON parent.id = c.parent_id
      WHERE t.user_id = ? AND t.type = 'expense' AND t.is_deleted = 0 AND t.date >= ? AND t.date <= ?
      GROUP BY 1
      ORDER BY total DESC
      LIMIT ?
    `).all(this.userId, p.start, p.end, limit) as Array<{ category: string; total: number }>;
    const top = rows[0];
    const all = this.sumExpenses(p.start, p.end, null, null).total;
    return {
      tool: 'spending_by_category',
      args,
      value: top ? top.total : 0,
      answer: rows.length
        ? `Spending by category ${p.label}: ${rows.map(r => `${r.category} ${this.money(r.total)}`).join(', ')}.`
        : `No spending recorded ${p.label}.`,
      view: this.ranking('Where your money went', args.period, p, all, rows.map(r => ({ label: r.category, amount: r.total, detail: shareOf(r.total, all, 'your spending') }))),
      data: rows,
    };
  }

  private topMerchants(args: { period: Period; limit: number | null }): QueryResult {
    const p = resolvePeriod(args.period, this.today);
    const limit = Math.min(Math.max(args.limit ?? 5, 1), 50);
    const rows = this.db.prepare(`
      SELECT merchant_name as merchant, SUM(amount) as total, COUNT(*) as count
      FROM transactions
      WHERE user_id = ? AND type = 'expense' AND is_deleted = 0 AND merchant_name IS NOT NULL AND date >= ? AND date <= ?
      GROUP BY merchant_name
      ORDER BY total DESC
      LIMIT ?
    `).all(this.userId, p.start, p.end, limit) as Array<{ merchant: string; total: number; count: number }>;
    return {
      tool: 'top_merchants',
      args,
      value: rows[0]?.total ?? 0,
      answer: rows.length
        ? `Top merchants ${p.label}: ${rows.map(r => `${r.merchant} ${this.money(r.total)}`).join(', ')}.`
        : `No spending recorded ${p.label}.`,
      view: this.ranking('Where you spent the most', args.period, p, null, rows.map(r => ({ label: r.merchant, amount: r.total, detail: plural(r.count, 'payment') }))),
      data: rows,
    };
  }

  /** Largest first. With the total given, it leads, and whatever the list leaves out is added up in a last row. */
  private ranking(title: string, period: Period, dates: { start: string; end: string }, total: number | null, rows: AnswerRow[]): AnswerView {
    const rest = total === null ? 0 : total - rows.reduce((sum, row) => sum + row.amount, 0);
    const listed = rest > 0 ? [...rows, { label: 'Everything else', amount: rest, detail: shareOf(rest, total!, 'your spending') }] : rows;
    return {
      title,
      period: periodText({ ...period, ...dates }),
      amount: rows.length && total !== null ? total : undefined,
      note: rows.length ? undefined : 'No spending recorded.',
      currency: this.currency,
      sections: rows.length ? [{ rows: withBars(listed) }] : [],
    };
  }

  /** Cards and loans store what is owed as a positive balance. Counted the same way as on the dashboard. */
  private accountBalances(): QueryResult {
    const rows = this.db.prepare(`
      SELECT name, type, current_balance as balance, include_in_net_worth
      FROM accounts WHERE user_id = ? AND archived = 0
      ORDER BY sort_order, name
    `).all(this.userId) as Array<{ name: string; type: string; balance: number; include_in_net_worth: number }>;
    const accounts = rows.map(r => {
      const debt = r.type === 'credit_card' || r.type === 'loan' || r.type === 'liability';
      const worth = r.type === 'credit_card' ? -r.balance : debt ? -Math.max(0, r.balance) : r.balance;
      return { ...r, worth, owed: worth < 0 || (debt && worth === 0) };
    });
    const sum = (list: typeof accounts) => list.filter(r => r.include_in_net_worth).reduce((acc, r) => acc + r.worth, 0);
    const total = sum(accounts);
    const { loans } = this.db.prepare('SELECT COUNT(*) as loans FROM loans WHERE user_id = ? AND outstanding_principal > 0').get(this.userId) as { loans: number };
    const owed = accounts.filter(r => r.owed);
    const own = accounts.filter(r => !r.owed);
    const section = (title: string, list: typeof accounts) => ({
      title,
      total: Math.abs(sum(list)),
      rows: list.map(r => ({ label: r.name, detail: accountDetail(r), amount: Math.abs(r.worth) })),
    });
    return {
      tool: 'account_balances',
      args: {},
      value: total,
      answer: rows.length
        ? `${accounts.map(r => `${r.name}: ${this.money(Math.abs(r.worth))}${r.owed ? ' owed' : ''}`).join(', ')}. Net total ${this.money(total)}.`
        : 'You have no accounts yet.',
      view: {
        title: 'Your total balance',
        period: rows.length ? `As of ${formatDateWords(this.today)}` : undefined,
        amount: rows.length ? total : undefined,
        note: rows.length
          ? [owed.some(r => r.worth < 0) && 'What is in your accounts, minus what you owe on them.', loans > 0 && 'Loans from the Loans & EMIs page are not counted.'].filter(Boolean).join(' ') || undefined
          : 'You have no accounts yet.',
        currency: this.currency,
        sections: [...(own.length ? [section('Money you have', own)] : []), ...(owed.length ? [section('Money you owe', owed)] : [])],
      },
      data: { accounts: rows, total },
    };
  }

  private listTransactions(args: { period: Period; category: string | null; merchants: string[] | null; direction: 'debit' | 'credit' | null; limit: number | null }): QueryResult {
    const p = resolvePeriod(args.period, this.today);
    const limit = Math.min(Math.max(args.limit ?? 10, 1), 50);
    const catIds = this.categoryIds(args.category);
    const catJson = catIds ? JSON.stringify(catIds) : null;
    const merchants = this.merchantFilter(args.merchants);
    const type = args.direction === 'credit' ? 'income' : args.direction === 'debit' ? 'expense' : null;
    const rows = this.db.prepare(`
      SELECT t.date, t.merchant_name as merchant, t.amount, t.type, c.name as category
      FROM transactions t
      LEFT JOIN categories c ON c.id = t.category_id
      WHERE t.user_id = ? AND t.is_deleted = 0 AND t.type IN ('expense', 'income') AND t.date >= ? AND t.date <= ?
        AND (? IS NULL OR t.type = ?)
        AND (? IS NULL OR t.category_id IN (SELECT value FROM json_each(?)))
        AND (? IS NULL OR EXISTS (SELECT 1 FROM json_each(?) m WHERE LOWER(t.merchant_name) LIKE '%' || LOWER(m.value) || '%'))
      ORDER BY t.date DESC, t.created_at DESC
      LIMIT ?
    `).all(this.userId, p.start, p.end, type, type, catJson, catJson, merchants, merchants, limit) as any[];
    return {
      tool: 'list_transactions',
      args,
      value: rows.length,
      answer: rows.length
        ? `${rows.length} transaction${rows.length === 1 ? '' : 's'} ${p.label}: ${rows
            .map(r => `${r.date} ${r.merchant ?? '—'} ${r.type === 'income' ? '+' : '-'}${this.money(r.amount)}`)
            .join('; ')}.`
        : `No matching transactions ${p.label}.`,
      view: {
        title: type === 'income' ? 'Money you received' : type === 'expense' ? 'Your payments' : 'Your transactions',
        period: periodText({ ...args.period, ...p }),
        note: !rows.length ? 'Nothing found.' : rows.length === limit ? `Showing the latest ${limit}` : plural(rows.length, 'transaction'),
        currency: this.currency,
        sections: rows.length
          ? [{
              rows: rows.map(r => ({
                label: r.merchant ?? r.category ?? 'No name',
                detail: [formatDateWords(r.date), r.category].filter(Boolean).join(' · '),
                amount: r.type === 'income' ? r.amount : -r.amount,
                signed: true,
              })),
            }]
          : [],
      },
      data: rows,
    };
  }

  private compareSpending(args: { period_a: Period; period_b: Period; category: string | null }): QueryResult {
    const a = resolvePeriod(args.period_a, this.today);
    const b = resolvePeriod(args.period_b, this.today);
    const ids = this.categoryIds(args.category);
    const ta = this.sumExpenses(a.start, a.end, ids, null).total;
    const tb = this.sumExpenses(b.start, b.end, ids, null).total;
    const delta = ta - tb;
    const what = args.category ? ` on ${args.category}` : '';
    const name = (period: Period, dates: { start: string; end: string }) => periodName({ ...period, ...dates });
    const row = (period: Period, dates: { start: string; end: string }, amount: number): AnswerRow => {
      const label = name(period, dates);
      const detail = period.preset === 'all_time' ? undefined : formatPeriod(dates.start, dates.end);
      return { label, detail: detail === label ? undefined : detail, amount };
    };
    return {
      tool: 'compare_spending',
      args,
      value: delta,
      answer: `You spent ${this.money(ta)}${what} ${a.label} vs ${this.money(tb)} ${b.label} (${delta >= 0 ? 'up' : 'down'} ${this.money(Math.abs(delta))}).`,
      view: {
        title: `${name(args.period_a, a)} compared with ${lowerFirst(name(args.period_b, b))}`,
        amount: delta === 0 ? undefined : Math.abs(delta),
        note: delta === 0 ? `You spent the same${what}.` : `${delta > 0 ? 'more' : 'less'} spent${what}`,
        currency: this.currency,
        sections: [{ rows: withBars([row(args.period_a, a, ta), row(args.period_b, b, tb)]) }],
      },
      data: { a: { ...a, total: ta }, b: { ...b, total: tb }, delta },
    };
  }

  private averageMonthly(args: { months: number; category: string | null }): QueryResult {
    const months = Math.min(Math.max(args.months, 1), 24);
    const [y, m] = this.today.split('-').map(Number);
    const start = isoOf(new Date(Date.UTC(y, m - 1 - months, 1)));
    const end = isoOf(new Date(Date.UTC(y, m - 1, 0)));
    const { total } = this.sumExpenses(start, end, this.categoryIds(args.category), null);
    const avg = Math.round(total / months);
    const what = args.category ? ` on ${args.category}` : '';
    return {
      tool: 'average_monthly_spending',
      args: { ...args, months },
      value: avg,
      answer: `Over the last ${months} complete month${months === 1 ? '' : 's'} (${formatDateDMY(start)} to ${formatDateDMY(end)}) you averaged ${this.money(avg)} per month${what}.`,
      view: {
        title: `You usually spend${what}`,
        period: `Average of the last ${months === 1 ? 'full month' : `${months} full months`} (${formatPeriod(start, end)})`,
        amount: avg,
        note: 'a month',
        currency: this.currency,
        sections: [],
      },
      data: { start, end, total, months, average: avg },
    };
  }
}
