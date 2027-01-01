import type { CategorySummary, CategoryTotal, SummaryRow } from './categorySummary.types.js';

const categoryOf = (row: SummaryRow) => row.category || 'autre';
const round = (n: number) => Math.round(n * 100) / 100;

/** The month before, as the `year` and `month` filters expect it. */
export function previousMonth(year: string, month: string): { year: string; month: string } {
  const m = parseInt(month, 10);
  return m === 1 ? { year: String(Number(year) - 1), month: '12' } : { year, month: String(m - 1) };
}

/**
 * Spending and income per category, in EUR, of the rows the filters keep. `own` holds the ids of transfers between
 * the user's accounts (see `ownTransferIds`), matched over every account and date: a filter can hide one side.
 */
export function summarizeCategories(
  rows: SummaryRow[],
  previousRows: SummaryRow[] | null,
  own: Set<number>,
  toEur: (amount: number, currency: string) => number,
): CategorySummary {
  const eur = (row: SummaryRow) => Math.abs(toEur(row.amount, row.account_currency || 'EUR'));
  const side = (list: SummaryRow[], direction: 1 | -1, transfers = false) =>
    list.filter((row) => own.has(row.id) === transfers && row.amount * direction > 0);

  const totals = (direction: 1 | -1): CategoryTotal[] => {
    const before = new Map<string, number>();
    for (const row of side(previousRows ?? [], direction)) before.set(categoryOf(row), (before.get(categoryOf(row)) ?? 0) + eur(row));
    const byCategory = new Map<string, CategoryTotal>();
    for (const row of side(rows, direction)) {
      const category = categoryOf(row);
      const entry = byCategory.get(category)
        ?? { category, color: row.color ?? null, total: 0, count: 0, previous: previousRows ? round(before.get(category) ?? 0) : null };
      entry.total += eur(row);
      entry.count++;
      byCategory.set(category, entry);
    }
    return [...byCategory.values()].map((entry) => ({ ...entry, total: round(entry.total) })).sort((a, b) => b.total - a.total);
  };

  const sum = (list: CategoryTotal[]) => round(list.reduce((acc, entry) => acc + entry.total, 0));
  const moved = (direction: 1 | -1) => side(rows, direction, true).reduce((acc, row) => acc + eur(row), 0);
  const expenses = totals(-1);
  const income = totals(1);
  return {
    expenses, income, expenses_total: sum(expenses), income_total: sum(income),
    // One side of a transfer may be outside the filter, so count whichever side moved more.
    own_transfers: round(Math.max(moved(-1), moved(1))),
  };
}
