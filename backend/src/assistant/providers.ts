/**
 * AI providers. The user brings the key; the hosts are fixed here, so a saved
 * setting can never point the server at another address.
 */
import Anthropic from '@anthropic-ai/sdk';
import type { ToolDefinition, ToolResult } from './tools.js';

export const PROVIDERS = ['anthropic', 'openai', 'mistral', 'openrouter'] as const;
export type ProviderId = typeof PROVIDERS[number];

export const isProvider = (v: unknown): v is ProviderId => (PROVIDERS as readonly unknown[]).includes(v);

const BASE_URL: Record<Exclude<ProviderId, 'anthropic'>, string> = {
  openai: 'https://api.openai.com/v1',
  mistral: 'https://api.mistral.ai/v1',
  openrouter: 'https://openrouter.ai/api/v1',
};

const DEFAULT_ANTHROPIC_MODEL = 'claude-opus-5-6';
const MAX_STEPS = 10;
const MAX_TOKENS = 16_000;
// Thinking counts as output, so the higher effort levels need more room.
const MAX_TOKENS_HIGH_EFFORT = 64_000;
const REQUEST_TIMEOUT_MS = 120_000;
// Vercel ends a request after 300 s without a word, so stop before that and say why.
const HOSTED_LIMIT_MS = 280_000;

export type ProviderErrorCode =
  | 'invalid_key' | 'no_credit' | 'rate_limited' | 'model_unavailable' | 'request_refused' | 'too_long' | 'answer_too_long' | 'too_slow' | 'invalid_pdf' | 'provider_error';

/** Carries a code for the interface. The provider's own text may quote the key, so it is never passed on. */
export class ProviderError extends Error {
  constructor(public code: ProviderErrorCode, public status?: number) { super(code); }
}

export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export type Effort = typeof EFFORTS[number];

export const isEffort = (v: unknown): v is Effort => (EFFORTS as readonly unknown[]).includes(v);

/** `efforts` lists the effort levels the model accepts, where the provider says so. */
export interface ModelInfo { id: string; name: string; efforts?: Effort[] }

export interface ChatRequest {
  provider: ProviderId;
  apiKey: string;
  model: string;
  /** The level the user chose for this model. Anthropic only. */
  effort?: Effort | null;
  system: string;
  /** `pdf` marks the message the PDF came with. */
  history: { role: 'user' | 'assistant'; text: string; pdf?: boolean }[];
  /** The PDF of the conversation: the file for Anthropic, its text for the others. */
  pdf: { name: string; base64: string; text: () => Promise<string> } | null;
  tools: ToolDefinition[];
  runTool: (name: string, input: unknown) => Promise<ToolResult>;
  onText: (delta: string) => void;
  onTool: (name: string) => void;
  /** Called once per answer the provider sends, with what it says it used. */
  onUsage?: (usage: ChatUsage) => void;
  signal: AbortSignal;
}

/** Null where the provider gave no count. */
export interface ChatUsage { input: number | null; output: number | null; total: number | null; model: string | null }

const tokens = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function usageOf(input: unknown, output: unknown, total: unknown, model: unknown): ChatUsage {
  const i = tokens(input);
  const o = tokens(output);
  return { input: i, output: o, total: tokens(total) ?? (i !== null && o !== null ? i + o : null), model: typeof model === 'string' && model ? model : null };
}

function errorFromStatus(status: number | undefined): ProviderError {
  if (status === 401 || status === 403) return new ProviderError('invalid_key', status);
  if (status === 402) return new ProviderError('no_credit', status);
  if (status === 404) return new ProviderError('model_unavailable', status);
  if (status === 413) return new ProviderError('too_long', status);
  if (status === 429) return new ProviderError('rate_limited', status);
  return new ProviderError('provider_error', status);
}

function anthropicClient(apiKey: string) {
  // authToken and baseURL are set so the server's own environment is never used in the user's place.
  return new Anthropic({ apiKey, authToken: null, baseURL: 'https://api.anthropic.com', timeout: REQUEST_TIMEOUT_MS, maxRetries: 1 });
}

function anthropicError(e: unknown): unknown {
  if (!(e instanceof Anthropic.APIError) || e instanceof Anthropic.APIUserAbortError) return e;
  if (e.status === 400 && /credit balance/i.test(e.message)) return new ProviderError('no_credit', 400);
  if (e.status === 400 && /prompt is too long|too many (tokens|pages)|maximum of \d+ PDF pages/i.test(e.message)) return new ProviderError('too_long', 400);
  if (e.status === 400 && /\bpdf\b/i.test(e.message)) return new ProviderError('invalid_pdf', 400);
  return errorFromStatus(e.status);
}

