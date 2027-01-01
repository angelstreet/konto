import {
  NOT_SPENDING, RENT_CATEGORIES,
  UNUSUAL_MAX, UNUSUAL_MIN_EXCESS, UNUSUAL_MIN_SAMPLES, UNUSUAL_RATIO,
} from './constants.js';
import { isCashAccount, ownTransferIds } from '../transactions/ownTransfers.js';
import type { AccountRow, Period, TxRow, UnusualExpense } from './types.js';

/** `rows` without the transfers between the user's own accounts. */
export function removeOwnTransfers(rows: TxRow[], accounts: AccountRow[]): TxRow[] {
  const own = ownTransferIds(rows, accounts);
  return rows.filter((t) => !own.has(t.id));
}

export const inPeriod = (t: { date: string }, p: Period) => t.date.slice(0, 10) >= p.from && t.date.slice(0, 10) <= p.to;

/** Rows on the current and savings accounts given, amounts turned into euros. */
export function cashRows(rows: TxRow[], accounts: AccountRow[], toEur: (amount: number, currency: string) => number): TxRow[] {
  const byId = new Map(accounts.filter(isCashAccount).map((a) => [a.id, a]));
  return rows.flatMap((t) => {
    const account = byId.get(t.bank_account_id);
    return account ? [{ ...t, amount: toEur(t.amount, account.currency || 'EUR') }] : [];
  });
}

export const expenses = (rows: TxRow[]) => rows.filter((t) => t.amount < 0 && !NOT_SPENDING.has(t.category));

/** Rent received: rent and short-let payouts, and any credit linked to a rented property. */
export const rentCredits = (rows: TxRow[], rentedAssets: Set<number>) =>
  rows.filter((t) => t.amount > 0 && (RENT_CATEGORIES.has(t.category) || (t.asset_id != null && rentedAssets.has(t.asset_id))));

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** Expenses of the period well above what their category usually costs. */
export function unusualExpenses(period: TxRow[], history: TxRow[], dismissed: Set<number>): UnusualExpense[] {
  const usual = new Map<string, number[]>();
  for (const t of expenses(history)) {
    if (!usual.has(t.category)) usual.set(t.category, []);
    usual.get(t.category)!.push(-t.amount);
  }
  return expenses(period)
    .flatMap((t) => {
      const samples = usual.get(t.category) ?? [];
      if (dismissed.has(t.id) || samples.length < UNUSUAL_MIN_SAMPLES) return [];
      const typical = median(samples);
      const amount = -t.amount;
      if (amount < typical * UNUSUAL_RATIO || amount - typical < UNUSUAL_MIN_EXCESS) return [];
      return [{ transaction_id: t.id, date: t.date.slice(0, 10), amount, category: t.category, label: t.label || '', usual: typical }];
    })
    .sort((a, b) => b.amount - a.amount)
    .slice(0, UNUSUAL_MAX);
}
