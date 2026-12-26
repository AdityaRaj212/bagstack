/**
 * Compares OpenRouter models on the natural-language questions: accuracy, speed, cost.
 *
 *   npm run eval:models                            # estimate only: no key, no calls, no cost
 *   npx tsx --env-file=.env tests/eval/compare-models.ts --live --max-usd 0.50
 *
 * Options: --models a,b (config names), --questions q01,h05, --runs N (repeat each question).
 *
 * Nothing is sent without both --live and --max-usd, and the run stops before any call that
 * could cross the cap. Each result is recorded in nl/model-runs.json as it arrives, so
 * a stopped run resumes without paying twice, and scoring can be redone for free. Recordings
 * made with other prompts or tools are left out of the report. Round 1 (2026-12-25, one merchant
 * per query, no savings tool) is kept in results/model-comparison-round1.md.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import type { DatabaseSync } from 'node:sqlite';
import { heuristicRoute } from '../../src/lib/ai/offline-provider';
import { OpenRouterProvider, type OpenRouterEffort } from '../../src/lib/ai/openrouter-provider';
import { QUERY_SYSTEM } from '../../src/lib/ai/prompts';
import { ProviderError, type LlmProvider, type ToolCall } from '../../src/lib/ai/provider';
import { askQuestion } from '../../src/lib/ai/query-service';
import { QueryExecutor, resolvePeriod, type Period } from '../../src/lib/ai/query-tools';
import { EVAL_TODAY, type NlQuestion } from './generate-fixtures';
import { buildQuestionDb, table, USER } from './run-eval';
import { SpendGuard } from './spend-guard';

const here = path.dirname(fileURLToPath(import.meta.url));
const RUNS_FILE = path.join(here, 'nl', 'model-runs.json');
const TIMEOUT_MS = 30_000;
const MAX_OUTPUT_TOKENS = 2_000; // the provider's limit for a question

interface Config {
  name: string;
  model: string;
  effort: OpenRouterEffort;
  /** USD per 1M tokens. Sent as max_price, so routing can never pick a dearer endpoint. */
  price: { prompt: number; completion: number };
}

// Prices checked on 2026-12-24 against OpenRouter's zero-retention endpoint list.
export const CONFIGS: Config[] = [
  { name: 'haiku-5.5/none', model: 'anthropic/claude-haiku-5.5', effort: 'none', price: { prompt: 0.1, completion: 0.5 } },
  { name: 'haiku-5.5/low', model: 'anthropic/claude-haiku-5.5', effort: 'low', price: { prompt: 0.1, completion: 0.5 } },
  { name: 'gpt-6-luna/none', model: 'openai/gpt-6-luna', effort: 'none', price: { prompt: 0.1, completion: 0.5 } },
  { name: 'gpt-6-luna/low', model: 'openai/gpt-6-luna', effort: 'low', price: { prompt: 0.1, completion: 0.5 } },
  { name: 'deepseek-v4.1-flash/none', model: 'deepseek/deepseek-v4.1-flash-1214', effort: 'none', price: { prompt: 0.15, completion: 0.6 } },
  { name: 'deepseek-v4.1-flash/low', model: 'deepseek/deepseek-v4.1-flash-1214', effort: 'low', price: { prompt: 0.15, completion: 0.6 } },
  { name: 'qwen4-35b/none', model: 'qwen/qwen4-35b-a3b', effort: 'none', price: { prompt: 0.06, completion: 0.36 } },
  { name: 'mistral-5-flash/low', model: 'mistralai/mistral-5-flash', effort: 'low', price: { prompt: 0.105, completion: 0.3 } },
  { name: 'muse-ember-1.1/minimal', model: 'meta/muse-ember-1.1', effort: 'minimal', price: { prompt: 0.07, completion: 0.35 } },
  { name: 'gemini-3.5-flash-lite/minimal', model: 'google/gemini-3.5-flash-lite', effort: 'minimal', price: { prompt: 0.3, completion: 2.5 } },
  { name: 'gemini-3.8-flash/low', model: 'google/gemini-3.8-flash', effort: 'low', price: { prompt: 0.75, completion: 3.75 } },
  { name: 'nova-2-lite/none', model: 'amazon/nova-2-lite-v1', effort: 'none', price: { prompt: 0.33, completion: 2.75 } },
  // Dearer models, to show whether paying more buys accuracy here
  { name: 'gpt-6.1-terra/low', model: 'openai/gpt-6.1-terra', effort: 'low', price: { prompt: 1, completion: 5 } },
  { name: 'sonnet-5.6/low', model: 'anthropic/claude-sonnet-5.6', effort: 'low', price: { prompt: 2, completion: 10 } },
];

