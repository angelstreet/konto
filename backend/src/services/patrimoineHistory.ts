import { MAX_PLAUSIBLE_EUR } from './snapshots.js';

export interface ScopedHistoryFilter {
  userId: number;
  fromDate: string;
  /** Loans are left out unless net. */
  net: boolean;
  usage?: string;
  companyId?: string;
  excludeCrypto?: boolean;
}

/**
 * Daily patrimoine for part of the holdings (Perso, Pro, one company, or
 * everything but crypto), with the same filters as /api/dashboard.
 *
 * patrimoine_snapshots only has whole-user category totals, so this sums
 * holding_snapshots instead. Snapshots do not record a scope: a holding follows
 * the scope it has today, and one that was deleted or hidden is left out, as is
 * an account of a type the page total does not count.
 */
export function scopedHistoryQuery(f: ScopedHistoryFilter): { sql: string; args: (string | number)[] } {
  const where: string[] = ['h.user_id = ?', 'h.date >= ?', "(a.id IS NOT NULL OR b.type IN ('checking', 'savings', 'investment', 'loan'))"];
  const args: (string | number)[] = [f.userId, f.fromDate];

  if (f.usage === 'personal' || f.usage === 'professional') {
    where.push('COALESCE(b.usage, a.usage) = ?');
    args.push(f.usage);
  } else if (f.companyId) {
    where.push('COALESCE(b.company_id, a.company_id) = ?');
    args.push(Number(f.companyId));
  }
  if (!f.net) where.push("COALESCE(b.type, '') != 'loan'");
  if (f.excludeCrypto) where.push("NOT (COALESCE(b.type, '') = 'investment' AND COALESCE(b.subtype, '') = 'crypto')");

  // A day with a corrupted value is left out whole, as in the unscoped history.
  args.push(MAX_PLAUSIBLE_EUR);
  return {
    sql: `SELECT h.date AS date, SUM(h.value) AS value
          FROM holding_snapshots h
          LEFT JOIN bank_accounts b ON h.kind = 'account' AND b.id = h.ref_id AND b.user_id = h.user_id AND b.hidden = 0
          LEFT JOIN assets a ON h.kind = 'asset' AND a.id = h.ref_id AND a.user_id = h.user_id
          WHERE ${where.join(' AND ')}
          GROUP BY h.date
          HAVING MAX(ABS(h.value)) < ?
          ORDER BY h.date`,
    args,
  };
}
