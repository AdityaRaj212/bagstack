import { parseStatement, parseStatementText, type ParseOptions } from '../statements';
import { PARSER, type DocumentReader, type ImportSource, type ReadDocument, type SourceKind } from './document-reader';

/** Reads bank statements (PDF, CSV or text) with our own parser: no model, and nothing leaves the server. */
export class StatementReader implements DocumentReader {
  constructor(private readonly options: ParseOptions = {}) {}

  async read(kind: SourceKind, source: ImportSource): Promise<ReadDocument> {
    if (kind !== 'statement' || source.format === 'image' || source.format === 'scan') throw new Error('The statement parser only reads statements that contain text');
    const statement =
      source.format === 'pdf' ? await parseStatement(Buffer.from(source.base64, 'base64'), this.options) : parseStatementText(source.text, this.options);
    return {
      provider: PARSER,
      model: statement.readAs,
      narrations: statement.transactions.map(t => t.narration),
      extraction: {
        document_type: 'statement',
        currency: statement.currency ?? '', // blank means the account's own
        period_start: statement.periodStart,
        period_end: statement.periodEnd,
        opening_balance: statement.openingBalance,
        closing_balance: statement.closingBalance,
        stated_total: null,
        rows: statement.transactions.map(t => ({ date: t.date, amount: t.amount, merchant: t.payee, direction: t.direction, balance_after: t.balance })),
      },
    };
  }
}