export interface ModelRun {
  key: string;
  config: string;
  questionId: string;
  run: number;
  latencyMs: number;
  costMicroUsd: number | null; // null: the call failed without reporting a cost
  inputTokens: number;
  outputTokens: number;
  call: ToolCall | null;
  error?: string;
}

// --- cost ------------------------------------------------------------------------

/** Tokens for one question. Typical: about 3.3 characters each. Worst case: 2 characters each. */
function promptTokens(chars: number) {
  return { typical: Math.ceil(chars / 3.3), worst: Math.ceil(chars / 2) };
}

/** USD per 1M tokens is numerically micro-USD per token. */
function callCost(c: Config, chars: number) {
  const t = promptTokens(chars);
  const typicalOutput = c.effort === 'none' ? 90 : 250;
  return {
    expected: t.typical * c.price.prompt + typicalOutput * c.price.completion,
    worst: Math.ceil(t.worst * c.price.prompt + MAX_OUTPUT_TOKENS * c.price.completion),
  };
}

// --- scoring -----------------------------------------------------------------------

/** other_form: the right transactions, shown as a list where a total was asked for, or the reverse. */
export type Verdict = 'correct' | 'other_form' | 'wrong_answer' | 'declined' | 'invalid_args' | 'error';

/** Replays a recorded tool call through the app's own question path and checks the figure. */
export async function score(q: NlQuestion, call: ToolCall | null, db: DatabaseSync): Promise<Verdict> {
  const replay = { chooseTool: async () => ({ data: call, usage: { inputTokens: 0, outputTokens: 0 }, model: 'replay' }) } as unknown as LlmProvider;
  const res = await askQuestion(replay, db, USER, q.question, EVAL_TODAY);
  if (!call) return q.expectedTool === null ? 'correct' : 'declined';
  if (!res.ok) return 'invalid_args';
  if (q.expectedTool === null) return 'wrong_answer';
  const accepted = [{ tool: q.expectedTool, value: q.expectedValue }, ...(q.alternatives ?? [])];
  const same = (value: number | null) => res.value === value || (q.eitherSign && res.value !== null && value !== null && res.value === -value);
  if (!accepted.some(a => a.tool === res.tool && same(a.value))) return isOtherForm(q, res) ? 'other_form' : 'wrong_answer';
  if (q.listTotal !== undefined && res.tool === 'list_transactions') {
    if ((res.data as Array<{ amount: number }>).reduce((a, r) => a + r.amount, 0) !== q.listTotal) return 'wrong_answer';
  }
  if (q.period) {
    const got = resolvePeriod((res.args as { period: Period }).period, EVAL_TODAY);
    // An end date later than today selects the same rows
    const end = got.end > EVAL_TODAY ? EVAL_TODAY : got.end;
    if (got.start !== q.period[0] || end !== q.period[1]) return 'wrong_answer';
  }
  return 'correct';
}

/** Decided from the data returned, not question by question, so it applies to every model alike. */
function isOtherForm(q: NlQuestion, res: { tool: string; data: unknown }): boolean {
  if (q.expectedTool === 'total_spending' && res.tool === 'list_transactions') {
    const rows = res.data as Array<{ amount: number; type: string }>;
    return rows.length > 0 && rows.every(r => r.type === 'expense') && rows.reduce((a, r) => a + r.amount, 0) === q.expectedValue;
  }
  if (q.expectedTool === 'list_transactions' && (res.tool === 'total_income' || res.tool === 'total_spending')) {
    return (res.data as { count: number }).count === q.expectedValue;
  }
  return false;
}

const percentile = (values: number[], p: number) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)] : 0;
};

