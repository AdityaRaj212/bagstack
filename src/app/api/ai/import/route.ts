import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getCurrentUser, handleApiError } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { rateLimiter } from '@/lib/rate-limiter';
import { AiImportService, checkDailyBudget, createProvider, isDemoProfile } from '@/lib/ai';
import type { ImportSource } from '@/lib/ai/document-reader';
import { OfflineProvider } from '@/lib/ai/offline-provider';
import { explainFailure, ProviderError } from '@/lib/ai/provider';
import { isSampleDocument } from '@/lib/ai/samples';
import { readScanPage, ScanPageSchema, ScanReader } from '@/lib/ai/scan-reader';
import { StatementReader } from '@/lib/ai/statement-reader';
import { MAX_SCAN_PAGES } from '@/lib/scan-pages';
import { readPdfText, StatementError, type ParseOptions } from '@/lib/statements';

export const runtime = 'nodejs';
export const maxDuration = 120;

const MAX_BASE64_CHARS = 11_000_000; // ~8 MB file
const DEMO_ONLY = 'The demo can only import the sample documents. Sign in to import your own.';
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const;

/** What the parser may have asked the user for. Used for this request only: never stored or logged. */
const StatementAnswers = z.object({
  password: z.string().min(1).max(128).optional(),
  year: z.number().int().min(2000).max(2100).optional(),
  account: z.number().int().min(0).max(100).optional(),
});

/** One page of a scanned statement. A page image is well under this; hosts refuse bodies over about 4.5 MB. */
const PageRequest = z.object({
  base64: z.string().min(1).max(4_000_000),
  mediaType: z.enum(IMAGE_TYPES),
  columns: z.array(z.string()).default([]).transform(columns => columns.slice(0, 20).map(heading => heading.slice(0, 80))),
});
/** Every page of the scan, in order. One that could not be read is null in the browser, and refused here. */
const ScanRequest = z.object({
  pages: z.array(ScanPageSchema).min(1).max(MAX_SCAN_PAGES),
  year: StatementAnswers.shape.year,
});
const MAX_SCAN_CHARS = 1_000_000;

function service(userId: string) {
  const db = getDb();
  return new AiImportService(createProvider(db, userId, 'imports'), db);
}

/** Our own parser reads the statement. Nothing leaves the server, so categories come from rules and history only. */
function statementService(options: ParseOptions) {
  return new AiImportService(new OfflineProvider(), getDb(), undefined, new StatementReader(options));
}

export async function GET(req: Request) {
  try {
    const user = getCurrentUser(req);
    const batchId = new URL(req.url).searchParams.get('batchId');
    const svc = service(user.id);
    if (batchId) return NextResponse.json({ batch: svc.getBatch(user.id, batchId) });
    return NextResponse.json({ batches: svc.listBatches(user.id) });
  } catch (error: any) {
    return handleApiError(error, 'Failed to load imports');
  }
}

