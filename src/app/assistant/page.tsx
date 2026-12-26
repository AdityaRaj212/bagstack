'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '@/context/AppContext';
import { AnswerCard } from '@/components/AnswerCard';
import { MoneyDisplay } from '@/components/MoneyDisplay';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { ReadingProgress, type Progress } from '@/components/ReadingProgress';
import { StatementPrompt, type StatementIssue } from '@/components/StatementPrompt';
import { formatDateDMY } from '@/lib/date';
import type { AnswerView } from '@/lib/ai/answer-view';
import { minorToDecimalString } from '@/lib/ai/validation';
import { SAMPLE_RECEIPT, SAMPLE_STATEMENT, SAMPLE_TAMPERED } from '@/lib/ai/samples';
import { MAX_SCAN_PAGES, openScan, readPages } from '@/lib/scan-pages';
import type { ScanPage } from '@/lib/ai/scan-reader';
import { BANKS } from '@/lib/statements/banks'; // plain data; '@/lib/statements' would bring the PDF library into the page
import type { ParseOptions } from '@/lib/statements/types';
import {
  Sparkles,
  Send,
  Upload,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Check,
  Pencil,
  SkipForward,
  Trash2,
  Undo2,
  ShieldCheck,
  FileText,
} from 'lucide-react';

type Status = 'validated' | 'review' | 'posted' | 'skipped' | 'removed';
interface Row {
  id: string;
  date: string | null;
  amount: number | null;
  direction: 'debit' | 'credit';
  merchant: string;
  narration: string | null;
  balanceAfter: number | null;
  categoryId: string | null;
  categorySource: string | null;
  status: Status;
  reasons: Array<{ code: string; label: string; soft: boolean }>;
  approvable: boolean;
}
interface Batch {
  id: string;
  accountId: string;
  sourceKind: 'statement' | 'receipt';
  provider: string;
  model: string;
  currency: string;
  openingBalance: number | null;
  closingBalance: number | null;
  reconciliation: { status: 'balanced' | 'rounded' | 'mismatch' | 'unverifiable' | 'not_provided'; diff: number | null };
  wrongAccountType: 'needs_card' | 'needs_bank' | null;
  status: string;
  rows: Row[];
}

interface ModelInfo {
  provider: string;
  model: string;
  supportsBinaryInput: boolean;
  freeTier: boolean;
}

const PROVIDER_LABELS: Record<string, string> = { gemini: 'Gemini', anthropic: 'Claude', openrouter: 'OpenRouter' };
const nameOf = ({ provider, model }: ModelInfo) => (provider === 'offline' ? 'offline rules' : `${PROVIDER_LABELS[provider] ?? provider} (${model})`);

const FREE_TIER_WARNING = "This app uses Google's free AI tier, where Google may use what is sent to improve its products. Don't send it anything private.";
const isCard = (account: { type: string }) => account.type === 'credit_card';
const isCsv = (file: File) => file.name.toLowerCase().endsWith('.csv');
const isPdfFile = (file: File) => file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');

/** Rows drawn at a time, so that a year of transactions doesn't freeze the page. */
const ROWS_SHOWN = 100;
/** Each posted row takes several writes to the database, so a long statement goes in several requests. */
const ROWS_PER_POST = 25;

const EXAMPLE_QUESTIONS = [
  'How much did I spend on food last month?',
  'Who were my top 5 merchants this month?',
  'Compare my spending this month vs last month',
  "What's my total balance right now?",
];

const RECON_COPY: Record<Batch['reconciliation']['status'], { icon: React.ElementType; color: string; bg: string; text: string }> = {
  balanced: { icon: CheckCircle2, color: 'var(--color-income)', bg: 'var(--color-income-subtle)', text: 'Reconciled: opening balance + transactions = closing balance.' },
  rounded: { icon: CheckCircle2, color: 'var(--color-income)', bg: 'var(--color-income-subtle)', text: 'The transactions add up to the printed total, which is rounded to a whole amount.' },
  mismatch: { icon: XCircle, color: 'var(--color-expense)', bg: 'var(--color-expense-subtle)', text: 'Does not reconcile. Nothing can be posted until the rows match the document. Also check that you picked the right account: card and bank statements add up differently.' },
  unverifiable: { icon: XCircle, color: 'var(--color-expense)', bg: 'var(--color-expense-subtle)', text: 'Could not verify: some amounts or balances failed to parse. Fix them to continue.' },
  not_provided: { icon: AlertTriangle, color: 'var(--color-warning)', bg: 'var(--color-warning-subtle)', text: 'The opening or closing balance is not printed, so rows are checked against the running balance where there is one. Check that the last row here is also the last one in the document.' },
};

