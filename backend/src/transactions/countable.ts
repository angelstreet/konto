import { dedupeTransactions } from '../dedupe.js';
import type { QueryDb } from './countable.types.js';
import { isPending, todayIso } from './pending.js';

const OWNED = 'FROM transactions t JOIN bank_accounts ba ON ba.id = t.bank_account_id WHERE (? IS NULL OR ba.user_id = ?)';

/** Ids of rows that repeat another one. `userId` null means every user. */
export async function loadDuplicateIds(db: QueryDb, userId: number | null): Promise<number[]> {
  const res = await db.execute({
    sql: `SELECT t.* ${OWNED} AND (t.bank_account_id, t.date, t.amount) IN (
            SELECT bank_account_id, date, amount FROM transactions
            GROUP BY bank_account_id, date, amount HAVING COUNT(*) > 1)
          ORDER BY t.id`,
    args: [userId, userId],
  });
  const rows = res.rows as any[];
  const kept = new Set(dedupeTransactions(rows).map((r: any) => Number(r.id)));
  return rows.map((r) => Number(r.id)).filter((id) => !kept.has(id));
}

async function loadPendingIds(db: QueryDb, userId: number | null): Promise<number[]> {
  const today = todayIso();
  const res = await db.execute({
    sql: `SELECT t.* ${OWNED} AND (substr(t.date, 1, 10) > ? OR t.coming = 1)`,
    args: [userId, userId, today],
  });
  return (res.rows as any[]).filter((r) => isPending(r, today)).map((r) => Number(r.id));
}

function excludeIds(ids: number[], column: string): string {
  const safe = ids.filter(Number.isInteger);
  return safe.length ? ` AND ${column} NOT IN (${safe.join(',')})` : '';
}

/** SQL condition keeping only the rows that totals and charts may count. */
export async function countableClause(db: QueryDb, userId: number | null, column = 't.id'): Promise<string> {
  const [duplicates, pending] = await Promise.all([loadDuplicateIds(db, userId), loadPendingIds(db, userId)]);
  return excludeIds([...new Set([...duplicates, ...pending])], column);
}

/** SQL condition dropping duplicates only, for lists that still show pending rows. */
export async function uniqueClause(db: QueryDb, userId: number | null, column = 't.id'): Promise<string> {
  return excludeIds(await loadDuplicateIds(db, userId), column);
}
