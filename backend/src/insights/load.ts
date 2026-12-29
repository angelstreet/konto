/** Reads what the figures need. Every query is scoped to the user. */
import db from '../db.js';
import { ensureSystemRules, fetchClassifiedTransactions } from '../classificationService.js';
import { accountBalanceEur } from '../money.js';
import { getFiatEurRates } from '../shared.js';
import { HISTORY_MONTHS, SNAPSHOT_MAX_AGE_DAYS } from './constants.js';
import type { FigureInput } from './figures.js';
import { addDays, shiftMonth } from './periods.js';
import { dismissedIds } from './store.js';
import type { AccountRow, AssetRow, InsightScope, Periods, SnapshotRow, TxRow } from './types.js';

async function rows<T>(sql: string, args: (string | number)[]): Promise<T[]> {
  return (await db.execute({ sql, args })).rows as unknown as T[];
}

export async function loadFigureInput(userId: number, scope: InsightScope, periods: Periods, today: string): Promise<FigureInput> {
  const month = periods.current.from.slice(0, 7);
  const history = `${shiftMonth(month, -HISTORY_MONTHS)}-01`;
  const from = history < periods.previous.from ? history : periods.previous.from;
  await ensureSystemRules(userId);
  const [accounts, assets, transactions, snapshots, unmatched, dismissed, rates] = await Promise.all([
    rows<AccountRow>('SELECT id, type, usage, company_id, currency, provider, last_sync, sca_required, hidden FROM bank_accounts WHERE user_id = ?', [userId]),
    rows<AssetRow>('SELECT id, type, usage, company_id, property_usage FROM assets WHERE user_id = ?', [userId]),
    fetchClassifiedTransactions(userId, { from, to: periods.current.to }),
    rows<SnapshotRow>('SELECT date, kind, ref_id, value FROM holding_snapshots WHERE user_id = ? AND ((date >= ? AND date <= ?) OR (date >= ? AND date <= ?))',
      [userId, ...[periods.previous.to, periods.current.to].flatMap((end) => [addDays(end, -SNAPSHOT_MAX_AGE_DAYS), end])]),
    rows<{ asset_id: number }>(`SELECT asset_id FROM smoobu_bookings WHERE user_id = ? AND matched = 0
      AND channel IN ('AIRBNB', 'BOOKING') AND departure >= ? AND departure <= ?`, [userId, periods.current.from, periods.current.to]),
    dismissedIds(userId),
    getFiatEurRates(),
  ]);
  return {
    scope, periods, today, accounts, assets,
    transactions: transactions as TxRow[],
    snapshots,
    unmatchedBookingAssets: unmatched.map((r) => Number(r.asset_id)),
    dismissed,
    toEur: (amount, currency) => accountBalanceEur({ currency, balance: amount }, {}, rates),
  };
}

/** Tenant names, so that redaction can hide them. */
export async function loadPrivateNames(userId: number): Promise<string[]> {
  const names = await rows<{ tenant_name: string }>('SELECT DISTINCT tenant_name FROM assets WHERE user_id = ? AND tenant_name IS NOT NULL', [userId]);
  return names.map((r) => String(r.tenant_name));
}
