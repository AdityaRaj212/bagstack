import { describe, it, expect, vi, afterEach } from 'vitest';
import { OpenRouterProvider } from '../src/lib/ai/openrouter-provider';
import { buildBaseProvider, describeProvider, resolveProviderName } from '../src/lib/ai';
import { explainFailure, ProviderError } from '../src/lib/ai/provider';
import { ResilientProvider, type UsageLogEntry } from '../src/lib/ai/resilient-provider';
import { ExtractionSchema } from '../src/lib/ai/schemas';

/** Stand-in for fetch: returns queued responses and records request bodies. No network. */
function fakeFetch(responses: Array<{ status?: number; headers?: Record<string, string>; body: unknown } | Error>) {
  const requests: Array<{ url: string; headers: Record<string, string>; body: any }> = [];
  const impl = (async (url: string, init: RequestInit) => {
    requests.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(init.body as string) });
    const next = responses.shift()!;
    if (next instanceof Error) throw next;
    return new Response(JSON.stringify(next.body), { status: next.status ?? 200, headers: next.headers });
  }) as unknown as typeof fetch;
  return { impl, requests };
}

const usage = { prompt_tokens: 3000, completion_tokens: 100, cost: 0.00035 };
const reply = (message: unknown, extra: object = {}) => ({ body: { model: 'vendor/m', usage, choices: [{ finish_reason: 'stop', message, ...extra }] } });
const toolCall = (name: string, args: string) => ({ type: 'function', function: { name, arguments: args } });
const ask = { task: 'query' as const, system: 'sys', question: 'q', tools: [{ name: 'account_balances', description: 'd', inputSchema: { type: 'object', properties: {} } }] };
const receipt = {
  document_type: 'receipt', currency: 'INR', period_start: null, period_end: null, opening_balance: null, closing_balance: null, stated_total: '651.00',
  rows: [{ date: '2026-06-02', amount: '651.00', merchant: 'CAFE', direction: 'debit', balance_after: null }],
};
const extract = { task: 'extract' as const, system: 'sys', content: [{ type: 'pdf' as const, base64: 'JVBERi0=' }], schema: ExtractionSchema };
const make = (f: typeof fetch, opts = {}) => new OpenRouterProvider('vendor/m', { apiKey: 'k', fetch: f, ...opts });

afterEach(() => vi.unstubAllEnvs());

