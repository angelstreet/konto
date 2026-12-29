// The AI insights in demo mode: a recorded sample generation. No provider is ever called.

import type { Generation, InsightScope, Metric } from '../lib/insights/types';
import { isoDate } from './data';
import { DEMO_GENERATION_DELAY_MS } from './insightsConstants';

const RECORDED: Pick<Generation, 'source' | 'fallback_reason' | 'provider' | 'model' | 'duration_ms' | 'usage' | 'lines' | 'figures'> = {
  source: 'ai',
  fallback_reason: null,
  provider: 'anthropic',
  model: 'claude-opus-5-6',
  duration_ms: 4200,
  usage: { input: 612, output: 200, total: 812 },
  lines: [
    { id: 'net_worth', direction: 'up', text: 'Bonne tendance : votre patrimoine net progresse de {{net_worth_change}} sur la période.' },
    { id: 'spending', direction: 'down', text: 'Vous avez dépensé {{spending_total}}, un recul de {{spending_change}} par rapport à la période précédente.' },
    { id: 'rental', direction: 'up', text: 'Vos locations vous ont rapporté {{rental_total}}, en hausse de {{rental_change}}.' },
    { id: 'unusual', direction: 'info', text: 'Prenez un instant pour {{unusual_expenses}}.' },
  ],
  figures: {
    net_worth: { current: 412350, previous: 408900, change: 3450, percent: 0.8, direction: 'up' },
    spending: { current: 3180, previous: 3520, change: -340, percent: -9.7, direction: 'down' },
    rental: { current: 3870, previous: 3540, change: 330, percent: 9.3, direction: 'up' },
    portfolio: null,
    unusual: [{ transaction_id: 900001, date: '', amount: 640, category: 'auto', label: 'GARAGE DU MARCHE REPARATION', usual: 145 }],
    warnings: { stale_accounts: 0, unmatched_bookings: 2 },
  },
};

function periods(month: string, now: Date): Generation['periods'] {
  if (month.length === 4) {
    const range = (year: number) => ({
      from: `${year}-01-01`,
      to: isoDate(now).startsWith(month) ? isoDate(new Date(year, now.getMonth(), now.getDate())) : `${year}-12-31`,
    });
    return { current: range(Number(month)), previous: range(Number(month) - 1) };
  }
  const [y, m] = month.split('-').map(Number);
  const running = isoDate(now).startsWith(month);
  const range = (first: Date) => {
    const last = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
    const to = new Date(first.getFullYear(), first.getMonth(), running ? Math.min(now.getDate(), last) : last);
    return { from: isoDate(first), to: isoDate(to) };
  };
  return { current: range(new Date(y, m - 1, 1)), previous: range(new Date(y, m - 2, 1)) };
}

/** The sample is one month; a year of the same spending and rent is twelve of them. */
const overYear = (m: Metric | null): Metric | null =>
  m && { ...m, current: m.current * 12, previous: m.previous * 12, change: m.change * 12 };

function sample(id: number, scope: InsightScope, month: string, now: Date): Generation {
  const recorded = RECORDED.figures;
  const figures = month.length === 4
    ? { ...recorded, spending: overYear(recorded.spending), rental: overYear(recorded.rental) }
    : recorded;
  const compared = periods(month, now);
  return {
    ...RECORDED,
    id, scope, month,
    created_at: now.toISOString(),
    periods: compared,
    figures: { ...figures, unusual: figures.unusual.map((u) => ({ ...u, date: compared.current.from })) },
  };
}

// Kept in memory only: the demo page opens empty, so nothing outlives the visit to it.
let generated: Generation[] = [];

export function resetDemoInsights(): void {
  generated = [];
}

/** Undefined when the route is not one of the insights. */
export function routeDemoInsights(route: string, query: string, method: string, body: any, data: any, now = new Date()): unknown {
  if (route !== '/insights' && route !== '/insights/dismissals') return undefined;
  data.insightDismissals ??= [];

  if (route === '/insights/dismissals') {
    data.insightDismissals.push(body.transaction_id);
    return { ok: true };
  }
  if (method === 'POST') {
    const generation = sample(generated.length + 1, body.scope, body.month, now);
    generated.unshift(generation);
    return { __sandboxResponse: true, status: 200, delayMs: DEMO_GENERATION_DELAY_MS, body: { generation: withoutDismissed(generation, data) } };
  }
  const params = new URLSearchParams(query);
  return {
    generations: generated
      .filter((g) => String(g.scope) === params.get('scope') && g.month === params.get('month'))
      .map((g) => withoutDismissed(g, data)),
  };
}

const withoutDismissed = (g: Generation, data: any): Generation => ({
  ...g,
  figures: { ...g.figures, unusual: g.figures.unusual.filter((u) => !data.insightDismissals.includes(u.transaction_id)) },
});
