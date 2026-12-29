import { chat, type ProviderId } from '../assistant/providers.js';
import { PROVIDER_TIMEOUT_MS } from './constants.js';
import type { AskProvider } from './wording.js';

/** One question to the Assistant's provider client, with no tools and no document. */
export function providerAsk(provider: ProviderId, apiKey: () => string, model: string): AskProvider {
  return async (system, user, answer) => {
    answer.model = model;
    await chat({
      provider,
      apiKey: apiKey(),
      model,
      system,
      history: [{ role: 'user', text: user }],
      pdf: null,
      tools: [],
      runTool: async () => ({ content: '', isError: true }),
      onText: (delta) => { answer.text += delta; },
      onTool: () => {},
      onUsage: (usage) => { answer.usage.push(usage); if (usage.model) answer.model = usage.model; },
      signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
    });
  };
}