describe('OpenRouterProvider', () => {
  it('routes only to endpoints that keep no data, within the price limit, without naming the app', async () => {
    const { impl, requests } = fakeFetch([reply({ tool_calls: [toolCall('account_balances', '{}')] })]);
    const res = await make(impl, { maxPrice: { prompt: 0.1, completion: 0.5 } }).chooseTool(ask);
    expect(res).toMatchObject({ data: { name: 'account_balances', input: {} }, usage: { inputTokens: 3000, outputTokens: 100 }, costMicroUsd: 350 });
    expect(requests[0].body.provider).toEqual({ zdr: true, data_collection: 'deny', require_parameters: true, sort: 'latency', max_price: { prompt: 0.1, completion: 0.5 } });
    expect(requests[0].body.tool_choice).toBe('auto');
    expect(Object.keys(requests[0].headers).sort()).toEqual(['Authorization', 'Content-Type']);
  });

  it('returns null when the model declines or splits the question into several queries', async () => {
    const { impl } = fakeFetch([
      reply({ content: 'I cannot do that.' }),
      reply({ tool_calls: [toolCall('total_spending', '{"a":1}'), toolCall('total_spending', '{"a":2}')] }),
      reply({ tool_calls: [toolCall('account_balances', '{}'), toolCall('account_balances', '{}')] }),
    ]);
    const p = make(impl);
    expect((await p.chooseTool(ask)).data).toBeNull();
    expect((await p.chooseTool(ask)).data).toBeNull();
    expect((await p.chooseTool(ask)).data).toEqual({ name: 'account_balances', input: {} }); // same call twice is one query
  });

  it('asks for schema-constrained JSON and never uses the paid OCR fallback for PDFs', async () => {
    const { impl, requests } = fakeFetch([reply({ content: JSON.stringify(receipt) })]);
    const res = await make(impl).generateStructured(extract);
    expect(res.data.rows[0].amount).toBe('651.00');
    const body = requests[0].body;
    expect(body.response_format.json_schema).toMatchObject({ strict: true, schema: { additionalProperties: false } });
    expect(body.plugins).toEqual([{ id: 'file-parser', pdf: { engine: 'native' } }]);
    expect(body.messages[1].content[0].file.file_data).toBe('data:application/pdf;base64,JVBERi0=');
    expect(body.provider.sort).toBeUndefined();
  });

  it('classifies failures and keeps the cost of billed ones', async () => {
    const cases: Array<[Parameters<typeof fakeFetch>[0][number], object]> = [
      [{ status: 402, body: { error: { code: 402, message: 'Insufficient credits' } } }, { retryable: false, status: 402 }],
      [{ status: 429, headers: { 'retry-after': '7' }, body: { error: { code: 429, message: 'slow down' } } }, { retryable: true, retryAfterMs: 7000 }],
      [{ status: 503, body: {} }, { retryable: true, status: 503 }],
      [{ body: { error: { code: 502, message: 'upstream died' }, usage } }, { retryable: true, status: 502, costMicroUsd: 350 }],
      [reply({ content: null }, { finish_reason: 'length' }), { retryable: false, costMicroUsd: 350 }],
      [reply({ tool_calls: [toolCall('account_balances', '{oops')] }), { retryable: true, costMicroUsd: 350 }],
      [new TypeError('fetch failed'), { retryable: true }],
    ];
    for (const [response, expected] of cases) await expect(make(fakeFetch([response]).impl).chooseTool(ask)).rejects.toMatchObject(expected);
  });

  it('logs the reported cost, including billed attempts that were retried', async () => {
    const logs: UsageLogEntry[] = [];
    const { impl } = fakeFetch([reply({ content: 'not json' }), reply({ content: JSON.stringify(receipt) }), reply({ content: null }, { finish_reason: 'length' })]);
    const p = new ResilientProvider(make(impl), { sleep: async () => {}, logger: e => logs.push(e) });
    await p.generateStructured(extract);
    await expect(p.generateStructured(extract)).rejects.toThrow(/truncated/);
    expect(logs.map(l => [l.status, l.costMicroUsd])).toEqual([['ok', 700], ['error', 350]]);
  });

  it('is never selected just because its key is present', () => {
    vi.stubEnv('AI_PROVIDER', '');
    vi.stubEnv('GEMINI_API_KEY', '');
    vi.stubEnv('ANTHROPIC_API_KEY', '');
    vi.stubEnv('OPEN_ROUTER_API_KEY_PAID', 'k');
    expect(resolveProviderName('questions', 'someone')).toBe('offline');
    vi.stubEnv('AI_PROVIDER', 'openrouter');
    expect(resolveProviderName('questions', 'someone')).toBe('openrouter');
    expect(buildBaseProvider('openrouter', 'some/model').name).toBe('openrouter');
  });

  it('can be used for questions only, and the other way round', () => {
    const inUse = () => (['questions', 'imports'] as const).map(use => { const { provider, model } = describeProvider(use, 'someone'); return `${provider} ${model}`; });
    for (const name of ['AI_QUESTIONS_PROVIDER', 'AI_QUESTIONS_MODEL', 'AI_IMPORTS_PROVIDER', 'AI_IMPORTS_MODEL']) vi.stubEnv(name, '');
    vi.stubEnv('AI_PROVIDER', 'gemini');
    vi.stubEnv('AI_MODEL', 'gemini-3.5-flash-lite');
    expect(inUse()).toEqual(['gemini gemini-3.5-flash-lite', 'gemini gemini-3.5-flash-lite']);
    vi.stubEnv('AI_QUESTIONS_PROVIDER', 'openrouter'); // AI_MODEL is a Gemini model, so it must not follow
    expect(inUse()).toEqual(['openrouter deepseek/deepseek-v4.1-flash', 'gemini gemini-3.5-flash-lite']);
    vi.stubEnv('AI_IMPORTS_PROVIDER', 'openrouter');
    vi.stubEnv('AI_IMPORTS_MODEL', 'some/model');
    expect(inUse()).toEqual(['openrouter deepseek/deepseek-v4.1-flash', 'openrouter some/model']);
    vi.stubEnv('AI_QUESTIONS_PROVIDER', 'typo');
    expect(inUse()[0]).toBe('gemini gemini-3.5-flash-lite');
  });
});

describe('what the user is told when a call fails', () => {
  const told = (status: number) => explainFailure(new ProviderError('vendor text', false, status));

  it('does not blame the key when only the credit is short', () => {
    expect(told(402)).toMatch(/not enough AI credit/);
    expect(told(402)).not.toMatch(/key/);
    expect(told(401)).toMatch(/key/);
    expect(told(403)).toMatch(/spending limit/);
  });
});
