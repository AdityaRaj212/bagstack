import { z } from 'zod';
import {
  AiTask,
  ContentPart,
  LlmProvider,
  ProviderError,
  ProviderResult,
  StructuredRequest,
  ToolCall,
  ToolChoiceRequest,
  Usage,
} from './provider';

/**
 * OpenRouter adapter: one key, many vendors' models, through the Chat Completions API.
 * Same contract as the other adapters, and output is re-parsed with zod either way.
 *
 * Every response reports what it actually cost, so spend is logged from that figure
 * rather than from our price table.
 */

const ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions';

export type OpenRouterEffort = 'none' | 'minimal' | 'low' | 'medium' | 'high';

// Mirrors the other adapters: think harder only where accuracy matters.
const EFFORT_BY_TASK: Record<AiTask, OpenRouterEffort> = { extract: 'medium', categorize: 'low', query: 'low' };

// Reasoning tokens count towards these limits, so they leave room for some.
const MAX_TOKENS_BY_TASK: Record<AiTask, number> = { extract: 32_000, categorize: 8_000, query: 2_000 };

export interface OpenRouterOptions {
  apiKey?: string;
  fetch?: typeof fetch;
  /** Overrides the reasoning effort for every task. Some models reject 'none'. */
  effort?: OpenRouterEffort;
  /** Never route to an endpoint above this price (USD per 1M tokens). */
  maxPrice?: { prompt: number; completion: number };
}

interface ChatResponse {
  model?: string;
  error?: ApiErrorBody;
  choices?: Array<{
    finish_reason?: string | null;
    error?: ApiErrorBody;
    message?: { content?: string | null; tool_calls?: Array<{ function?: { name?: string; arguments?: string } }> };
  }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
}
interface ApiErrorBody {
  code?: number | string;
  message?: string;
}

function toContent(parts: ContentPart[]) {
  return parts.map(p => {
    if (p.type === 'text') return { type: 'text', text: p.text };
    if (p.type === 'image') return { type: 'image_url', image_url: { url: `data:${p.mediaType};base64,${p.base64}` } };
    return { type: 'file', file: { filename: 'document.pdf', file_data: `data:application/pdf;base64,${p.base64}` } };
  });
}

function isRetryable(status: number | undefined): boolean {
  return status === 408 || status === 429 || (status !== undefined && status >= 500);
}

function retryAfterMs(res: Response): number | undefined {
  const seconds = Number(res.headers.get('retry-after') || NaN);
  return Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds * 1000) : undefined;
}

/** USD to integer micro-USD, rounded up so tiny calls are never logged as free. */
function toMicroUsd(cost: number | undefined): number | undefined {
  return typeof cost === 'number' && Number.isFinite(cost) && cost >= 0 ? Math.ceil(Number((cost * 1_000_000).toFixed(3))) : undefined;
}

export class OpenRouterProvider implements LlmProvider {
  readonly name = 'openrouter';
  readonly supportsBinaryInput = true;

  constructor(readonly model: string, private readonly opts: OpenRouterOptions = {}) {}

