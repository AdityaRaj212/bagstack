import { z } from 'zod';
import { StatementError } from '../statements/errors';
import { readDate, toIsoDate } from '../statements/values';
import { toIsoDates } from '../statements/years';
import type { DocumentReader, ImportSource, ReadDocument, SourceKind } from './document-reader';
import { SCAN_PAGE_SYSTEM, scanPageUserText } from './prompts';
import type { ContentPart, LlmProvider } from './provider';
import { ExtractedRowSchema, type Extraction } from './schemas';

/**
 * Scanned statements, read one page at a time. The model only copies what each page prints,
 * dates included; what takes the whole document to know is settled here, by code.
 */

const printedDate = 'exactly as printed, e.g. "03/04/26" or "3 Apr". Do not convert it';

export const ScanPageSchema = z.strictObject({
  columns: z.array(z.string()).describe("The transaction table's column headings from left to right, or empty if this page prints none"),
  currency: z.string().nullable().describe('ISO 4217 code, e.g. INR, or null if this page does not show it'),
  period_start: z.string().nullable().describe(`Statement period start ${printedDate}. Null if not on this page`),
  period_end: z.string().nullable().describe(`Statement period end ${printedDate}. Null if not on this page`),
  opening_balance: z.string().nullable().describe('Opening balance of the whole statement as a decimal string, or null if not on this page'),
  closing_balance: z.string().nullable().describe('Closing balance of the whole statement as a decimal string, or null if not on this page'),
  rows: z.array(ExtractedRowSchema.extend({ date: z.string().describe(`Transaction date ${printedDate}`) })),
});
export type ScanPage = z.infer<typeof ScanPageSchema>;

/** Has a model copy out one page. `columns` are the headings of an earlier page. */
export async function readScanPage(provider: LlmProvider, image: Omit<Extract<ContentPart, { type: 'image' }>, 'type'>, columns: string[]): Promise<ScanPage> {
  if (!provider.supportsBinaryInput) throw new Error('Reading a scan needs a model provider');
  const response = await provider.generateStructured({
    task: 'extract',
    system: SCAN_PAGE_SYSTEM,
    content: [{ type: 'image', ...image }, { type: 'text', text: scanPageUserText(columns) }],
    schema: ScanPageSchema,
  });
  return ScanPageSchema.parse(response.data);
}

/** Puts the pages of one statement together. Throws a StatementError when the year has to come from the user. */
export function joinScanPages(pages: ScanPage[], endYear?: number): Extraction {
  const rows = pages.flatMap(page => page.rows);
  if (!rows.length) throw new StatementError('no_transactions');
  const periods = pages.map(page => [page.period_start, page.period_end]);

  // One page can look either way round (03/04), so all printed dates decide together. Indian statements put the day first
  const printed = [...rows.map(row => row.date), ...periods.flat()].filter(text => text !== null);
  const readable = (monthFirst: boolean) => printed.filter(text => readDate(text, monthFirst)).length;
  const monthFirst = readable(true) > readable(false);

  const period = periods.map(([from, to]) => toPeriod(from, to, monthFirst)).find(found => found !== null) ?? null;
  const dates = toIsoDates(rows.map(row => readDate(row.date, monthFirst)), period, endYear);
  return {
    document_type: 'statement',
    currency: pages.find(page => page.currency)?.currency ?? '', // blank means the account's own
    period_start: period?.[0] ?? null,
    period_end: period?.[1] ?? null,
    opening_balance: pages.find(page => page.opening_balance)?.opening_balance ?? null,
    closing_balance: pages.findLast(page => page.closing_balance)?.closing_balance ?? null,
    stated_total: null,
    rows: rows.map((row, i) => ({ ...row, date: dates[i] })),
  };
}

function toPeriod(from: string | null, to: string | null, monthFirst: boolean): [string, string] | null {
  const [start, end] = [from, to].map(text => (text ? readDate(text, monthFirst) : null));
  if (!start || !end?.year) return null;
  const [first, last] = [toIsoDate(start, start.year ?? end.year), toIsoDate(end, end.year)];
  return first && last && first <= last ? [first, last] : null;
}

/** Offers a scan whose pages have been read as a document like any other, so the same checks and review follow. */
export class ScanReader implements DocumentReader {
  constructor(
    private readonly readBy: Pick<LlmProvider, 'name' | 'model'>,
    private readonly endYear?: number
  ) {}

  async read(kind: SourceKind, source: ImportSource): Promise<ReadDocument> {
    if (kind !== 'statement' || source.format !== 'scan') throw new Error('Only scanned statements are read page by page');
    return { extraction: joinScanPages(source.pages, this.endYear), provider: this.readBy.name, model: this.readBy.model };
  }
}