/** The message that carries the PDF, or the first one when that message is no longer sent. */
function pdfMessage(history: ChatRequest['history']): number {
  const marked = history.findIndex((m) => m.role === 'user' && m.pdf);
  return marked >= 0 ? marked : history.findIndex((m) => m.role === 'user');
}

async function httpJson(url: string, apiKey: string, init: { body?: unknown; signal?: AbortSignal } = {}): Promise<any> {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(url, {
      method: init.body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: init.body ? JSON.stringify(init.body) : undefined,
      signal: init.signal ? AbortSignal.any([init.signal, timeout]) : timeout,
      redirect: 'error',
    });
  } catch (e) {
    if (init.signal?.aborted) throw e;
    throw new ProviderError('provider_error');
  }
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    if (res.status === 429 && /insufficient_quota/.test(detail)) throw new ProviderError('no_credit', 429);
    if (res.status === 400 && /context_length|too long|maximum context/i.test(detail)) throw new ProviderError('too_long', 400);
    throw errorFromStatus(res.status);
  }
  return res.json().catch(() => { throw new ProviderError('provider_error', res.status); });
}

/** Models the key can use. Also how a new key is checked: a wrong one throws `invalid_key`. */
export async function listModels(provider: ProviderId, apiKey: string): Promise<ModelInfo[]> {
  if (provider === 'anthropic') {
    try {
      const page = await anthropicClient(apiKey).models.list({ limit: 100 });
      return page.data.map((m) => {
        const effort = m.capabilities?.effort;
        const efforts = effort?.supported ? EFFORTS.filter((level) => effort[level]?.supported) : [];
        return { id: m.id, name: m.display_name || m.id, ...(efforts.length ? { efforts } : {}) };
      });
    } catch (e) { throw anthropicError(e); }
  }
  const base = BASE_URL[provider];
  // OpenRouter lists its models to anyone, so the key needs its own check.
  if (provider === 'openrouter') await httpJson(`${base}/key`, apiKey);
  const body = await httpJson(`${base}/models`, apiKey);
  let models: any[] = Array.isArray(body?.data) ? body.data : [];
  if (provider === 'openrouter') models = models.filter((m) => m.supported_parameters?.includes('tools'));
  if (provider === 'mistral') models = models.filter((m) => m.capabilities?.completion_chat && m.capabilities?.function_calling);
  if (provider === 'openai') {
    models = models.filter((m) => /^(gpt|o\d|chatgpt)/.test(m.id) && !/audio|realtime|transcribe|tts|image|search|instruct|embedding|codex/.test(m.id));
  }
  return models
    .filter((m) => typeof m.id === 'string')
    .map((m) => ({ id: m.id, name: typeof m.name === 'string' ? m.name : m.id }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** A default only where one is known to be right; otherwise the user picks. */
export function defaultModel(provider: ProviderId, models: ModelInfo[]): string | null {
  if (provider === 'anthropic' && models.some((m) => m.id === DEFAULT_ANTHROPIC_MODEL)) return DEFAULT_ANTHROPIC_MODEL;
  return null;
}

// Models that accept server-side fallback: a request declined by a safety
// check is answered by another Claude model instead of stopping.
const FALLBACK_MODELS = /^claude-(fable-5(-[12])?|opus-5(-[56])?|sonnet-5-[56])$/;
// These get a fixed level when the user chose none; other models keep their own default.
const EFFORT_MODELS = /^claude-(fable|opus|sonnet|haiku)-5/;
const DEFAULT_EFFORT: Effort = 'medium';

async function chatAnthropic(req: ChatRequest): Promise<void> {
  const client = anthropicClient(req.apiKey);
  const effort = req.effort ?? (EFFORT_MODELS.test(req.model) ? DEFAULT_EFFORT : null);
  const deadline = process.env.VERCEL ? AbortSignal.timeout(HOSTED_LIMIT_MS) : null;
  const signal = deadline ? AbortSignal.any([req.signal, deadline]) : req.signal;
  const pdfAt = pdfMessage(req.history);
  const messages: Anthropic.Beta.BetaMessageParam[] = req.history.map((m, i) => ({
    role: m.role,
    content: req.pdf && i === pdfAt
      ? [
          { type: 'document', title: req.pdf.name, source: { type: 'base64', media_type: 'application/pdf', data: req.pdf.base64 } },
          { type: 'text', text: m.text },
        ]
      : m.text,
  }));

  for (let step = 0; step < MAX_STEPS; step++) {
    let message: Anthropic.Beta.BetaMessage;
    try {
      const stream = client.beta.messages.stream({
        model: req.model,
        max_tokens: effort === 'high' || effort === 'xhigh' || effort === 'max' ? MAX_TOKENS_HIGH_EFFORT : MAX_TOKENS,
        system: req.system,
        messages,
        // Without tools there is no second turn to reuse a cache.
        ...(req.tools.length ? { tools: req.tools as Anthropic.Beta.BetaTool[], cache_control: { type: 'ephemeral' as const } } : {}),
        ...(effort ? { output_config: { effort } } : {}),
        ...(FALLBACK_MODELS.test(req.model) ? { betas: ['server-side-fallback-2026-07-01' as const], fallbacks: 'default' as const } : {}),
      }, { signal });
      stream.on('text', req.onText);
      message = await stream.finalMessage();
    } catch (e) { throw deadline?.aborted ? new ProviderError('too_slow') : anthropicError(e); }
    req.onUsage?.(usageOf(message.usage?.input_tokens, message.usage?.output_tokens, undefined, message.model));

    if (message.stop_reason === 'refusal') throw new ProviderError('request_refused');
    if (message.stop_reason === 'max_tokens') throw new ProviderError('answer_too_long');
    if (message.stop_reason === 'model_context_window_exceeded') throw new ProviderError('too_long');
    // Any stop other than tool_use can leave a call cut short, so nothing runs.
    if (message.stop_reason !== 'tool_use') return;

    // After a fallback, what the declined model thought or asked for is void: it is neither run nor sent back.
    const handover = message.content.map((b) => b.type).lastIndexOf('fallback');
    const content = message.content.filter((b, i) => i > handover || !['thinking', 'redacted_thinking', 'connector_text', 'tool_use'].includes(b.type));
    messages.push({ role: 'assistant', content: content as Anthropic.Beta.BetaContentBlockParam[] });
    const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
    for (const block of content) {
      if (block.type !== 'tool_use') continue;
      req.signal.throwIfAborted();
      req.onTool(block.name);
      const r = await req.runTool(block.name, block.input);
      results.push({ type: 'tool_result', tool_use_id: block.id, content: r.content, is_error: r.isError });
    }
    messages.push({ role: 'user', content: results });
    req.onText('\n\n');
  }
  throw new ProviderError('too_long');
}

async function chatOpenAiCompatible(req: ChatRequest): Promise<void> {
  const provider = req.provider as Exclude<ProviderId, 'anthropic'>;
  const pdfAt = pdfMessage(req.history);
  const pdfText = req.pdf ? await req.pdf.text() : null;
  const messages: any[] = [
    { role: 'system', content: req.system },
    ...req.history.map((m, i) => ({
      role: m.role,
      content: pdfText !== null && i === pdfAt ? `${JSON.stringify({ attached_pdf: req.pdf!.name, text: pdfText })}\n\n${m.text}` : m.text,
    })),
  ];
  const tools = req.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.input_schema } }));

  for (let step = 0; step < MAX_STEPS; step++) {
    const body = await httpJson(`${BASE_URL[provider]}/chat/completions`, req.apiKey, {
      signal: req.signal,
      body: { model: req.model, messages, ...(tools.length ? { tools } : {}), [provider === 'openai' ? 'max_completion_tokens' : 'max_tokens']: MAX_TOKENS },
    });
    req.onUsage?.(usageOf(body?.usage?.prompt_tokens, body?.usage?.completion_tokens, body?.usage?.total_tokens, body?.model));
    const choice = body?.choices?.[0];
    const message = choice?.message;
    if (!message) throw new ProviderError('provider_error');
    if (message.refusal || choice.finish_reason === 'content_filter') throw new ProviderError('request_refused');
    if (choice.finish_reason === 'length') throw new ProviderError('too_long');
    // Reasoning models at Mistral answer with a list of chunks.
    const text = Array.isArray(message.content)
      ? message.content.filter((c: any) => c?.type === 'text' && typeof c.text === 'string').map((c: any) => c.text).join('')
      : message.content;
    if (typeof text === 'string' && text) req.onText(text);
    const calls: any[] = Array.isArray(message.tool_calls) ? message.tool_calls : [];
    if (calls.length === 0) return;

    messages.push(message);
    for (const call of calls) {
      req.signal.throwIfAborted();
      const name = String(call?.function?.name ?? '');
      let result: ToolResult;
      try {
        const input = JSON.parse(call.function.arguments || '{}');
        req.onTool(name);
        result = await req.runTool(name, input);
      } catch {
        result = { content: 'The arguments were not valid JSON.', isError: true };
      }
      messages.push({ role: 'tool', tool_call_id: call.id, content: result.content });
    }
    req.onText('\n\n');
  }
  throw new ProviderError('too_long');
}

/** Answer the last message, running tools as the model asks for them. */
export async function chat(req: ChatRequest): Promise<void> {
  return req.provider === 'anthropic' ? chatAnthropic(req) : chatOpenAiCompatible(req);
}
