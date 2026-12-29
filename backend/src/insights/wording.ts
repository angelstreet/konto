import { ProviderError, type ChatUsage } from '../assistant/providers.js';
import { SYSTEM_PROMPT, userPrompt } from './prompt.js';
import { templateLine } from './statements.js';
import type { Statement, TokenUsage, Wording } from './types.js';
import { parseLines } from './validate.js';

export interface Answer { text: string; model: string | null; usage: ChatUsage[] }
/** Sends one prompt to the user's provider. `onUsage` may be called even when it then throws. */
export type AskProvider = (system: string, user: string, answer: Answer) => Promise<void>;

/** Unknown stays unknown: a count the provider did not give is never made up. */
function sumUsage(calls: ChatUsage[]): TokenUsage {
  const sum = (pick: (u: ChatUsage) => number | null) =>
    calls.length && calls.every((u) => pick(u) !== null) ? calls.reduce((s, u) => s + pick(u)!, 0) : null;
  return { input: sum((u) => u.input), output: sum((u) => u.output), total: sum((u) => u.total) };
}

/** Lets the provider word the statements; fixed templates take over on any failure. */
export async function wordStatements(statements: Statement[], privateNames: string[], ask: AskProvider): Promise<Wording> {
  const templates = statements.map(templateLine);
  const none: TokenUsage = { input: null, output: null, total: null };
  const askable = statements.filter((s) => s.placeholders.length);
  if (!askable.length) {
    return { lines: templates, source: 'template', fallback_reason: 'no_data', duration_ms: null, usage: none, model: null };
  }

  const answer: Answer = { text: '', model: null, usage: [] };
  let reason: string | null = null;
  const started = performance.now();
  try {
    await ask(SYSTEM_PROMPT, userPrompt(askable, privateNames), answer);
  } catch (e: any) {
    // Only a code is kept: a provider's message may quote the key.
    reason = e instanceof ProviderError ? e.code : e?.name === 'TimeoutError' || e?.name === 'APIUserAbortError' || e?.name === 'AbortError' ? 'timeout' : 'provider_error';
  }
  const duration_ms = Math.round(performance.now() - started);
  const written = reason ? null : parseLines(answer.text, askable);
  if (!written) reason ??= 'rejected';

  return {
    lines: written ? templates.map((t) => written.find((w) => w.id === t.id) ?? t) : templates,
    source: written ? 'ai' : 'template',
    fallback_reason: reason,
    duration_ms,
    usage: sumUsage(answer.usage),
    model: answer.model,
  };
}
