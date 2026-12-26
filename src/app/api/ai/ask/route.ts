import { NextResponse } from 'next/server';
import { getCurrentUser, handleApiError } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { rateLimiter } from '@/lib/rate-limiter';
import { askQuestion, checkDailyBudget, createProvider, describeProvider } from '@/lib/ai';
import { explainFailure, ProviderError } from '@/lib/ai/provider';

export const runtime = 'nodejs';
export const maxDuration = 60;

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Lets the UI show which models are active and whether PDFs/images are supported. */
export async function GET(req: Request) {
  try {
    const user = getCurrentUser(req);
    return NextResponse.json({ questions: describeProvider('questions', user.id), imports: describeProvider('imports', user.id) });
  } catch (error: any) {
    return handleApiError(error, 'Failed to load AI status');
  }
}

export async function POST(req: Request) {
  try {
    const user = getCurrentUser(req);
    const limit = rateLimiter.check(`ai:ask:${user.id}`, 20, 60_000);
    if (!limit.allowed) return NextResponse.json({ error: 'Too many questions. Please wait a minute.' }, { status: 429 });
    const db = getDb();
    const budget = checkDailyBudget(db, user.id, 'questions');
    if (budget) return NextResponse.json({ error: budget }, { status: 429 });

    const { question } = await req.json();
    if (typeof question !== 'string') return NextResponse.json({ error: 'question is required' }, { status: 400 });

    // userId comes only from the verified session; the model never sees or supplies it
    const result = await askQuestion(createProvider(db, user.id, 'questions'), db, user.id, question, today(), user.baseCurrency);
    // Which query ran, and with what, is of no use to the user
    return NextResponse.json({ ok: result.ok, answer: result.answer, view: result.ok ? result.view : undefined });
  } catch (error: any) {
    if (error instanceof ProviderError) return NextResponse.json({ error: explainFailure(error) }, { status: 503 });
    return handleApiError(error, 'Question failed');
  }
}