export async function POST(req: Request) {
  try {
    const user = getCurrentUser(req);
    const body = await req.json();
    const svc = service(user.id);

    switch (body.action) {
      case 'read_page': {
        if (isDemoProfile(user.id)) return NextResponse.json({ error: DEMO_ONLY }, { status: 403 });
        const page = PageRequest.safeParse(body);
        if (!page.success) return NextResponse.json({ error: 'This page image is missing, too large or not supported' }, { status: 400 });
        if (!rateLimiter.check(`ai:page:${user.id}`, 3 * MAX_SCAN_PAGES, 10 * 60_000).allowed) {
          return NextResponse.json({ error: 'Too many pages. Please wait a few minutes.' }, { status: 429 });
        }
        const budget = checkDailyBudget(getDb(), user.id, 'imports');
        if (budget) return NextResponse.json({ error: budget }, { status: 429 });
        const { columns, ...image } = page.data;
        return NextResponse.json({ page: await readScanPage(createProvider(getDb(), user.id, 'imports'), image, columns) });
      }
      case 'join_pages': {
        if (isDemoProfile(user.id)) return NextResponse.json({ error: DEMO_ONLY }, { status: 403 });
        const scan = ScanRequest.safeParse(body);
        if (!scan.success || JSON.stringify(scan.data.pages).length > MAX_SCAN_CHARS) {
          return NextResponse.json({ error: 'Some pages of this scan are missing or not valid' }, { status: 400 });
        }
        if (!rateLimiter.check(`ai:extract:${user.id}`, 10, 10 * 60_000).allowed) {
          return NextResponse.json({ error: 'Too many imports. Please wait a few minutes.' }, { status: 429 });
        }
        const readBy = createProvider(getDb(), user.id, 'imports');
        // The pages are paid for by now, so a used-up budget only means that categories come from rules
        const categorizer = checkDailyBudget(getDb(), user.id, 'imports') ? new OfflineProvider() : readBy;
        const batch = await new AiImportService(categorizer, getDb(), undefined, new ScanReader(readBy, scan.data.year)).extract(user.id, {
          accountId: String(body.accountId || ''),
          kind: 'statement',
          source: { format: 'scan', pages: scan.data.pages },
          fileName: typeof body.fileName === 'string' ? body.fileName.slice(0, 200) : undefined,
        });
        return NextResponse.json({ batch });
      }
      case 'extract': {
        // Demo visitors share one profile, so an uploaded document would be visible to all of them
        if (isDemoProfile(user.id) && !(body.format === 'text' && isSampleDocument(body.text))) {
          return NextResponse.json({ error: DEMO_ONLY }, { status: 403 });
        }
        const kind = body.kind === 'receipt' ? 'receipt' : 'statement';
        // A statement only goes to a model when the user asks for that, or when it is a photo. The demo's samples are read by the offline rules
        const parsed = kind === 'statement' && (body.format === 'pdf' || body.format === 'text') && body.reader !== 'ai' && !isDemoProfile(user.id);
        const limit = parsed
          ? rateLimiter.check(`statement:parse:${user.id}`, 30, 10 * 60_000)
          : rateLimiter.check(`ai:extract:${user.id}`, 10, 10 * 60_000);
        if (!limit.allowed) return NextResponse.json({ error: 'Too many imports. Please wait a few minutes.' }, { status: 429 });
        const budget = parsed ? null : checkDailyBudget(getDb(), user.id, 'imports');
        if (budget) return NextResponse.json({ error: budget }, { status: 429 });
        const answers = StatementAnswers.safeParse(body);
        if (!answers.success) return NextResponse.json({ error: 'That password, year or account is not valid' }, { status: 400 });

        let source: ImportSource;
        if (body.format === 'text') {
          if (typeof body.text !== 'string' || !body.text.trim()) return NextResponse.json({ error: 'text is required' }, { status: 400 });
          source = { format: 'text', text: body.text };
        } else if (body.format === 'pdf' || body.format === 'image') {
          if (typeof body.base64 !== 'string' || body.base64.length > MAX_BASE64_CHARS) {
            return NextResponse.json({ error: 'File missing or larger than 8 MB' }, { status: 400 });
          }
          if (body.format === 'pdf') {
            // A model only needs the text of a receipt. With the text at hand, its answer can also be checked against it
            const text = kind === 'receipt' ? await readPdfText(Buffer.from(body.base64, 'base64'), answers.data.password) : null;
            if (kind === 'receipt' && !text) throw new StatementError('no_text'); // the page then sends a picture of it
            source = text ? { format: 'text', text } : { format: 'pdf', base64: body.base64 };
          } else {
            if (!IMAGE_TYPES.includes(body.mediaType)) return NextResponse.json({ error: 'Unsupported image type' }, { status: 400 });
            source = { format: 'image', base64: body.base64, mediaType: body.mediaType };
          }
        } else {
          return NextResponse.json({ error: 'format must be text, pdf or image' }, { status: 400 });
        }
        const batch = await (parsed ? statementService(answers.data) : svc).extract(user.id, {
          accountId: String(body.accountId || ''),
          kind,
          source,
          fileName: !isDemoProfile(user.id) && typeof body.fileName === 'string' ? body.fileName.slice(0, 200) : undefined,
        });
        return NextResponse.json({ batch });
      }
      case 'edit':
        return NextResponse.json({
          batch: svc.editRow(user.id, String(body.rowId), {
            date: typeof body.date === 'string' ? body.date : undefined,
            amount: typeof body.amount === 'string' ? body.amount : undefined,
            merchant: typeof body.merchant === 'string' ? body.merchant : undefined,
            direction: body.direction === 'debit' || body.direction === 'credit' ? body.direction : undefined,
            categoryId: body.categoryId === null || typeof body.categoryId === 'string' ? body.categoryId : undefined,
          }),
        });
      case 'approve':
        return NextResponse.json({ batch: svc.approveRow(user.id, String(body.rowId)) });
      case 'change_account':
        return NextResponse.json({ batch: svc.changeAccount(user.id, String(body.batchId), String(body.accountId || '')) });
      case 'approve_unverified':
        return NextResponse.json({ batch: svc.approveUnverified(user.id, String(body.batchId)) });
      case 'skip':
      case 'remove':
      case 'restore':
        return NextResponse.json({ batch: svc.setRowExcluded(user.id, String(body.rowId), body.action) });
      case 'add_row': {
        const direction = body.direction === 'credit' ? 'credit' : 'debit';
        return NextResponse.json({
          batch: svc.addRow(user.id, String(body.batchId), {
            date: String(body.date || ''),
            amount: String(body.amount || ''),
            merchant: String(body.merchant || ''),
            direction,
          }),
        });
      }
      case 'confirm': {
        const rowIds = Array.isArray(body.rowIds) ? body.rowIds.map(String).slice(0, 500) : [];
        return NextResponse.json(svc.confirm(user.id, String(body.batchId), rowIds));
      }
      case 'discard':
        svc.discardBatch(user.id, String(body.batchId));
        return NextResponse.json({ success: true });
      default:
        return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
    }
  } catch (error: any) {
    if (error instanceof StatementError) {
      return NextResponse.json({ error: error.message, code: error.code, accounts: error.accounts }, { status: 422 });
    }
    if (error instanceof ProviderError) return NextResponse.json({ error: explainFailure(error) }, { status: 503 });
    return handleApiError(error, 'AI import failed');
  }
}