async function report(names: string[], runs: ModelRun[], questions: NlQuestion[], db: DatabaseSync, tools: ReturnType<QueryExecutor['toolDefinitions']>) {
  const byId = new Map(questions.map(q => [q.id, q]));
  const isNew = (id: string) => id.startsWith('n');
  const share = (right: number, all: number) => (all ? `${right}/${all} (${((right * 100) / all).toFixed(1)}%)` : '-');
  const rows: string[][] = [];
  const misses: string[][] = [];
  const add = async (name: string, own: ModelRun[]) => {
    const count: Record<Verdict, number> = { correct: 0, other_form: 0, wrong_answer: 0, declined: 0, invalid_args: 0, error: 0 };
    const right = new Map<string, boolean>(); // question id -> correct in every run
    let newRight = 0;
    for (const r of own) {
      const q = byId.get(r.questionId)!;
      const verdict = r.error ? 'error' : await score(q, r.call, db);
      count[verdict]++;
      right.set(q.id, (right.get(q.id) ?? true) && verdict === 'correct');
      if (verdict === 'correct' && isNew(q.id)) newRight++;
      if (verdict !== 'correct' && name !== 'offline rules') misses.push([name, `${q.id} #${r.run}`, q.question.slice(0, 60), verdict, r.error?.slice(0, 80) ?? JSON.stringify(r.call)?.slice(0, 160) ?? '']);
    }
    const ok = own.filter(r => !r.error);
    const paid = own.reduce((a, r) => a + (r.costMicroUsd ?? 0), 0);
    // Back-to-back runs get prompt-cache discounts that occasional real questions will not
    const price = CONFIGS.find(c => c.name === name)?.price ?? { prompt: 0, completion: 0 };
    const uncached = own.reduce((a, r) => a + r.inputTokens * price.prompt + r.outputTokens * price.completion, 0);
    rows.push([
      name, share(count.correct, own.length), share(newRight, own.filter(r => isNew(r.questionId)).length), share([...right.values()].filter(Boolean).length, right.size), String(count.other_form), String(count.wrong_answer), String(count.declined), String(count.invalid_args), String(count.error),
      `${(percentile(ok.map(r => r.latencyMs), 0.5) / 1000).toFixed(2)}s`, `${(percentile(ok.map(r => r.latencyMs), 0.9) / 1000).toFixed(2)}s`,
      `$${((uncached / own.length) * 0.001).toFixed(3)}`, `$${((paid / own.length) * 0.001).toFixed(3)}`, `$${(paid / 1_000_000).toFixed(4)}`,
    ]);
  };
  await add('offline rules', questions.map(q => ({ key: '', config: '', questionId: q.id, run: 1, latencyMs: 0, costMicroUsd: 0, inputTokens: 0, outputTokens: 0, call: heuristicRoute(`Today is ${EVAL_TODAY}.\n\n${q.question}`, tools) })));
  for (const name of names) {
    const own = runs.filter(r => r.config === name && byId.has(r.questionId));
    if (own.length) await add(name, own);
  }
  return [
    '## Model comparison: natural-language questions\n',
    `${questions.length} questions over a synthetic ledger. "Wrong answer" is the costly kind: something was shown and it was not what was asked for. "Other form" is the right transactions listed instead of totalled, or the reverse. "New questions" were written after round 1. "Every run" counts questions answered correctly each time they were asked.\n`,
    table(['Config', 'Correct', 'New questions', 'Every run', 'Other form', 'Wrong answer', 'Declined', 'Bad args', 'Error', 'Median', 'p90', 'Per 1,000, no cache', 'Per 1,000, this run', 'Spent'], rows),
    '\n### Misses\n',
    table(['Config', 'Id and run', 'Question', 'Verdict', 'Detail'], misses),
  ].join('\n');
}

// --- run ----------------------------------------------------------------------------

function loadRuns(): ModelRun[] {
  return fs.existsSync(RUNS_FILE) ? (JSON.parse(fs.readFileSync(RUNS_FILE, 'utf8')) as ModelRun[]) : [];
}

