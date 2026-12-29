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

export interface AssetClassFilter {
  userId: number;
  assetClass: 'crypto' | 'funds';
  usage?: string;
  companyId?: string;
}

/** The accounts the Crypto or Actions & Fonds page shows: same scope rules as /api/bank/accounts. */
function assetClassAccounts(f: AssetClassFilter): { where: string; args: (string | number)[] } {
  const where = [
    'b.user_id = ?', 'b.hidden = 0', "b.type = 'investment'",
    `COALESCE(b.subtype, '') ${f.assetClass === 'crypto' ? '=' : '!='} 'crypto'`,
  ];
  const args: (string | number)[] = [f.userId];
  if (f.usage === 'personal') where.push("(b.usage = 'personal' OR b.usage IS NULL) AND b.company_id IS NULL");
  else if (f.usage === 'professional') where.push("(b.usage = 'professional' OR b.company_id IS NOT NULL)");
  else if (f.companyId) {
    where.push('b.company_id = ?');
    args.push(Number(f.companyId));
  }
  return { where: where.join(' AND '), args };
}

const ACCOUNT_SNAPSHOTS = "h.user_id = b.user_id AND h.kind = 'account' AND h.ref_id = b.id";

/** Daily value of the crypto wallets, or of the other investment accounts. */
export function assetClassHistoryQuery(f: AssetClassFilter & { fromDate: string }): { sql: string; args: (string | number)[] } {
  const { where, args } = assetClassAccounts(f);
  return {
    sql: `SELECT h.date AS date, SUM(h.value) AS value
          FROM bank_accounts b JOIN holding_snapshots h ON ${ACCOUNT_SNAPSHOTS}
          WHERE ${where} AND h.date >= ?
          GROUP BY h.date
          HAVING MAX(ABS(h.value)) < ?
          ORDER BY h.date`,
    args: [...args, f.fromDate, MAX_PLAUSIBLE_EUR],
  };
}

/**
 * First day on which all of these accounts were followed: before it, a newly
 * connected account would look like a gain. One without a snapshot yet counts
 * from today. An exchange has one account per coin, so it is followed since its
 * first coin: a coin added later is a purchase, not a new connection.
 */
export function assetClassBaselineQuery(f: AssetClassFilter & { today: string }): { sql: string; args: (string | number)[] } {
  const { where, args } = assetClassAccounts(f);
  return {
    sql: `SELECT MAX(first) AS baseline FROM (
            SELECT COALESCE(MIN(h.date), ?) AS first
            FROM bank_accounts b LEFT JOIN holding_snapshots h ON ${ACCOUNT_SNAPSHOTS}
            WHERE ${where} AND COALESCE(b.balance, 0) != 0
            GROUP BY CASE WHEN b.provider IN ('coinbase', 'binance') THEN b.provider ELSE 'account:' || b.id END)`,
    args: [f.today, ...args],
  };
}
