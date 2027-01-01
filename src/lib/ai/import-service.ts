import type { DatabaseSync } from 'node:sqlite';
import { inTransaction } from '../db';
import { FinanceService } from '../finance-service';
import { InsufficientFundsError } from '../ledger-input';
import type { LlmProvider } from './provider';
import type { Extraction, ExtractedRow } from './schemas';
import { ModelReader, PARSER, type DocumentReader, type ImportSource, type SourceKind } from './document-reader';
import { categorizeWithLlm } from './categorizer';
import {
  validateExtraction,
  fitsOtherAccountType,
  isApprovable,
  minorToDecimalString,
  REASON_LABELS,
  SOFT_REASONS,
  type ReasonCode,
  type ReconciliationStatus,
  type ValidationResult,
} from './validation';

export interface ImportRowView {
  id: string;
  index: number;
  date: string | null;
  amount: number | null;
  direction: 'debit' | 'credit';
  merchant: string;
  /** The bank's own text for this row, when it was kept. */
  narration: string | null;
  balanceAfter: number | null;
  categoryId: string | null;
  categorySource: string | null;
  status: 'validated' | 'review' | 'posted' | 'skipped' | 'removed';
  reasons: Array<{ code: ReasonCode; label: string; soft: boolean }>;
  approvable: boolean;
  transactionId: string | null;
}

export interface ImportBatchView {
  id: string;
  accountId: string;
  sourceKind: SourceKind;
  sourceFormat: string;
  fileName: string | null;
  provider: string;
  model: string;
  currency: string;
  openingBalance: number | null;
  closingBalance: number | null;
  statedTotal: number | null;
  reconciliation: { status: ReconciliationStatus; diff: number | null };
  /** Set when the figures don't add up for this account, but would for the other kind: a card, or a bank account. */
  wrongAccountType: 'needs_card' | 'needs_bank' | null;
  status: string;
  createdAt: string;
  rows: ImportRowView[];
}

/** Every write is a round trip to the cloud database, so rows are saved many at a time, as one JSON value. */
const ROWS_PER_INSERT = 500;

/** What the balances of a statement mean depends on the account it belongs to. */
const conventionOf = (account: { type: string }) => (account.type === 'credit_card' ? 'owed' : 'asset');

function newId(prefix: string) {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
}