/** A receipt has a total rather than balances. */
const RECEIPT_COPY: Partial<Record<Batch['reconciliation']['status'], string>> = {
  balanced: 'The amount matches the total printed on the receipt.',
  mismatch: 'The amount does not match the total printed on the receipt. Nothing can be posted until it does.',
  not_provided: 'There is no single total to check against. Compare each row with your file, then approve it.',
};

const STATUS_STYLE: Record<Status, { label: string; color: string; bg: string }> = {
  validated: { label: 'Validated', color: 'var(--color-income)', bg: 'var(--color-income-subtle)' },
  review: { label: 'Review', color: 'var(--color-warning)', bg: 'var(--color-warning-subtle)' },
  posted: { label: 'Posted', color: 'var(--brand-primary)', bg: 'var(--brand-light)' },
  skipped: { label: 'Skipped', color: 'var(--text-muted)', bg: 'var(--bg-subtle)' },
  removed: { label: 'Removed', color: 'var(--text-muted)', bg: 'var(--bg-subtle)' },
};

async function postJson(url: string, body: unknown) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  // A platform error, such as a file over the upload limit, is not JSON
  const data = await res.json().catch(() => ({ error: res.status === 413 ? 'This file is too large to upload.' : undefined }));
  if (!res.ok) throw Object.assign(new Error(data.error || 'Request failed'), { code: data.code, accounts: data.accounts });
  return data;
}

function readFileAs(file: File, mode: 'text' | 'base64'): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => {
      const result = reader.result as string;
      resolve(mode === 'text' ? result : result.substring(result.indexOf(',') + 1));
    };
    if (mode === 'text') reader.readAsText(file);
    else reader.readAsDataURL(file);
  });
}

