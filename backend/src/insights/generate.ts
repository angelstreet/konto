import type { ProviderId } from '../assistant/providers.js';
import { computeFigures } from './figures.js';
import { loadFigureInput, loadPrivateNames } from './load.js';
import { equivalentPeriods, todayInParis } from './periods.js';
import { buildStatements } from './statements.js';
import { saveGeneration } from './store.js';
import type { Generation, InsightScope } from './types.js';
import { wordStatements, type AskProvider } from './wording.js';

export async function generateInsights(userId: number, scope: InsightScope, month: string, provider: ProviderId, ask: AskProvider): Promise<Generation> {
  const today = todayInParis();
  const periods = equivalentPeriods(month, today);
  const figures = computeFigures(await loadFigureInput(userId, scope, periods, today));
  const wording = await wordStatements(buildStatements(figures), await loadPrivateNames(userId), ask);
  return saveGeneration(userId, { ...wording, scope, month, periods, figures, provider: wording.duration_ms === null ? null : provider });
}
