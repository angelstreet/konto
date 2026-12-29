import { STABLE_RATIO, STALE_SYNC_DAYS, SYNCED_PROVIDERS, RENTED_USAGES } from './constants.js';
import { holdingFilter, valueAt } from './holdings.js';
import { addDays } from './periods.js';
import { accountInScope, assetInScope } from './scope.js';
import { cashRows, expenses, inPeriod, rentCredits, removeOwnTransfers, unusualExpenses } from './transactions.js';
import type { AccountRow, AssetRow, Figures, InsightScope, Metric, Periods, SnapshotRow, TxRow } from './types.js';

export interface FigureInput {
  scope: InsightScope;
  periods: Periods;
  today: string;
  accounts: AccountRow[];
  assets: AssetRow[];
  /** Every account's transactions, duplicates already removed. */
  transactions: TxRow[];
  snapshots: SnapshotRow[];
  dismissed: Set<number>;
  unmatchedBookingAssets: number[];
  toEur: (amount: number, currency: string) => number;
}

const cents = (n: number) => Math.round(n * 100) / 100;

export function metric(current: number, previous: number): Metric {
  const change = cents(current - previous);
  const stable = Math.abs(change) <= Math.abs(previous) * STABLE_RATIO;
  return {
    current: cents(current),
    previous: cents(previous),
    change,
    percent: previous ? Math.round((change / Math.abs(previous)) * 1000) / 10 : null,
    direction: stable ? 'stable' : change > 0 ? 'up' : 'down',
  };
}

function snapshotMetric(input: FigureInput, only?: 'investment'): Metric | null {
  const keep = holdingFilter(input.scope, input.accounts, input.assets, only);
  const current = valueAt(input.snapshots, input.periods.current.to, keep);
  const previous = valueAt(input.snapshots, input.periods.previous.to, keep);
  // The same snapshot on both sides says nothing about a change.
  if (!current || !previous || current.date === previous.date) return null;
  return metric(current.value, previous.value);
}

function flowMetric(current: TxRow[], previous: TxRow[]): Metric | null {
  const total = (rows: TxRow[]) => rows.reduce((sum, t) => sum + Math.abs(t.amount), 0);
  return current.length || previous.length ? metric(total(current), total(previous)) : null;
}

export function computeFigures(input: FigureInput): Figures {
  const { scope, periods, accounts, assets } = input;
  const inScope = accounts.filter((a) => accountInScope(a, scope));
  // Transfers are matched across all accounts before the scope is applied.
  const rows = cashRows(removeOwnTransfers(input.transactions, accounts), inScope, input.toEur);
  const current = rows.filter((t) => inPeriod(t, periods.current));
  const previous = rows.filter((t) => inPeriod(t, periods.previous));
  const history = rows.filter((t) => t.date < periods.current.from);
  const rented = new Set(assets.filter((a) => RENTED_USAGES.has(a.property_usage || '')).map((a) => a.id));
  const assetIds = new Set(assets.filter((a) => assetInScope(a, scope)).map((a) => a.id));
  const staleBefore = addDays(input.today, -STALE_SYNC_DAYS);

  return {
    net_worth: snapshotMetric(input),
    spending: flowMetric(expenses(current), expenses(previous)),
    rental: flowMetric(rentCredits(current, rented), rentCredits(previous, rented)),
    portfolio: snapshotMetric(input, 'investment'),
    unusual: unusualExpenses(current, history, input.dismissed),
    warnings: {
      stale_accounts: inScope.filter((a) => !a.hidden && SYNCED_PROVIDERS.has(a.provider || '')
        && (a.sca_required || !a.last_sync || a.last_sync.slice(0, 10) < staleBefore)).length,
      unmatched_bookings: input.unmatchedBookingAssets.filter((id) => assetIds.has(id)).length,
    },
  };
}
