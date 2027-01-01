import type { CategorySummary, CategoryTotal, SummaryRow } from './categorySummary.types.js';

/** Days a transfer may take to show up on the other account. */
const TRANSFER_WINDOW_DAYS = 3;
const TRANSFER = 'virement';
const FALLBACK = 'autre';

const categoryOf = (row: SummaryRow) => row.category || FALLBACK;
const dayOf = (row: SummaryRow) => Date.parse(`${String(row.date).slice(0, 10)}T00:00:00Z`) / 86_400_000;
const round = (n: number) => Math.round(n * 100) / 100;

/**
 * Ids of both sides of each transfer between two of the user's accounts: opposite amounts in the same currency,
 * on different accounts, a few days apart at most. One side must be categorized as a transfer; the other may be
 * uncategorized. Needs the rows of every account and date, or a transfer loses its other side to the filter.
 */
export function ownTransferIds(rows: SummaryRow[]): Set<number> {
  const key = (row: SummaryRow) => `${row.account_currency || 'EUR'}|${Math.abs(row.amount).toFixed(8)}`;
  const candidates = rows.filter((row) => row.amount !== 0 && [TRANSFER, FALLBACK].includes(categoryOf(row)));
  const incoming = new Map<string, SummaryRow[]>();
  for (const row of candidates) {
    if (row.amount > 0) incoming.set(key(row), [...(incoming.get(key(row)) ?? []), row]);
  }
  const ids = new Set<number>();
  for (const sent of candidates) {
    if (sent.amount > 0) continue;
    const gap = (row: SummaryRow) => Math.abs(dayOf(row) - dayOf(sent));
    const received = (incoming.get(key(sent)) ?? [])
      .filter((row) => !ids.has(row.id) && row.bank_account_id !== sent.bank_account_id && gap(row) <= TRANSFER_WINDOW_DAYS
        && (categoryOf(row) === TRANSFER || categoryOf(sent) === TRANSFER))
      .sort((a, b) => gap(a) - gap(b))[0];
    if (received) {
      ids.add(sent.id);
      ids.add(received.id);
    }
  }
  return ids;
}

/** The month before, as the `year` and `month` filters expect it. */
export function previousMonth(year: string, month: string): { year: string; month: string } {
  const m = parseInt(month, 10);
  return m === 1 ? { year: String(Number(year) - 1), month: '12' } : { year, month: String(m - 1) };
}

/**
 * Spending and income per category, in EUR. `rows` is everything the user has; `selected` and `previous` pick the
 * rows to count, so that transfers are matched before the filters apply.
 */
export function summarizeCategories(
  rows: SummaryRow[],
  toEur: (amount: number, currency: string) => number,
  selected: (row: SummaryRow) => boolean,
  previous: ((row: SummaryRow) => boolean) | null = null,
): CategorySummary {
  const own = ownTransferIds(rows);
  const eur = (row: SummaryRow) => toEur(row.amount, row.account_currency || 'EUR');

  const totals = (direction: 1 | -1): CategoryTotal[] => {
    const counted = rows.filter((row) => !own.has(row.id) && row.amount * direction > 0);
    const before = new Map<string, number>();
    if (previous) {
      for (const row of counted.filter(previous)) before.set(categoryOf(row), (before.get(categoryOf(row)) ?? 0) + Math.abs(eur(row)));
    }
    const byCategory = new Map<string, CategoryTotal>();
    for (const row of counted.filter(selected)) {
      const category = categoryOf(row);
      const entry = byCategory.get(category)
        ?? { category, color: row.color ?? null, total: 0, count: 0, previous: previous ? round(before.get(category) ?? 0) : null };
      entry.total += Math.abs(eur(row));
      entry.count++;
      byCategory.set(category, entry);
    }
    return [...byCategory.values()].map((entry) => ({ ...entry, total: round(entry.total) })).sort((a, b) => b.total - a.total);
  };

  const sum = (list: CategoryTotal[]) => round(list.reduce((acc, entry) => acc + entry.total, 0));
  const expenses = totals(-1);
  const income = totals(1);
  // One side of a transfer may be outside the filter, so count whichever side moved more.
  const moved = (direction: 1 | -1) => rows.filter((row) => own.has(row.id) && row.amount * direction > 0 && selected(row))
    .reduce((acc, row) => acc + Math.abs(eur(row)), 0);
  return {
    expenses, income, expenses_total: sum(expenses), income_total: sum(income),
    own_transfers: round(Math.max(moved(-1), moved(1))),
  };
}
