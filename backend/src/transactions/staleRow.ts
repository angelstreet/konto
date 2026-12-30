import { canonicalRawLabel, hasHash } from './dedupeBatches.js';
import { labelsMatch } from '../dedupe.js';
import { VOLATILE_HASH_PREFIXES } from './dedupe.constants.js';
import type { QueryDb } from './countable.types.js';

/**
 * The stored row a newly numbered transaction stands for: same account, day and
 * amount, not named by the current payload. An identical label wins over a
 * rewritten one; a legacy row without hash is taken whatever its label.
 */
export async function findStaleRow(
  db: QueryDb,
  accountId: number,
  tx: { day: string; amount: number; label: string },
  payloadHashes: Set<string>,
): Promise<any | undefined> {
  const res = await db.execute({
    sql: `SELECT id, label, tx_hash FROM transactions
          WHERE bank_account_id = ? AND substr(date, 1, 10) = ? AND ABS(amount - ?) < 0.005
            AND duplicate_of IS NULL
          ORDER BY id`,
    args: [accountId, tx.day, tx.amount],
  });
  const stale = (res.rows as any[]).filter((row) => !hasHash(row)
    || (!payloadHashes.has(String(row.tx_hash))
      && VOLATILE_HASH_PREFIXES.some((p) => String(row.tx_hash).startsWith(p))));
  return stale.find((row) => canonicalRawLabel(row.label) === canonicalRawLabel(tx.label))
    ?? stale.find((row) => labelsMatch(row.label, tx.label))
    ?? stale.find((row) => !hasHash(row));
}