export default function AssistantPage() {
  const { showToast, triggerRefresh, isDemoMode } = useApp();
  const [status, setStatus] = useState<{ questions: ModelInfo; imports: ModelInfo } | null>(null);

  // Ask
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [answer, setAnswer] = useState<{ ok: boolean; answer: string; view?: AnswerView } | null>(null);

  // Import
  const [accounts, setAccounts] = useState<any[]>([]);
  const [categories, setCategories] = useState<any[]>([]);
  const [accountId, setAccountId] = useState('');
  const [kind, setKind] = useState<'statement' | 'receipt'>('statement');
  const [pasted, setPasted] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [fileInput, setFileInput] = useState(0); // a new key empties the file field
  const [extracting, setExtracting] = useState(false);
  const [issue, setIssue] = useState<StatementIssue | null>(null);
  const [answers, setAnswers] = useState<ParseOptions>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [fileLocked, setFileLocked] = useState(false); // its password is dropped once it has been read
  const [aiOpen, setAiOpen] = useState(false);
  /** The pages of a statement that AI has read so far. They have been paid for, so they are kept until another file is chosen. */
  const scan = useRef<Array<ScanPage | null> | null>(null);
  /** Set while AI reads the file. */
  const [progress, setProgress] = useState<Progress | null>(null);
  const [changingAccount, setChangingAccount] = useState(false);
  const [scanStopped, setScanStopped] = useState(false);
  const [batch, setBatch] = useState<Batch | null>(null);
  const [batchFile, setBatchFile] = useState<File | null>(null);
  const [reviewOnly, setReviewOnly] = useState(false);
  const [shown, setShown] = useState(ROWS_SHOWN);
  const [busyRow, setBusyRow] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; date: string; amount: string; merchant: string; direction: 'debit' | 'credit' } | null>(null);
  const [approving, setApproving] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [posting, setPosting] = useState<{ done: number; total: number } | null>(null);

  useEffect(() => {
    fetch('/api/ai/ask').then(r => r.json()).then(d => !d.error && setStatus(d)).catch(() => {});
    fetch('/api/accounts').then(r => r.json()).then(d => {
      const list = (d.accounts || []).filter((a: any) => !a.archived);
      setAccounts(list);
      if (list.length) setAccountId((list.find((a: any) => a.is_default) || list[0]).id);
    });
    fetch('/api/categories').then(r => r.json()).then(d => setCategories(d.categories || []));
  }, []);

  const validatedRows = useMemo(() => batch?.rows.filter(r => r.status === 'validated') ?? [], [batch]);
  const counts = useMemo(() => {
    const c: Record<Status, number> = { validated: 0, review: 0, posted: 0, skipped: 0, removed: 0 };
    batch?.rows.forEach(r => c[r.status]++);
    return c;
  }, [batch]);

  const ask = async (q: string) => {
    if (!q.trim()) return;
    setQuestion(q);
    setAsking(true);
    setAnswer(null);
    try {
      setAnswer(await postJson('/api/ai/ask', { question: q }));
    } catch (err: any) {
      setAnswer({ ok: false, answer: err.message }); // stays where the answer would be
    } finally {
      setAsking(false);
    }
  };

  const chooseFile = (next: File | null) => {
    setFile(next);
    if (next && isCsv(next)) setKind('statement'); // never a receipt, and our own parser reads it
    setIssue(null);
    setFailure(null);
    setAnswers({});
    setFileLocked(false);
    scan.current = null;
    setScanStopped(false);
  };

  const showBatch = (next: Batch, from: File | null) => {
    setBatch(next);
    setBatchFile(from);
    setReviewOnly(false);
    setShown(ROWS_SHOWN);
    setIssue(null);
    setAnswers({}); // a year or account picked by mistake can be picked again
  };

  const showProblem = (err: any) => {
    if (err.code) {
      setIssue({ code: err.code, message: err.message, accounts: err.accounts });
      if (err.code === 'password_needed') setFileLocked(true);
    } else {
      setIssue(null);
      setFailure(err.message);
    }
  };

  const extract = async ({ sample, given = answers, useAi = false, as = kind }: { sample?: { text: string; kind: 'statement' | 'receipt' }; given?: ParseOptions; useAi?: boolean; as?: 'statement' | 'receipt' } = {}) => {
    if (!accountId) return showToast('Create an account first', 'error');
    if (!sample && !file && !pasted.trim()) return showToast('Upload a file or paste statement text', 'error');
    setExtracting(true);
    setBatch(null);
    setFailure(null);
    setScanStopped(false);
    if (!sample && (useAi || as === 'receipt' || file?.type.startsWith('image/'))) setProgress({ what: as });
    try {
      let payload: Record<string, unknown>;
      const how = useAi ? { reader: 'ai' } : given;
      if (sample) payload = { format: 'text', text: sample.text };
      else if (file) {
        const isImage = file.type.startsWith('image/');
        if (isPdfFile(file)) payload = { format: 'pdf', base64: await readFileAs(file, 'base64'), ...how };
        else if (isImage) payload = { format: 'image', mediaType: file.type, base64: await readFileAs(file, 'base64') };
        else payload = { format: 'text', text: await readFileAs(file, 'text'), ...how };
        payload.fileName = file.name;
      } else payload = { format: 'text', text: pasted, ...how };
      const data = await postJson('/api/ai/import', { action: 'extract', accountId, kind: sample?.kind ?? as, ...payload });
      showBatch(data.batch, sample ? null : file);
    } catch (err: any) {
      if (err.code === 'no_text' && as === 'receipt' && file) await readScannedReceipt(file, given).catch(showProblem);
      else showProblem(err);
    } finally {
      setProgress(null);
      setExtracting(false);
    }
  };

  /** A receipt is one picture, whether it was photographed or scanned to a PDF. */
  const readScannedReceipt = async (receipt: File, given: ParseOptions) => {
    const pdf = await openScan(receipt, given.password);
    try {
      if (pdf.pageCount > 1) throw new Error(`This scanned receipt has ${pdf.pageCount} pages. Upload a picture of the page that shows the total.`);
      const data = await postJson('/api/ai/import', { action: 'extract', accountId, kind: 'receipt', format: 'image', ...(await pdf.image(1)), fileName: receipt.name });
      showBatch(data.batch, receipt);
    } finally {
      await pdf.close();
    }
  };

  /** A statement goes to the model as a picture of each page. Only a complete one goes on to the checks. */
  const readStatementPages = async (given: ParseOptions = answers) => {
    if (!file) return;
    setExtracting(true);
    setBatch(null);
    setFailure(null);
    setScanStopped(false);
    const showPages = (read: number, total: number) => setProgress({ what: 'statement', pages: { read, total } });
    showPages(scan.current?.filter(Boolean).length ?? 0, scan.current?.length ?? 0);
    try {
      if (!scan.current?.every(Boolean)) {
        const pdf = await openScan(file, given.password);
        try {
          if (pdf.pageCount > MAX_SCAN_PAGES) throw new Error(`This file has ${pdf.pageCount} pages, and AI can read up to ${MAX_SCAN_PAGES}. Upload a shorter period.`);
          const pages = (scan.current ??= Array<ScanPage | null>(pdf.pageCount).fill(null));
          const showProgress = () => showPages(pages.filter(Boolean).length, pages.length);
          showProgress();
          const failed = await readPages(
            pages,
            async (page, columns) => (await postJson('/api/ai/import', { action: 'read_page', columns, ...(await pdf.image(page)) })).page as ScanPage,
            showProgress
          );
          if (failed) {
            const reason = failed.error instanceof Error ? failed.error.message.replace(/\.$/, '') : 'Request failed';
            throw new Error(`Page ${failed.page} of ${pages.length} could not be read: ${reason}. Nothing is imported until every page is read. The pages read so far are kept.`);
          }
        } finally {
          await pdf.close();
        }
      }
      const data = await postJson('/api/ai/import', { action: 'join_pages', accountId, pages: scan.current, year: given.year, fileName: file.name });
      showBatch(data.batch, file);
    } catch (err: any) {
      showProblem(err);
      setScanStopped(!err.code && scan.current !== null); // what was read is kept, so it can go on from there
    } finally {
      setProgress(null);
      setExtracting(false);
    }
  };

  /** The answers so far go along with each new one: a locked statement may also need a year. */
  const answerIssue = (answer: ParseOptions) => {
    const given = { ...answers, ...answer };
    setAnswers(given);
    if (issue?.code === 'year_needed' && scan.current) readStatementPages(given); // its pages are here already
    else extract({ given });
  };

  const rowAction = async (rowId: string, body: Record<string, unknown>) => {
    setBusyRow(rowId);
    try {
      const data = await postJson('/api/ai/import', { rowId, ...body });
      setBatch(data.batch);
      setEditing(null);
    } catch (err: any) {
      showToast(err.message, 'error');
    } finally {
      setBusyRow(null);
    }
  };

  const changeAccount = async (to: string) => {
    if (!batch) return;
    setChangingAccount(true);
    try {
      setBatch((await postJson('/api/ai/import', { action: 'change_account', batchId: batch.id, accountId: to })).batch);
      setAccountId(to);
    } catch (err: any) {
      showToast(err.message, 'error');
    } finally {
      setChangingAccount(false);
    }
  };

  const approveUnverified = async () => {
    if (!batch) return;
    setApproving(true);
    try {
      setBatch((await postJson('/api/ai/import', { action: 'approve_unverified', batchId: batch.id })).batch);
    } catch (err: any) {
      showToast(err.message, 'error');
    } finally {
      setApproving(false);
    }
  };

  const confirmPost = async () => {
    if (!batch) return;
    const rowIds = validatedRows.map(r => r.id);
    let posted = 0;
    let refused = 0;
    setPosting({ done: 0, total: rowIds.length });
    try {
      for (let from = 0; from < rowIds.length; from += ROWS_PER_POST) {
        const data = await postJson('/api/ai/import', { action: 'confirm', batchId: batch.id, rowIds: rowIds.slice(from, from + ROWS_PER_POST) });
        posted += data.posted;
        refused += data.refused.length;
        setBatch(data.batch);
        setPosting({ done: posted + refused, total: rowIds.length });
      }
      showToast(`Posted ${posted} transaction${posted === 1 ? '' : 's'}${refused ? `, ${refused} refused` : ''}`, refused ? 'info' : 'success');
    } catch (err: any) {
      showToast(posted ? `Posted ${posted} of ${rowIds.length}, then stopped: ${err.message}` : err.message, 'error');
    } finally {
      if (posted) triggerRefresh();
      setPosting(null);
      setConfirmOpen(false);
    }
  };

  const categoryOptions = useMemo(() => {
    const options = (type: string) =>
      categories.filter(c => c.type === type).map(c => <option key={c.id} value={c.id}>{c.parent_id ? `— ${c.name}` : c.name}</option>);
    return { debit: options('expense'), credit: options('income') };
  }, [categories]);

  // Our own parser reads statements; a model is needed for photos and receipts
  const hasModel = Boolean(status?.imports.supportsBinaryInput);
  const fileTypes = [...(kind === 'statement' || hasModel ? ['PDF'] : []), 'CSV', 'TXT', ...(hasModel ? ['image'] : [])];
  const selected = accounts.find(a => a.id === accountId);
  const batchAccount = accounts.find(a => a.id === batch?.accountId);
  const otherAccounts = batch?.wrongAccountType ? accounts.filter(a => (batch.wrongAccountType === 'needs_card' ? isCard(a) : !isCard(a) && a.type !== 'loan' && a.type !== 'liability')) : [];
  const isPdf = file !== null && isPdfFile(file);
  const modelName = status ? nameOf(status.imports) : '';
  const modelNames = status ? [...new Set([nameOf(status.questions), nameOf(status.imports)])] : [];
  const unverified = batch?.rows.filter(r => r.approvable && r.reasons.every(reason => reason.code === 'no_balance_evidence')).length ?? 0;
  const listed = batch?.rows.filter(r => !reviewOnly || !counts.review || r.status === 'review') ?? [];
  const currency = batch?.currency || 'INR';
  const recon = batch ? RECON_COPY[batch.reconciliation.status] : null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.75rem' }}>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem' }}>
        <div>
          <h1 style={{ fontSize: '1.5rem', fontWeight: 700, letterSpacing: '-0.02em', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <Sparkles size={22} style={{ color: 'var(--brand-primary)' }} /> AI Assistant
          </h1>
          <p style={{ fontSize: '0.875rem', color: 'var(--text-muted)' }}>
            Ask about your money, or import a statement or receipt. Nothing is added to your accounts until you approve it.
          </p>
        </div>
        {status && (
          <span className="badge badge-neutral" title="The AI models in use">
            {modelNames.length > 1 ? `Questions: ${modelNames[0]} · Files: ${modelNames[1]}` : modelNames[0]}
          </span>
        )}
      </div>

      {/* Ask */}
      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
        <div style={{ fontWeight: 600 }}>Ask about your money</div>
        <form
          onSubmit={e => {
            e.preventDefault();
            ask(question);
          }}
          style={{ display: 'flex', gap: '0.5rem' }}
        >
          <input
            className="form-input"
            value={question}
            onChange={e => setQuestion(e.target.value)}
            placeholder="How much did I spend on food last month?"
            maxLength={500}
            style={{ flex: 1 }}
          />
          <button className="btn-primary" type="submit" disabled={asking || !question.trim()}>
            {asking ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />} Ask
          </button>
        </form>
        <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
          {EXAMPLE_QUESTIONS.map(q => (
            <button key={q} className="tag-chip" style={{ cursor: 'pointer' }} onClick={() => ask(q)} disabled={asking}>
              {q}
            </button>
          ))}
        </div>
        {answer && (
          <div
            role="status"
            style={{
              padding: '0.85rem 1rem',
              borderRadius: 'var(--radius-md)',
              backgroundColor: 'var(--bg-subtle)',
              border: '1px solid var(--border-default)',
              animation: 'fadeIn var(--transition-normal)',
            }}
          >
            {answer.view ? <AnswerCard view={answer.view} /> : <div style={{ fontSize: '0.95rem', color: 'var(--text-secondary)' }}>{answer.answer}</div>}
          </div>
        )}
      </div>

      {/* Import */}
      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
          <div style={{ fontWeight: 600 }}>Import a statement or receipt</div>
          <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
            <button className="btn-ghost" disabled={extracting} onClick={() => extract({ sample: { text: SAMPLE_STATEMENT, kind: 'statement' } })}>
              <FileText size={14} /> Try sample statement
            </button>
            <button className="btn-ghost" disabled={extracting} onClick={() => extract({ sample: { text: SAMPLE_TAMPERED, kind: 'statement' } })}>
              <AlertTriangle size={14} /> Try tampered statement
            </button>
            <button className="btn-ghost" disabled={extracting} onClick={() => extract({ sample: { text: SAMPLE_RECEIPT, kind: 'receipt' } })}>
              <FileText size={14} /> Try sample receipt
            </button>
          </div>
        </div>

        <div className="form-row" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '0.75rem' }}>
          <div className="form-group">
            <label className="form-label">Post into account</label>
            <select className="form-select" value={accountId} onChange={e => setAccountId(e.target.value)}>
              {accounts.map(a => (
                <option key={a.id} value={a.id}>{a.name}</option>
              ))}
            </select>
          </div>
          <div className="form-group">
            <label className="form-label">Document type</label>
            <select className="form-select" value={kind} onChange={e => { setKind(e.target.value as 'statement' | 'receipt'); setIssue(null); setFailure(null); }}>
              <option value="statement">Bank or card statement</option>
              <option value="receipt">Receipt or invoice</option>
            </select>
          </div>
          {!isDemoMode && (
            <div className="form-group">
              <label className="form-label">File ({fileTypes.join(', ')})</label>
              <input
                key={fileInput}
                className="form-input"
                type="file"
                disabled={extracting}
                accept={fileTypes.map(type => (type === 'image' ? 'image/*' : `.${type.toLowerCase()}`)).join(',')}
                onChange={e => chooseFile(e.target.files?.[0] ?? null)}
              />
            </div>
          )}
        </div>
        {isDemoMode ? (
          <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>
            The demo profile is shared by all visitors, so it only reads the samples above. Sign in to import your own documents.
          </p>
        ) : (
          <>
            {progress ? (
              <ReadingProgress progress={progress} reader={modelName} />
            ) : issue ? (
              <StatementPrompt
                key={issue.code}
                issue={issue}
                busy={extracting}
                onAnswer={answerIssue}
                onUseAi={hasModel ? () => setAiOpen(true) : undefined}
                onReadAsReceipt={() => {
                  setKind('receipt');
                  extract({ as: 'receipt' });
                }}
                receiptReader={modelName}
                warning={issue.code === 'looks_like_card' && selected && !isCard(selected) ? `“${selected.name}” is not a credit card. Choose the card this statement belongs to under “Post into account” first.` : undefined}
                hint="Paste the statement's text below, or upload a CSV from your bank instead."
              />
            ) : (
              <p style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                {kind === 'statement' ? (
                  <>
                    Bank statements (PDF, CSV or text) are read by our own parser, not by AI. It knows the layouts of{' '}
                    {new Intl.ListFormat('en-GB').format(BANKS.map(bank => bank.name))}, and tries other banks by their column headings.
                    {hasModel && ` Photos go to ${modelName}.`}
                  </>
                ) : (
                  `Every shop prints receipts differently, so they are read by ${modelName}.`
                )}
                {status?.imports.freeTier && ` ${FREE_TIER_WARNING}`}
              </p>
            )}
            {failure && (
              <div role="alert" style={{ display: 'flex', alignItems: 'flex-start', gap: '0.5rem', padding: '0.75rem 0.9rem', borderRadius: 'var(--radius-md)', fontSize: '0.85rem', color: 'var(--color-expense)', backgroundColor: 'var(--color-expense-subtle)', animation: 'fadeIn var(--transition-normal)' }}>
                <XCircle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '0.6rem' }}>
                  {failure}
                  {scanStopped && (
                    <button className="btn-secondary" type="button" disabled={extracting} onClick={() => readStatementPages()}>
                      <Undo2 size={15} /> Try again
                    </button>
                  )}
                </div>
              </div>
            )}
            <textarea
              className="form-input"
              rows={4}
              disabled={extracting}
              value={pasted}
              onChange={e => {
                setPasted(e.target.value);
                setIssue(null);
                setFailure(null);
                if (file) {
                  // What was given last is what gets read
                  chooseFile(null);
                  setFileInput(n => n + 1);
                }
              }}
              placeholder="…or paste statement / receipt text here"
              style={{ fontFamily: 'var(--font-mono)', fontSize: '0.8rem', resize: 'vertical' }}
            />
            <div>
              <button className="btn-primary" onClick={() => extract()} disabled={extracting}>
                {extracting ? <Loader2 size={16} className="animate-spin" /> : <Upload size={16} />} {' '}
                {extracting ? 'Reading document…' : 'Extract transactions'}
              </button>
            </div>
          </>
        )}
      </div>

      {/* Review queue */}
      {batch && recon && (
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: '1rem', animation: 'fadeIn var(--transition-normal)' }}>
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.6rem', padding: '0.75rem 0.9rem', borderRadius: 'var(--radius-md)', backgroundColor: recon.bg, color: recon.color }}>
            <recon.icon size={18} style={{ flexShrink: 0, marginTop: 2 }} />
            <div style={{ fontSize: '0.85rem' }}>
              <div style={{ fontWeight: 600 }}>
                {batch.wrongAccountType
                  ? `This looks like a ${batch.wrongAccountType === 'needs_card' ? 'credit card' : 'bank account'} statement, but you chose “${batchAccount?.name ?? 'another account'}”, which is ${batch.wrongAccountType === 'needs_card' ? 'not a credit card' : 'a credit card'}.`
                  : (batch.sourceKind === 'receipt' && RECEIPT_COPY[batch.reconciliation.status]) || recon.text}
              </div>
              {batch.wrongAccountType && counts.posted === 0 && (
                <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem', margin: '0.5rem 0' }}>
                  {otherAccounts.length ? (
                    <>
                      <select className="form-select" aria-label="Move these rows to" value="" disabled={changingAccount} onChange={e => changeAccount(e.target.value)} style={{ width: 'auto', maxWidth: '100%' }}>
                        <option value="" disabled>Choose the right account…</option>
                        {otherAccounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                      </select>
                      {changingAccount && <Loader2 size={16} className="animate-spin" />}
                      <span style={{ color: 'var(--text-secondary)' }}>The file is not read again.</span>
                    </>
                  ) : (
                    <span style={{ color: 'var(--text-secondary)' }}>Add that account on the Accounts page first, then import the file again.</span>
                  )}
                </div>
              )}
              {batch.openingBalance !== null && batch.closingBalance !== null && (
                <div style={{ color: 'var(--text-secondary)', marginTop: 2 }}>
                  Opening <MoneyDisplay amount={batch.openingBalance} currency={currency} size="xs" /> · Closing{' '}
                  <MoneyDisplay amount={batch.closingBalance} currency={currency} size="xs" />
                  {batch.reconciliation.diff && batch.reconciliation.status === 'mismatch' && !batch.wrongAccountType ? (
                    <> · Off by <MoneyDisplay amount={batch.reconciliation.diff} currency={currency} size="xs" /></>
                  ) : null}
                </div>
              )}
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
            <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
              {counts.validated} validated · {counts.review} in review · {counts.posted} posted · read{' '}
              {batch.provider === 'parser' ? `as ${batch.model}` : `by ${batch.provider === 'offline' ? 'offline rules' : batch.model}`}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
              {counts.review > 0 && counts.review < batch.rows.length && (
                <button className="btn-ghost" aria-pressed={reviewOnly} onClick={() => setReviewOnly(on => !on)}>
                  {reviewOnly ? 'Show all rows' : 'Show only rows in review'}
                </button>
              )}
              {unverified > 1 && (
                <button className="btn-ghost" disabled={approving || posting !== null} title="The file prints no balance or total to check them against. Compare them with it first." onClick={approveUnverified}>
                  {approving ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} Approve these {unverified} rows
                </button>
              )}
              {batch.provider === 'parser' && hasModel && !fileLocked && file !== null && file === batchFile && counts.posted === 0 && (
                <button className="btn-ghost" disabled={extracting} onClick={() => setAiOpen(true)}>
                  <Sparkles size={14} /> Not right? Read with AI
                </button>
              )}
              <button className="btn-primary" disabled={validatedRows.length === 0 || posting !== null} onClick={() => setConfirmOpen(true)}>
                <ShieldCheck size={16} /> Post {validatedRows.length} validated row{validatedRows.length === 1 ? '' : 's'}
              </button>
            </div>
          </div>

          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.84rem' }}>
              <thead>
                <tr style={{ textAlign: 'left', color: 'var(--text-muted)', fontSize: '0.72rem', textTransform: 'uppercase' }}>
                  <th style={{ padding: '0.5rem' }}>Status</th>
                  <th style={{ padding: '0.5rem' }}>Date</th>
                  <th style={{ padding: '0.5rem' }}>Merchant</th>
                  <th style={{ padding: '0.5rem', textAlign: 'right' }}>Amount</th>
                  <th style={{ padding: '0.5rem' }}>Category</th>
                  <th style={{ padding: '0.5rem', textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {listed.slice(0, shown).map(row => {
                  const st = STATUS_STYLE[row.status];
                  const isEditing = editing?.id === row.id;
                  const locked = row.status === 'posted';
                  const dim = row.status === 'skipped' || row.status === 'removed';
                  return (
                    <React.Fragment key={row.id}>
                      <tr style={{ borderTop: '1px solid var(--border-subtle)', opacity: busyRow === row.id ? 0.5 : dim ? 0.55 : 1, transition: 'opacity var(--transition-fast)' }}>
                        <td style={{ padding: '0.55rem 0.5rem' }}>
                          <span className="badge" style={{ color: st.color, backgroundColor: st.bg }}>{st.label}</span>
                        </td>
                        {isEditing ? (
                          <>
                            <td style={{ padding: '0.4rem' }}>
                              <input className="form-input" type="date" value={editing.date} onChange={e => setEditing({ ...editing, date: e.target.value })} />
                            </td>
                            <td style={{ padding: '0.4rem' }}>
                              <input className="form-input" value={editing.merchant} onChange={e => setEditing({ ...editing, merchant: e.target.value })} />
                            </td>
                            <td style={{ padding: '0.4rem' }}>
                              <div style={{ display: 'flex', gap: '0.3rem' }}>
                                <select className="form-select" value={editing.direction} onChange={e => setEditing({ ...editing, direction: e.target.value as 'debit' | 'credit' })}>
                                  <option value="debit">Out</option>
                                  <option value="credit">In</option>
                                </select>
                                <input className="form-input" inputMode="decimal" value={editing.amount} onChange={e => setEditing({ ...editing, amount: e.target.value })} style={{ width: 110 }} />
                              </div>
                            </td>
                          </>
                        ) : (
                          <>
                            <td style={{ padding: '0.55rem 0.5rem', whiteSpace: 'nowrap' }}>{row.date ? formatDateDMY(row.date) : '—'}</td>
                            <td style={{ padding: '0.55rem 0.5rem', maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={row.merchant}>
                              {row.merchant || '—'}
                              {row.narration && row.narration !== row.merchant && (
                                <div title={row.narration} style={{ fontSize: '0.7rem', color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis' }}>{row.narration}</div>
                              )}
                            </td>
                            <td style={{ padding: '0.55rem 0.5rem', textAlign: 'right', whiteSpace: 'nowrap' }}>
                              {row.amount !== null ? (
                                <MoneyDisplay amount={row.direction === 'credit' ? row.amount : -row.amount} currency={currency} showSign colored size="sm" />
                              ) : (
                                <span style={{ color: 'var(--color-expense)' }}>unreadable</span>
                              )}
                            </td>
                          </>
                        )}
                        <td style={{ padding: '0.4rem' }}>
                          <select
                            className="form-select"
                            value={row.categoryId ?? ''}
                            disabled={locked || dim}
                            onChange={e => rowAction(row.id, { action: 'edit', categoryId: e.target.value || null })}
                            style={{ minWidth: 150 }}
                          >
                            <option value="">Uncategorized</option>
                            {categoryOptions[row.direction]}
                          </select>
                          {row.categorySource === 'llm' && <div style={{ fontSize: '0.65rem', color: 'var(--text-muted)', marginTop: 2 }}>suggested by model</div>}
                        </td>
                        <td style={{ padding: '0.4rem', textAlign: 'right', whiteSpace: 'nowrap' }}>
                          {isEditing ? (
                            <>
                              <button className="btn-icon" title="Save and re-validate" onClick={() => rowAction(row.id, { action: 'edit', date: editing.date, amount: editing.amount, merchant: editing.merchant, direction: editing.direction })}>
                                <Check size={15} />
                              </button>
                              <button className="btn-icon" title="Cancel" onClick={() => setEditing(null)}>
                                <Undo2 size={15} />
                              </button>
                            </>
                          ) : locked ? null : dim ? (
                            <button className="btn-icon" title="Restore" onClick={() => rowAction(row.id, { action: 'restore' })}>
                              <Undo2 size={15} />
                            </button>
                          ) : (
                            <>
                              {row.approvable && (
                                <button className="btn-icon" title="Approve after checking" onClick={() => rowAction(row.id, { action: 'approve' })}>
                                  <Check size={15} />
                                </button>
                              )}
                              <button
                                className="btn-icon"
                                title="Edit to match the document"
                                onClick={() =>
                                  setEditing({ id: row.id, date: row.date ?? '', amount: row.amount !== null ? minorToDecimalString(row.amount, currency) : '', merchant: row.merchant, direction: row.direction })
                                }
                              >
                                <Pencil size={15} />
                              </button>
                              <button className="btn-icon" title="Skip (real row, don't post)" onClick={() => rowAction(row.id, { action: 'skip' })}>
                                <SkipForward size={15} />
                              </button>
                              <button className="btn-icon" title="Remove (not in the document)" onClick={() => rowAction(row.id, { action: 'remove' })}>
                                <Trash2 size={15} />
                              </button>
                            </>
                          )}
                        </td>
                      </tr>
                      {row.reasons.length > 0 && !dim && row.status !== 'posted' && (
                        <tr>
                          <td />
                          <td colSpan={5} style={{ padding: '0 0.5rem 0.55rem' }}>
                            <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
                              {row.reasons.map(r => (
                                <span
                                  key={r.code}
                                  style={{
                                    fontSize: '0.7rem',
                                    padding: '0.1rem 0.45rem',
                                    borderRadius: 'var(--radius-full)',
                                    color: r.soft ? 'var(--color-warning)' : 'var(--color-expense)',
                                    backgroundColor: r.soft ? 'var(--color-warning-subtle)' : 'var(--color-expense-subtle)',
                                  }}
                                >
                                  {r.label}
                                </span>
                              ))}
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          {listed.length > shown && (
            <div style={{ textAlign: 'center' }}>
              <button className="btn-ghost" onClick={() => setShown(n => n + ROWS_SHOWN)}>
                Show {Math.min(ROWS_SHOWN, listed.length - shown)} more of {listed.length} rows
              </button>
            </div>
          )}
        </div>
      )}

      <ConfirmDialog
        isOpen={confirmOpen}
        title="Post validated transactions?"
        message={
          posting
            ? `Posted ${posting.done} of ${posting.total}. Keep this page open.`
            : `${validatedRows.length} row${validatedRows.length === 1 ? '' : 's'} passed every check and will be added to your ledger.`
        }
        details="Rows still in review stay in the queue. Each row is re-validated on the server immediately before posting."
        confirmText="Post to ledger"
        variant="info"
        isLoading={posting !== null}
        onConfirm={confirmPost}
        onCancel={() => setConfirmOpen(false)}
      />
      <ConfirmDialog
        isOpen={aiOpen}
        title="Send this statement to AI?"
        message={`${isPdf ? 'A picture of every page' : 'The whole text'} leaves this app and goes to ${modelName}. The result goes through the same checks, and nothing is posted until you approve it.`}
        details={status?.imports.freeTier ? FREE_TIER_WARNING : undefined}
        confirmText="Send to AI"
        variant="warning"
        onConfirm={() => {
          setAiOpen(false);
          if (isPdf) readStatementPages();
          else extract({ useAi: true });
        }}
        onCancel={() => setAiOpen(false)}
      />
    </div>
  );
}
