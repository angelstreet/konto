import type { TransferRow } from './ownTransfers.types.js';

/** Accounts whose debits and credits count as spending and income. */
const CASH_ACCOUNT_TYPES = new Set(['checking', 'savings']);
const TRANSFER_LABEL = /(?<![\p{L}])(VIR|VIRT|VIREMENT|VRT|TRANSFERT|TRANSFER)(?![\p{L}])/iu;
const TRANSFER_MAX_DAYS = 3;

/** Current and savings accounts on show: the ones whose rows are spending and income. */
export const isCashAccount = (a: { type: string; hidden: number | null }) => CASH_ACCOUNT_TYPES.has(a.type) && !a.hidden;

const dayNumber = (date: string) => Math.floor(Date.parse(`${date.slice(0, 10)}T00:00:00Z`) / 86_400_000);
const looksLikeTransfer = (t: TransferRow) => t.category === 'virement' || TRANSFER_LABEL.test(t.label || '');

/**
 * Ids of both sides of each transfer between two of the user's accounts: the same
 * amount and currency, a few days apart at most, both labelled as a transfer.
 * `rows` must hold every account of the user, whatever the scope asked for.
 */
export function ownTransferIds(rows: TransferRow[], accounts: { id: number; currency: string | null }[]): Set<number> {
  const currency = new Map(accounts.map((a) => [a.id, a.currency || 'EUR']));
  const key = (t: TransferRow) => `${currency.get(t.bank_account_id)}|${Math.abs(t.amount).toFixed(8)}`;
  const credits = new Map<string, TransferRow[]>();
  for (const t of rows) {
    if (t.amount <= 0 || !looksLikeTransfer(t)) continue;
    if (!credits.has(key(t))) credits.set(key(t), []);
    credits.get(key(t))!.push(t);
  }
  const removed = new Set<number>();
  const debits = rows.filter((t) => t.amount < 0 && looksLikeTransfer(t)).sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
  for (const debit of debits) {
    let best: TransferRow | null = null;
    let gap = TRANSFER_MAX_DAYS + 1;
    for (const credit of credits.get(key(debit)) ?? []) {
      if (removed.has(credit.id) || credit.bank_account_id === debit.bank_account_id) continue;
      const days = Math.abs(dayNumber(credit.date) - dayNumber(debit.date));
      if (days < gap) { best = credit; gap = days; }
    }
    if (best) removed.add(debit.id).add(best.id);
  }
  return removed;
}