async function main() {
  const args = process.argv.slice(2);
  const value = (flag: string) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
  const list = (flag: string) => value(flag)?.split(',');
  const load = (f: string) => JSON.parse(fs.readFileSync(path.join(here, 'nl', f), 'utf8')) as NlQuestion[];

  const only = list('--questions');
  const questions = [...load('questions.json'), ...load('questions-hard.json'), ...load('questions-new.json')].filter(q => !only || only.includes(q.id));
  const wanted = list('--models');
  const unknown = wanted?.filter(n => !CONFIGS.some(c => c.name === n)) ?? [];
  if (unknown.length || questions.length === 0) {
    console.error(unknown.length ? `Unknown config: ${unknown.join(', ')}. Known: ${CONFIGS.map(c => c.name).join(', ')}` : 'No questions selected');
    process.exit(2);
  }
  const configs = CONFIGS.filter(c => !wanted || wanted.includes(c.name));
  const repeats = Number(value('--runs') ?? 1);
  const live = args.includes('--live');
  const capUsd = Number(value('--max-usd') ?? NaN);

  const db = buildQuestionDb();
  const tools = new QueryExecutor(db, USER, EVAL_TODAY).toolDefinitions();
  const prompt = (q: NlQuestion) => `Today is ${EVAL_TODAY}.\n\n${q.question}`;
  const chars = (q: NlQuestion) => JSON.stringify(tools).length + QUERY_SYSTEM.length + prompt(q).length;
  // The key covers everything that affects the reply, so changing a prompt or tool re-runs it
  const keyOf = (c: Config, q: NlQuestion, run: number) =>
    crypto.createHash('sha256').update(JSON.stringify([c.model, c.effort, QUERY_SYSTEM, tools, prompt(q), run])).digest('hex').slice(0, 24);

  const runs = loadRuns();
  const done = new Set(runs.filter(r => !r.error).map(r => r.key));
  const jobs = configs.map(config => ({
    config,
    calls: Array.from({ length: repeats }, (_, i) => questions.map(q => ({ q, run: i + 1, key: keyOf(config, q, i + 1) }))).flat().filter(j => !done.has(j.key)),
  }));

  // Estimate, always printed
  let expected = 0;
  let worst = 0;
  const rows = jobs.map(({ config, calls }) => {
    const e = calls.reduce((a, j) => a + callCost(config, chars(j.q)).expected, 0);
    const w = calls.reduce((a, j) => a + callCost(config, chars(j.q)).worst, 0);
    expected += e;
    worst += w;
    return [config.name, String(calls.length), `$${config.price.prompt} / $${config.price.completion}`, `$${(e / 1e6).toFixed(4)}`, `$${(w / 1e6).toFixed(4)}`];
  });
  const count = jobs.reduce((a, j) => a + j.calls.length, 0);
  console.log(table(['Config', 'New calls', 'Max price in/out per 1M', 'Expected', 'Worst case'], [...rows, ['TOTAL', String(count), '', `$${(expected / 1e6).toFixed(4)}`, `$${(worst / 1e6).toFixed(4)}`]]));

  if (live) {
    if (!(capUsd > 0)) {
      console.error('--live needs --max-usd <amount>: the most this run may spend.');
      process.exit(2);
    }
    const guard = new SpendGuard(Math.round(capUsd * 1_000_000));
    // Models run side by side; each model's questions run one at a time so latency is realistic
    await Promise.all(jobs.map(async ({ config, calls }) => {
      const provider = new OpenRouterProvider(config.model, { effort: config.effort, maxPrice: config.price });
      let failures = 0;
      for (const job of calls) {
        const reservation = callCost(config, chars(job.q)).worst;
        if (!guard.reserve(reservation)) {
          console.error(`  ${config.name}: stopped before ${job.q.id}, ${guard.isHalted ? 'a call cost more than its worst case' : 'the cap would be at risk'}`);
          return;
        }
        const started = performance.now();
        const base = { key: job.key, config: config.name, questionId: job.q.id, run: job.run };
        let result: ModelRun;
        try {
          const res = await provider.chooseTool({ task: 'query', system: QUERY_SYSTEM, question: prompt(job.q), tools, signal: AbortSignal.timeout(TIMEOUT_MS) });
          guard.settle(reservation, res.costMicroUsd);
          result = { ...base, latencyMs: Math.round(performance.now() - started), costMicroUsd: res.costMicroUsd ?? null, inputTokens: res.usage.inputTokens, outputTokens: res.usage.outputTokens, call: res.data };
          failures = 0;
        } catch (err) {
          const e = err as ProviderError;
          // Rejected before reaching a model (bad request, no credit, rate limit): not billed
          const unbilled = e.status !== undefined && e.status < 500;
          guard.settle(reservation, e.costMicroUsd ?? (unbilled ? 0 : undefined));
          result = { ...base, latencyMs: Math.round(performance.now() - started), costMicroUsd: e.costMicroUsd ?? (unbilled ? 0 : null), inputTokens: 0, outputTokens: 0, call: null, error: `${e.status ?? ''} ${e.message}`.trim() };
          failures++;
        }
        const previous = runs.findIndex(r => r.key === job.key);
        if (previous >= 0) runs[previous] = result;
        else runs.push(result);
        fs.writeFileSync(RUNS_FILE, JSON.stringify(runs, null, 1) + '\n');
        if (failures >= 3) {
          console.error(`  ${config.name}: gave up after 3 failures in a row (${result.error})`);
          return;
        }
      }
      console.error(`  ${config.name}: done`);
    }));
    console.log(`\nSpent at most $${(guard.spentMicroUsd / 1_000_000).toFixed(4)} of the $${capUsd} cap.\n`);
  } else if (count > 0) {
    console.log('\nEstimate only, nothing was sent. To run it: --live --max-usd <amount>\n');
  }

  const current = runs.filter(r => {
    const config = CONFIGS.find(c => c.name === r.config);
    const q = questions.find(x => x.id === r.questionId);
    return config && q && keyOf(config, q, r.run) === r.key;
  });
  if (current.length || !live) {
    const md = await report(configs.map(c => c.name), current, questions, db, tools);
    console.log(md);
    // The saved report always covers every config recorded so far
    if (!only && current.length) {
      const full = await report(CONFIGS.map(c => c.name), current, questions, db, tools);
      fs.writeFileSync(path.join(here, 'results', 'model-comparison.md'), full + '\n');
    }
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch(err => {
    console.error(err);
    process.exit(1);
  });
}
