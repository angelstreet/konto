import { normalizeLabel } from './normalizer.js';
import { dedupeTransactions } from './dedupe.js';
import { classifyTransaction } from './categorizer.js';

export type Cadence = 'monthly' | 'quarterly' | 'semiannual' | 'annual';

export interface RecurringInputTx {
  id?: number | string;
  bank_account_id: number;
  date: string;
  amount: number;
  label?: string | null;
  category?: string | null;
  usage?: string | null;
  counterparty_key?: string | null;
  tx_hash?: string | null;
  category_override?: string | null;
  asset_id?: number | null;
}

export interface DetectedRecurringSeries {
  counterpartyKey: string;
  key: string;
  subKey: string | null;
  display: string;
  bank_account_id: number;
  usage: string;
  cadence: Cadence;
  expected_amount: number;
  amount_varies: boolean;
  first_seen: string;
  last_seen: string;
  next_expected: string;
  missed: boolean;
  occurrences: number;
  category: string;
  sample_label: string;
}

export const CADENCE_RANGES: Record<Cadence, { min: number; max: number; months: number; periodsPerYear: number }> = {
  monthly: { min: 25, max: 36, months: 1, periodsPerYear: 12 },
  quarterly: { min: 80, max: 100, months: 3, periodsPerYear: 4 },
  semiannual: { min: 170, max: 195, months: 6, periodsPerYear: 2 },
  annual: { min: 340, max: 390, months: 12, periodsPerYear: 1 },
};

const CADENCE_ORDER: Cadence[] = ['monthly', 'quarterly', 'semiannual', 'annual'];

function dayString(date: string): string {
  return String(date || '').slice(0, 10);
}

function toUtcDate(date: string): Date {
  return new Date(`${dayString(date)}T00:00:00Z`);
}

function diffDays(a: string, b: string): number {
  return Math.round((toUtcDate(b).getTime() - toUtcDate(a).getTime()) / 86400000);
}

export function addMonths(date: string, months: number): string {
  const d = toUtcDate(date);
  const day = d.getUTCDate();
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1));
  const daysInMonth = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, daysInMonth));
  return target.toISOString().slice(0, 10);
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function pickCadence(intervals: number[], occurrences: number): Cadence | null {
  if (intervals.length === 0) return null;
  const med = median(intervals);
  for (const cadence of CADENCE_ORDER) {
    const range = CADENCE_RANGES[cadence];
    if (med < range.min || med > range.max) continue;
    if (cadence === 'annual') {
      if (occurrences < 2) continue;
    } else if (occurrences < 3) {
      continue;
    }
    const inRange = intervals.filter((d) => d >= range.min && d <= range.max).length;
    if (inRange / intervals.length >= 0.6) return cadence;
  }
  return null;
}

function amountsVary(amounts: number[]): boolean {
  if (amounts.length < 2) return false;
  const avg = amounts.reduce((s, a) => s + a, 0) / amounts.length;
  const spread = Math.max(...amounts) - Math.min(...amounts);
  return spread > Math.max(avg * 0.05, 1);
}

export interface DetectRecurringOptions {
  /** ISO date (YYYY-MM-DD) used to decide whether next_expected is missed. */
  today?: string;
}

/**
 * Detect recurring bills/subscriptions from debits. Groups by normalized
 * counterparty (including contract sub-key) and bank account.
 * - >= 3 occurrences, or >= 2 for annual cadences
 * - monthly 25-36d, quarterly 80-100d, semiannual 170-195d, annual 340-390d
 */
export function detectRecurring(
  transactions: RecurringInputTx[],
  options: DetectRecurringOptions = {},
): DetectedRecurringSeries[] {
  const today = options.today || new Date().toISOString().slice(0, 10);

  const debits = transactions
    .filter((tx) => Number(tx.amount) < 0 && tx.date)
    .map((tx, index) => ({
      ...tx,
      id: tx.id ?? `row_${index}`,
      date: dayString(tx.date),
      amount: Number(tx.amount),
      tx_hash: tx.tx_hash ?? null,
    }));

  const deduped = dedupeTransactions(debits);

  const groups = new Map<string, RecurringInputTx[]>();
  for (const tx of deduped) {
    const norm = normalizeLabel(tx.label || '');
    const ck = tx.counterparty_key || norm.counterpartyKey;
    const groupKey = `${tx.bank_account_id}|${ck}`;
    if (!groups.has(groupKey)) groups.set(groupKey, []);
    groups.get(groupKey)!.push(tx);
  }

  const series: DetectedRecurringSeries[] = [];
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const sorted = [...group].sort((a, b) => a.date.localeCompare(b.date));
    const dates = sorted.map((t) => dayString(t.date));
    const intervals: number[] = [];
    for (let i = 1; i < dates.length; i++) intervals.push(diffDays(dates[i - 1], dates[i]));
    const cadence = pickCadence(intervals, sorted.length);
    if (!cadence) continue;

    const amounts = sorted.map((t) => Math.abs(Number(t.amount)));
    const avg = amounts.reduce((s, a) => s + a, 0) / amounts.length;
    const expected_amount = Math.round(avg * 100) / 100;
    const varies = amountsVary(amounts);
    const last_seen = dates[dates.length - 1];
    const first_seen = dates[0];
    const range = CADENCE_RANGES[cadence];
    const next_expected = addMonths(last_seen, range.months);
    const sample = sorted[sorted.length - 1];
    const norm = normalizeLabel(sample.label || '');
    const ck = sample.counterparty_key || norm.counterpartyKey;

    series.push({
      counterpartyKey: ck,
      key: norm.key,
      subKey: norm.subKey,
      display: norm.display,
      bank_account_id: Number(sample.bank_account_id),
      usage: sample.usage || 'personal',
      cadence,
      expected_amount,
      amount_varies: varies,
      first_seen,
      last_seen,
      next_expected,
      missed: next_expected < today,
      occurrences: sorted.length,
      category: sample.category || classifyTransaction(sample.label || '').category,
      sample_label: sample.label || '',
    });
  }

  return series.sort((a, b) => b.expected_amount - a.expected_amount);
}

export function cadenceMonthlyAmount(expectedAmount: number, cadence: Cadence): number {
  return Math.round((expectedAmount * CADENCE_RANGES[cadence].periodsPerYear / 12) * 100) / 100;
}

export function cadenceYearlyAmount(expectedAmount: number, cadence: Cadence): number {
  return Math.round(expectedAmount * CADENCE_RANGES[cadence].periodsPerYear * 100) / 100;
}
