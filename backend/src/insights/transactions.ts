import {
  CASH_ACCOUNT_TYPES, NOT_SPENDING, RENT_CATEGORIES, TRANSFER_LABEL, TRANSFER_MAX_DAYS,
  UNUSUAL_MAX, UNUSUAL_MIN_EXCESS, UNUSUAL_MIN_SAMPLES, UNUSUAL_RATIO,
} from './constants.js';
import type { AccountRow, Period, TxRow, UnusualExpense } from './types.js';

const dayNumber = (date: string) => Math.floor(Date.parse(`${date.slice(0, 10)}T00:00:00Z`) / 86_400_000);
const looksLikeTransfer = (t: TxRow) => t.category === 'virement' || TRANSFER_LABEL.test(t.label || '');

/**
 * Drops both sides of a transfer between two of the user's accounts: the same
 * amount and currency, a few days apart at most, both labelled as a transfer.
 * `rows` must hold every account of the user, whatever the scope asked for.
 */
export function removeOwnTransfers(rows: TxRow[], accounts: AccountRow[]): TxRow[] {
  const currency = new Map(accounts.map((a) => [a.id, a.currency || 'EUR']));
  const key = (t: TxRow) => `${currency.get(t.bank_account_id)}|${Math.round(Math.abs(t.amount) * 100)}`;
  const credits = new Map<string, TxRow[]>();
  for (const t of rows) {
    if (t.amount <= 0 || !looksLikeTransfer(t)) continue;
    if (!credits.has(key(t))) credits.set(key(t), []);
    credits.get(key(t))!.push(t);
  }
  const removed = new Set<number>();
  const debits = rows.filter((t) => t.amount < 0 && looksLikeTransfer(t)).sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
  for (const debit of debits) {
    let best: TxRow | null = null;
    let gap = TRANSFER_MAX_DAYS + 1;
    for (const credit of credits.get(key(debit)) ?? []) {
      if (removed.has(credit.id) || credit.bank_account_id === debit.bank_account_id) continue;
      const days = Math.abs(dayNumber(credit.date) - dayNumber(debit.date));
      if (days < gap) { best = credit; gap = days; }
    }
    if (best) removed.add(debit.id).add(best.id);
  }
  return rows.filter((t) => !removed.has(t.id));
}

export const inPeriod = (t: { date: string }, p: Period) => t.date.slice(0, 10) >= p.from && t.date.slice(0, 10) <= p.to;

/** Rows on the current and savings accounts given, amounts turned into euros. */
export function cashRows(rows: TxRow[], accounts: AccountRow[], toEur: (amount: number, currency: string) => number): TxRow[] {
  const byId = new Map(accounts.filter((a) => CASH_ACCOUNT_TYPES.has(a.type) && !a.hidden).map((a) => [a.id, a]));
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
