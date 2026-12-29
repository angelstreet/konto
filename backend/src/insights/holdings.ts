import { MAX_PLAUSIBLE_EUR } from '../services/snapshots.js';
import { NET_WORTH_ACCOUNT_TYPES, SNAPSHOT_MAX_AGE_DAYS } from './constants.js';
import { addDays } from './periods.js';
import { accountInScope, assetInScope } from './scope.js';
import type { AccountRow, AssetRow, InsightScope, SnapshotRow } from './types.js';

/** Which snapshot rows count towards a figure. */
export function holdingFilter(scope: InsightScope, accounts: AccountRow[], assets: AssetRow[], only?: 'investment') {
  const accountIds = new Set(accounts
    .filter((a) => !a.hidden && accountInScope(a, scope) && (only ? a.type === only : NET_WORTH_ACCOUNT_TYPES.has(a.type)))
    .map((a) => a.id));
  const assetIds = new Set(only ? [] : assets.filter((a) => assetInScope(a, scope)).map((a) => a.id));
  return (row: SnapshotRow) => (row.kind === 'asset' ? assetIds : accountIds).has(row.ref_id);
}

/**
 * The total on the last day with a snapshot at or before `date`, or null when
 * there is none recent enough. A day holding a corrupted value is skipped.
 */
export function valueAt(rows: SnapshotRow[], date: string, keep: (row: SnapshotRow) => boolean): { date: string; value: number } | null {
  const oldest = addDays(date, -SNAPSHOT_MAX_AGE_DAYS);
  const corrupt = new Set(rows.filter((r) => Math.abs(r.value) >= MAX_PLAUSIBLE_EUR).map((r) => r.date));
  const usable = rows.filter((r) => r.date <= date && r.date >= oldest && !corrupt.has(r.date) && keep(r));
  if (!usable.length) return null;
  const last = usable.reduce((max, r) => (r.date > max ? r.date : max), '');
  return { date: last, value: usable.filter((r) => r.date === last).reduce((sum, r) => sum + r.value, 0) };
}
