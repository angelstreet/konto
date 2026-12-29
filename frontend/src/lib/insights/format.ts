import { formatAmount, formatCurrencyAmount } from '../money';
import { MONTHS_OFFERED, YEARS_OFFERED, type SourceLink } from './constants';
import type { Figures, Generation, InsightLine, Metric } from './types';

const HIDDEN = '•••';
const NO_UNUSUAL = 'Aucune dépense inhabituelle à vérifier.';

export const euros = (value: number, hidden = false) =>
  (hidden ? HIDDEN : formatCurrencyAmount(value, 'EUR', { maximumFractionDigits: 0 }, 'fr-FR'));

/** The size of a change: the wording already says which way it went. */
function change(m: Metric, hidden: boolean): string {
  const percent = m.percent === null ? '' : ` (${formatAmount(Math.abs(m.percent), { maximumFractionDigits: 1 }, 'fr-FR')}\u00a0%)`;
  return `${euros(Math.abs(m.change), hidden)}${percent}`;
}

function values(f: Figures, hidden: boolean): Record<string, string> {
  const out: Record<string, string> = {};
  const add = (name: string, m: Metric | null, valueKey: string) => {
    if (!m) return;
    out[`${name}_${valueKey}`] = euros(m.current, hidden);
    out[`${name}_change`] = change(m, hidden);
  };
  add('net_worth', f.net_worth, 'value');
  add('spending', f.spending, 'total');
  add('rental', f.rental, 'total');
  add('portfolio', f.portfolio, 'value');
  const n = f.unusual.length;
  out.unusual_expenses = `${n} ${n > 1 ? 'dépenses inhabituelles' : 'dépense inhabituelle'}`;
  return out;
}

/** The line with Konto's figures in place of its placeholders. */
export function fillLine(line: InsightLine, figures: Figures, hidden = false): string {
  if (line.id === 'unusual' && line.direction === 'info' && !figures.unusual.length) return NO_UNUSUAL;
  const all = values(figures, hidden);
  return line.text.replace(/\{\{([a-z_]+)\}\}/g, (_, name) => all[name] ?? HIDDEN);
}

export const shortDate = (iso: string, locale: string) =>
  new Date(iso).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' });

export const count = (n: number, locale: string) => formatAmount(n, {}, locale);

export const seconds = (ms: number, locale: string) =>
  `${formatAmount(ms / 1000, { minimumFractionDigits: 1, maximumFractionDigits: 1 }, locale)}\u00a0s`;

/** The footer: date, time taken, tokens and model. `t` supplies the words. */
export function footer(g: Generation, locale: string, t: (key: string, options?: Record<string, unknown>) => string): string {
  const parts = [t('ai_insights_generated', { date: shortDate(g.created_at, locale) })];
  if (g.duration_ms === null) return [...parts, t('ai_insights_no_call')].join(' · ');
  parts.push(seconds(g.duration_ms, locale));
  const { input, output, total } = g.usage;
  parts.push(total === null || input === null || output === null
    ? t('ai_insights_no_tokens')
    : t('ai_insights_tokens', { total: count(total, locale), input: count(input, locale), output: count(output, locale) }));
  if (g.model) parts.push(g.model);
  return parts.join(' · ');
}

export function recentMonths(now = new Date()): string[] {
  return Array.from({ length: MONTHS_OFFERED }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  });
}

export const recentYears = (now = new Date()): string[] =>
  Array.from({ length: YEARS_OFFERED }, (_, i) => String(now.getFullYear() - i));

export const monthName = (month: string, locale: string) =>
  new Date(`${month}-15T12:00:00`).toLocaleDateString(locale, { month: 'long', year: 'numeric' });

export function sourceUrl(link: SourceLink, month: string): string {
  const params = new URLSearchParams();
  if (link.byMonth) {
    params.set('year', month.slice(0, 4));
    // A whole year has no month to filter on.
    if (month.length > 4) params.set('month', String(Number(month.slice(5))));
  }
  if (link.category) params.set('category', link.category);
  const query = params.toString();
  return query ? `${link.path}?${query}` : link.path;
}