function todayIso(now: Date) {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

/**
 * Orchestrates: reading -> deterministic validation -> review queue -> user
 * confirmation -> ledger posting. Whoever read the document never touches the
 * ledger; the only write path into `transactions` is confirm(), which re-validates first.
 */
export class AiImportService {
  private readonly finance: FinanceService;

  constructor(
    private readonly provider: LlmProvider,
    private readonly db: DatabaseSync,
    private readonly now: () => Date = () => new Date(),
    private readonly reader: DocumentReader = new ModelReader(provider)
  ) {
    this.finance = new FinanceService(db);
  }

  async extract(
    userId: string,
    params: { accountId: string; kind: SourceKind; source: ImportSource; fileName?: string }
  ): Promise<ImportBatchView> {
    const account = this.finance.getAccountById(params.accountId, userId);
    if (!account) throw new Error('Forbidden: target account not found');

    const { source, kind } = params;
    const { extraction, provider, model, narrations } = await this.reader.read(kind, source);

    // Kept to check that a model made nothing up. Our parser only copies what is there
    const sourceText = source.format === 'text' && provider !== PARSER ? source.text : null;
    const batchId = newId('aib');
    const validation = this.runValidation(userId, params.accountId, account, extraction, sourceText, new Set(), batchId, provider !== PARSER);
    const rows = validation.rows.map(row => ({ ...row, narration: narrations?.[row.index] ?? null }));
    const categories = await this.suggestCategories(userId, rows);

    this.db.prepare(`
      INSERT INTO ai_import_batches (
        id, user_id, account_id, source_kind, source_format, file_name, provider, model, currency,
        opening_balance, closing_balance, stated_total, reconciliation_status, reconciliation_diff,
        period_start, period_end, source_text
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      batchId, userId, params.accountId, kind, source.format, params.fileName ?? null,
      provider, model, validation.currency,
      validation.openingBalance, validation.closingBalance, validation.statedTotal,
      validation.reconciliation.status, validation.reconciliation.diff,
      extraction.period_start, extraction.period_end, sourceText
    );

    const insertRows = this.db.prepare(`
      INSERT INTO ai_import_rows (
        id, batch_id, user_id, row_index, raw_json, date, amount, direction, merchant, narration,
        balance_after, category_id, category_source, status, reasons
      )
      SELECT value ->> 'id', ?, ?, value ->> 'index', value ->> 'raw', value ->> 'date', value ->> 'amount',
             value ->> 'direction', value ->> 'merchant', value ->> 'narration', value ->> 'balanceAfter',
             value ->> 'categoryId', value ->> 'categorySource', value ->> 'status', value ->> 'reasons'
      FROM json_each(?)
    `);
    const stored = rows.map(row => ({
      ...row,
      id: newId('air'),
      raw: JSON.stringify(row.raw),
      reasons: JSON.stringify(row.reasons),
      categoryId: categories.get(row.index)?.id ?? null,
      categorySource: categories.get(row.index)?.source ?? null,
    }));
    for (let from = 0; from < stored.length; from += ROWS_PER_INSERT) {
      insertRows.run(batchId, userId, JSON.stringify(stored.slice(from, from + ROWS_PER_INSERT)));
    }
    return this.getBatch(userId, batchId);
  }

  /** Rules and merchant history first; the model only fills the gaps, constrained to the user's categories. */
  private async suggestCategories(
    userId: string,
    rows: Array<{ index: number; merchant: string; narration: string | null; direction: 'debit' | 'credit' }>
  ): Promise<Map<number, { id: string; source: 'rule' | 'llm' }>> {
    const suggested = new Map<number, { id: string; source: 'rule' | 'llm' }>();
    const pending: typeof rows = [];
    for (const row of rows) {
      const id = this.finance.suggestCategory(userId, row.merchant, row.narration ?? undefined);
      if (id) suggested.set(row.index, { id, source: 'rule' });
      else pending.push(row);
    }
    if (pending.length === 0) return suggested;

    try {
      const { categories } = this.finance.getCategories(userId);
      const assigned = await categorizeWithLlm(
        this.provider,
        categories,
        pending.map(({ index, merchant, direction }) => ({ index, merchant, direction }))
      );
      const source = this.provider.name === 'offline' ? 'rule' : 'llm';
      for (const [index, id] of assigned) suggested.set(index, { id, source });
    } catch (err) {
      // Categorisation is a convenience; a failure leaves rows uncategorised.
      console.warn('[AI] Categorisation failed:', err instanceof Error ? err.message : err);
    }
    return suggested;
  }

  private runValidation(
    userId: string,
    accountId: string,
    account: { currency?: string | null; type: string },
    extraction: Extraction,
    sourceText: string | null,
    userEdited: Set<number>,
    batchId: string,
    readByModel: boolean
  ): ValidationResult {
    const ownPostings = new Set(
      (this.db.prepare(`SELECT transaction_id FROM ai_import_rows WHERE batch_id = ? AND transaction_id IS NOT NULL`).all(batchId) as any[]).map(r => r.transaction_id)
    );
    return validateExtraction(extraction, {
      today: todayIso(this.now()),
      accountCurrency: account.currency || 'INR',
      balanceConvention: conventionOf(account),
      readByModel,
      sourceText,
      userEditedIndices: userEdited,
      isLedgerDuplicate: row => {
        const dup = this.finance.checkDuplicate(userId, accountId, row.date, row.amount, row.merchant);
        if (!dup) return false;
        const type = row.direction === 'credit' ? 'income' : 'expense';
        return dup.existingTransactions.some((t: any) => t.type === type && !ownPostings.has(t.id));
      },
    });
  }

  /**
   * Re-runs validation for a batch from stored proposals plus user edits.
   * Posted and skipped rows still count towards reconciliation; removed rows do not.
   */
  private revalidate(userId: string, batchId: string): ValidationResult {
    const batch = this.db.prepare(`SELECT * FROM ai_import_batches WHERE id = ? AND user_id = ?`).get(batchId, userId) as any;
    if (!batch) throw new Error('Forbidden: import batch not found');
    const account = this.finance.getAccountById(batch.account_id, userId);
    if (!account) throw new Error('Forbidden: target account not found');

    const rows = this.db.prepare(
      `SELECT * FROM ai_import_rows WHERE batch_id = ? AND user_id = ? AND status != 'removed' ORDER BY row_index`
    ).all(batchId, userId) as any[];

    const fmt = (v: number | null) => (v === null ? null : minorToDecimalString(v, batch.currency));
    const extraction: Extraction = {
      document_type: batch.source_kind,
      currency: batch.currency,
      period_start: batch.period_start,
      period_end: batch.period_end,
      opening_balance: fmt(batch.opening_balance),
      closing_balance: fmt(batch.closing_balance),
      stated_total: fmt(batch.stated_total),
      rows: rows.map(r => JSON.parse(r.raw_json) as ExtractedRow),
    };
    const edited = new Set<number>(rows.flatMap((r, i) => (r.user_edited ? [i] : [])));
    const result = this.runValidation(userId, batch.account_id, account, extraction, batch.source_text, edited, batchId, batch.provider !== PARSER);

    const changed = result.rows.flatMap((v, i) => {
      const stored = rows[i];
      if (stored.status === 'posted' || stored.status === 'skipped') return [];
      const status = v.status === 'review' && stored.approved && isApprovable(v.reasons) ? 'validated' : v.status;
      const next = { date: v.date, amount: v.amount, direction: v.direction, merchant: v.merchant, balance_after: v.balanceAfter, status, reasons: JSON.stringify(v.reasons) };
      return Object.entries(next).every(([column, value]) => stored[column] === value) ? [] : [{ id: stored.id, ...next }];
    });
    if (changed.length) {
      this.db.prepare(`
        UPDATE ai_import_rows
        SET date = j.value ->> 'date', amount = j.value ->> 'amount', direction = j.value ->> 'direction', merchant = j.value ->> 'merchant',
            balance_after = j.value ->> 'balance_after', status = j.value ->> 'status', reasons = j.value ->> 'reasons'
        FROM json_each(?) AS j
        WHERE ai_import_rows.id = j.value ->> 'id' AND ai_import_rows.user_id = ?
      `).run(JSON.stringify(changed), userId);
    }
    if (batch.reconciliation_status !== result.reconciliation.status || batch.reconciliation_diff !== result.reconciliation.diff) {
      this.db.prepare(`UPDATE ai_import_batches SET reconciliation_status = ?, reconciliation_diff = ? WHERE id = ? AND user_id = ?`)
        .run(result.reconciliation.status, result.reconciliation.diff, batchId, userId);
    }
    return result;
  }

  private getOwnedRow(userId: string, rowId: string) {
    const row = this.db.prepare(`SELECT * FROM ai_import_rows WHERE id = ? AND user_id = ?`).get(rowId, userId) as any;
    if (!row) throw new Error('Forbidden: import row not found');
    if (row.status === 'posted') throw new Error('Row has already been posted to the ledger');
    return row;
  }

  editRow(
    userId: string,
    rowId: string,
    patch: { date?: string; amount?: string; merchant?: string; direction?: 'debit' | 'credit'; categoryId?: string | null }
  ): ImportBatchView {
    const row = this.getOwnedRow(userId, rowId);
    const raw = JSON.parse(row.raw_json) as ExtractedRow;
    const next: ExtractedRow = {
      ...raw,
      date: patch.date ?? raw.date,
      amount: patch.amount ?? raw.amount,
      merchant: patch.merchant ?? raw.merchant,
      direction: patch.direction ?? raw.direction,
    };
    const fieldsChanged = JSON.stringify(next) !== JSON.stringify(raw);

    if (patch.categoryId !== undefined) {
      if (patch.categoryId !== null) {
        const { categories } = this.finance.getCategories(userId);
        if (!categories.some((c: any) => c.id === patch.categoryId)) throw new Error('Forbidden: category not found');
      }
      this.db.prepare(`UPDATE ai_import_rows SET category_id = ?, category_source = 'user' WHERE id = ? AND user_id = ?`)
        .run(patch.categoryId, rowId, userId);
    }
    if (fieldsChanged) {
      this.db.prepare(`UPDATE ai_import_rows SET raw_json = ?, user_edited = 1, approved = 0, status = 'review' WHERE id = ? AND user_id = ?`)
        .run(JSON.stringify(next), rowId, userId);
    }
    this.revalidate(userId, row.batch_id);
    return this.getBatch(userId, row.batch_id);
  }

  /** Acknowledge soft reasons (possible duplicate, no balance evidence). Hard reasons need an edit. */
  approveRow(userId: string, rowId: string): ImportBatchView {
    const row = this.getOwnedRow(userId, rowId);
    const reasons = JSON.parse(row.reasons) as ReasonCode[];
    if (!isApprovable(reasons)) {
      throw new Error('This row has blocking problems. Edit it so it matches the document before approving.');
    }
    this.db.prepare(`UPDATE ai_import_rows SET approved = 1 WHERE id = ? AND user_id = ?`).run(rowId, userId);
    this.revalidate(userId, row.batch_id);
    return this.getBatch(userId, row.batch_id);
  }

  /** Approves the rows whose only open point is that the document prints no balance to check them against. */
  approveUnverified(userId: string, batchId: string): ImportBatchView {
    this.revalidate(userId, batchId); // ownership check, and so that the reasons are current
    const only: ReasonCode[] = ['no_balance_evidence'];
    this.db.prepare(`UPDATE ai_import_rows SET approved = 1 WHERE batch_id = ? AND user_id = ? AND status = 'review' AND reasons = ?`)
      .run(batchId, userId, JSON.stringify(only));
    this.revalidate(userId, batchId);
    return this.getBatch(userId, batchId);
  }

  /** skip: real row, but don't post it (e.g. already in ledger). remove: not in the document at all. */
  setRowExcluded(userId: string, rowId: string, mode: 'skip' | 'remove' | 'restore'): ImportBatchView {
    const row = this.getOwnedRow(userId, rowId);
    const status = mode === 'skip' ? 'skipped' : mode === 'remove' ? 'removed' : 'review';
    this.db.prepare(`UPDATE ai_import_rows SET status = ? WHERE id = ? AND user_id = ?`).run(status, rowId, userId);
    this.revalidate(userId, row.batch_id);
    return this.getBatch(userId, row.batch_id);
  }

  /** User adds a row the model missed. It is user-entered, so grounding is skipped, but reconciliation still applies. */
  addRow(userId: string, batchId: string, row: { date: string; amount: string; merchant: string; direction: 'debit' | 'credit' }): ImportBatchView {
    this.revalidate(userId, batchId); // ownership check
    const max = this.db.prepare(`SELECT COALESCE(MAX(row_index), -1) as m FROM ai_import_rows WHERE batch_id = ?`).get(batchId) as any;
    const raw: ExtractedRow = { ...row, balance_after: null };
    this.db.prepare(`
      INSERT INTO ai_import_rows (id, batch_id, user_id, row_index, raw_json, direction, merchant, status, reasons, user_edited)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'review', '[]', 1)
    `).run(newId('air'), batchId, userId, max.m + 1, JSON.stringify(raw), row.direction, row.merchant);
    this.revalidate(userId, batchId);
    return this.getBatch(userId, batchId);
  }

  /**
   * The only path from a proposal into the ledger. Re-validates the whole batch
   * immediately before posting so stale client state cannot post a row that no
   * longer passes.
   */
  confirm(userId: string, batchId: string, rowIds: string[]): { posted: number; refused: Array<{ rowId: string; reason: string }>; batch: ImportBatchView } {
    const validation = this.revalidate(userId, batchId);
    const batch = this.db.prepare(`SELECT * FROM ai_import_batches WHERE id = ? AND user_id = ?`).get(batchId, userId) as any;
    const { categories } = this.finance.getCategories(userId);
    const categoryIds = new Set(categories.map((c: any) => c.id));
    const refused: Array<{ rowId: string; reason: string }> = [];
    let posted = 0;

    for (const rowId of rowIds) {
      const row = this.db.prepare(`SELECT * FROM ai_import_rows WHERE id = ? AND batch_id = ? AND user_id = ?`).get(rowId, batchId, userId) as any;
      if (!row) {
        refused.push({ rowId, reason: 'Row not found in this import' });
        continue;
      }
      if (row.status !== 'validated' || row.amount === null || row.date === null) {
        refused.push({ rowId, reason: `Row is ${row.status}, not validated` });
        continue;
      }
      if (validation.reconciliation.status === 'mismatch' || validation.reconciliation.status === 'unverifiable') {
        refused.push({ rowId, reason: 'Statement does not reconcile' });
        continue;
      }

      try {
        const save = this.finance.prepareTransaction({
          userId,
          accountId: batch.account_id,
          type: row.direction === 'credit' ? 'income' : 'expense',
          amount: row.amount,
          date: row.date,
          merchantName: row.merchant,
          categoryId: row.category_id && categoryIds.has(row.category_id) ? row.category_id : undefined,
          notes: row.narration ?? (batch.provider === PARSER ? 'Imported from a bank statement' : `Imported via AI (${batch.source_kind})`),
          // A statement lists what already happened; a receipt is a purchase like one typed in by hand
          skipBalanceCheck: batch.source_kind === 'statement',
        });
        // Together, so that a row can't be in the ledger and still be open to post again
        inTransaction(this.db, () => {
          this.db.prepare(`UPDATE ai_import_rows SET status = 'posted', transaction_id = ? WHERE id = ? AND user_id = ?`)
            .run(save().id, rowId, userId);
        });
      } catch (err) {
        if (!(err instanceof InsufficientFundsError)) throw err;
        refused.push({ rowId, reason: err.message });
        continue;
      }
      posted++;
    }

    const open = this.db.prepare(`SELECT COUNT(*) as c FROM ai_import_rows WHERE batch_id = ? AND status IN ('validated', 'review')`).get(batchId) as any;
    if (open.c === 0) this.db.prepare(`UPDATE ai_import_batches SET status = 'completed' WHERE id = ? AND user_id = ?`).run(batchId, userId);
    return { posted, refused, batch: this.getBatch(userId, batchId) };
  }

  /** For when the wrong account was picked. The rows are checked again for the new one, and approvals start over. */
  changeAccount(userId: string, batchId: string, accountId: string): ImportBatchView {
    if (!this.finance.getAccountById(accountId, userId)) throw new Error('Forbidden: target account not found');
    const { rows } = this.getBatch(userId, batchId); // ownership check
    if (rows.some(row => row.status === 'posted')) throw new Error('Some rows are in the ledger already, so the account can no longer be changed');
    this.db.prepare(`UPDATE ai_import_batches SET account_id = ? WHERE id = ? AND user_id = ?`).run(accountId, batchId, userId);
    this.db.prepare(`UPDATE ai_import_rows SET approved = 0 WHERE batch_id = ? AND user_id = ?`).run(batchId, userId);
    this.revalidate(userId, batchId);
    return this.getBatch(userId, batchId);
  }

  discardBatch(userId: string, batchId: string) {
    const res = this.db.prepare(`UPDATE ai_import_batches SET status = 'discarded' WHERE id = ? AND user_id = ?`).run(batchId, userId);
    if (!res.changes) throw new Error('Forbidden: import batch not found');
    this.db.prepare(`UPDATE ai_import_rows SET status = 'skipped' WHERE batch_id = ? AND user_id = ? AND status IN ('validated', 'review')`).run(batchId, userId);
  }

  listBatches(userId: string) {
    return this.db.prepare(`
      SELECT b.id, b.source_kind, b.file_name, b.status, b.reconciliation_status, b.created_at,
             SUM(CASE WHEN r.status = 'review' THEN 1 ELSE 0 END) as review_count,
             SUM(CASE WHEN r.status = 'validated' THEN 1 ELSE 0 END) as validated_count,
             SUM(CASE WHEN r.status = 'posted' THEN 1 ELSE 0 END) as posted_count
      FROM ai_import_batches b
      LEFT JOIN ai_import_rows r ON r.batch_id = b.id
      WHERE b.user_id = ? AND b.status != 'discarded'
      GROUP BY b.id
      ORDER BY b.created_at DESC
      LIMIT 20
    `).all(userId);
  }

  getBatch(userId: string, batchId: string): ImportBatchView {
    const b = this.db.prepare(`SELECT * FROM ai_import_batches WHERE id = ? AND user_id = ?`).get(batchId, userId) as any;
    if (!b) throw new Error('Forbidden: import batch not found');
    const rows = this.db.prepare(`SELECT * FROM ai_import_rows WHERE batch_id = ? AND user_id = ? ORDER BY row_index`).all(batchId, userId) as any[];
    const convention = conventionOf(this.finance.getAccountById(b.account_id, userId) ?? { type: '' });
    const fitsOther = b.reconciliation_status === 'mismatch'
      && fitsOtherAccountType({ opening: b.opening_balance, closing: b.closing_balance, diff: b.reconciliation_diff, currency: b.currency });
    return {
      id: b.id,
      accountId: b.account_id,
      sourceKind: b.source_kind,
      sourceFormat: b.source_format,
      fileName: b.file_name,
      provider: b.provider,
      model: b.model,
      currency: b.currency,
      openingBalance: b.opening_balance,
      closingBalance: b.closing_balance,
      statedTotal: b.stated_total,
      reconciliation: { status: b.reconciliation_status, diff: b.reconciliation_diff },
      wrongAccountType: fitsOther ? (convention === 'asset' ? 'needs_card' : 'needs_bank') : null,
      status: b.status,
      createdAt: b.created_at,
      rows: rows.map(r => {
        const reasons = JSON.parse(r.reasons) as ReasonCode[];
        return {
          id: r.id,
          index: r.row_index,
          date: r.date,
          amount: r.amount,
          direction: r.direction,
          merchant: r.merchant,
          narration: r.narration,
          balanceAfter: r.balance_after,
          categoryId: r.category_id,
          categorySource: r.category_source,
          status: r.status,
          reasons: reasons.map(code => ({ code, label: REASON_LABELS[code], soft: SOFT_REASONS.has(code) })),
          approvable: r.status === 'review' && !r.approved && isApprovable(reasons),
          transactionId: r.transaction_id,
        };
      }),
    };
  }
}