  private async send(task: AiTask, body: Record<string, unknown>, signal?: AbortSignal) {
    const apiKey = this.opts.apiKey ?? process.env.OPEN_ROUTER_API_KEY_PAID;
    if (!apiKey) throw new ProviderError('OPEN_ROUTER_API_KEY_PAID is not set', false);

    let res: Response;
    let json: ChatResponse;
    try {
      res = await (this.opts.fetch ?? fetch)(ENDPOINT, {
        method: 'POST',
        // No HTTP-Referer / X-Title: they would publish the app's name to a third party
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: this.model,
          max_tokens: MAX_TOKENS_BY_TASK[task],
          reasoning: { effort: this.opts.effort ?? EFFORT_BY_TASK[task], exclude: true },
          provider: {
            // Financial data: only endpoints that neither store prompts nor train on them
            zdr: true,
            data_collection: 'deny',
            // Without this, endpoints may silently ignore tools or the JSON schema
            require_parameters: true,
            // A person is waiting for an answer; the other tasks use the default price/speed balance
            ...(task === 'query' ? { sort: 'latency' } : {}),
            ...(this.opts.maxPrice ? { max_price: this.opts.maxPrice } : {}),
          },
          ...body,
        }),
        signal,
      });
      json = (await res.json().catch(() => ({}))) as ChatResponse;
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') throw new ProviderError('Request aborted (timeout)', true);
      throw new ProviderError(err instanceof Error ? err.message : String(err), true); // DNS, reset, ...
    }

    const usage: Usage = { inputTokens: json.usage?.prompt_tokens ?? 0, outputTokens: json.usage?.completion_tokens ?? 0 };
    const costMicroUsd = toMicroUsd(json.usage?.cost);
    const fail = (message: string, retryable: boolean, status?: number) =>
      new ProviderError(message, retryable, status, retryAfterMs(res), costMicroUsd);

    const choice = json.choices?.[0];
    // Failures while generating arrive inside a 200 response
    const apiError = json.error ?? choice?.error;
    if (!res.ok || apiError) {
      const status = typeof apiError?.code === 'number' ? apiError.code : res.ok ? undefined : res.status;
      throw fail(apiError?.message || `OpenRouter returned ${res.status}`, isRetryable(status), status);
    }
    if (!choice?.message) throw fail('OpenRouter returned no message', true);
    if (choice.finish_reason === 'length') throw fail('Model output was truncated (max tokens)', false);
    if (choice.finish_reason === 'content_filter') throw fail('Model declined the request', false);
    if (choice.finish_reason === 'error') throw fail('Model failed while generating', true);
    return { message: choice.message, usage, costMicroUsd, model: json.model ?? this.model, fail };
  }

  async generateStructured<T>(req: StructuredRequest<T>): Promise<ProviderResult<T>> {
    const { $schema: _ignored, ...schema } = z.toJSONSchema(req.schema) as Record<string, unknown>;
    const hasPdf = req.content.some(p => p.type === 'pdf');
    const res = await this.send(
      req.task,
      {
        messages: [
          { role: 'system', content: req.system },
          { role: 'user', content: toContent(req.content) },
        ],
        response_format: { type: 'json_schema', json_schema: { name: req.task, strict: true, schema } },
        // Only the model itself may read the PDF. The default falls back to a separately
        // billed OCR service that the zero-retention setting does not cover.
        ...(hasPdf ? { plugins: [{ id: 'file-parser', pdf: { engine: 'native' } }] } : {}),
      },
      req.signal
    );

    let parsed: unknown;
    try {
      parsed = JSON.parse(res.message.content ?? '');
    } catch {
      throw res.fail('Model output was not valid JSON', true);
    }
    const checked = req.schema.safeParse(parsed);
    if (!checked.success) throw res.fail('Model output did not match the schema', true);
    return { data: checked.data, usage: res.usage, model: res.model, costMicroUsd: res.costMicroUsd };
  }

  async chooseTool(req: ToolChoiceRequest): Promise<ProviderResult<ToolCall | null>> {
    const res = await this.send(
      req.task,
      {
        messages: [
          { role: 'system', content: req.system },
          { role: 'user', content: req.question },
        ],
        // No `strict`: vendors cap schema complexity differently, and arguments are re-validated anyway
        tools: req.tools.map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.inputSchema } })),
        // auto, not required: the model must be able to decline write requests and off-topic questions
        tool_choice: 'auto',
      },
      req.signal
    );

    const calls = res.message.tool_calls ?? [];
    const distinct = new Set(calls.map(c => `${c.function?.name}:${c.function?.arguments}`));
    // One question gets one query. Running only the first of several would show a partial
    // figure as if it were the whole answer, so treat that as "can't answer".
    const call = distinct.size === 1 ? calls[0].function : undefined;
    let data: ToolCall | null = null;
    if (call?.name) {
      try {
        data = { name: call.name, input: JSON.parse(call.arguments || '{}') };
      } catch {
        throw res.fail('Tool arguments were not valid JSON', true);
      }
    }
    return { data, usage: res.usage, model: res.model, costMicroUsd: res.costMicroUsd };
  }
}
