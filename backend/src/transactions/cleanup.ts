import { amountKey, dedupeTransactions, labelsMatch } from '../dedupe.js';
import type { AccountDuplicates } from './cleanup.types.js';
import type { QueryDb } from './countable.types.js';

/** Existing duplicates per account, by the same rule the app reads with. Reads only. */
export async function findDuplicates(db: QueryDb) {
  const rows = (await db.execute({ sql: 'SELECT * FROM transactions ORDER BY id', args: [] })).rows as any[];
  const kept = dedupeTransactions(rows);
  const keptIds = new Set(kept.map((r) => Number(r.id)));
  const chargeKey = (r: any) => `${r.bank_account_id}|${r.date}|${amountKey(r.amount)}`;
  const keptByCharge = new Map<string, any[]>();
  for (const row of kept) {
    const key = chargeKey(row);
    keptByCharge.set(key, [...(keptByCharge.get(key) ?? []), row]);
  }

  const accounts = new Map<number, AccountDuplicates>();
  for (const row of rows) {
    if (row.duplicate_of != null || keptIds.has(Number(row.id))) continue;
    const candidates = keptByCharge.get(chargeKey(row))!;
    const target = candidates.find((c) => labelsMatch(c.label, row.label)) ?? candidates[0];
    const bankAccountId = Number(row.bank_account_id);
    if (!accounts.has(bankAccountId)) accounts.set(bankAccountId, { bankAccountId, pairs: [] });
    accounts.get(bankAccountId)!.pairs.push({ duplicateId: Number(row.id), keptId: Number(target.id) });
  }
  return { accounts: [...accounts.values()].sort((a, b) => a.bankAccountId - b.bankAccountId), kept };
}

/**
 * Sets `duplicate_of` on every duplicate and copies user edits to the row that
 * stays. Nothing is deleted: `UPDATE transactions SET duplicate_of = NULL` undoes it.
 */
export async function markDuplicates(db: QueryDb): Promise<AccountDuplicates[]> {
  try {
    await db.execute({ sql: 'SELECT duplicate_of FROM transactions LIMIT 1', args: [] });
  } catch {
    await db.execute({ sql: 'ALTER TABLE transactions ADD COLUMN duplicate_of INTEGER', args: [] });
  }
  const tagged = await db.execute({ sql: 'SELECT 1 FROM transaction_tag_links LIMIT 1', args: [] })
    .then((res) => res.rows.length > 0, () => false);
  const { accounts, kept } = await findDuplicates(db);
  const keptById = new Map(kept.map((r: any) => [Number(r.id), r]));
  for (const { pairs } of accounts) {
    for (const { duplicateId, keptId } of pairs) {
      const row = keptById.get(keptId) as any;
      await db.execute({
        sql: `UPDATE transactions SET category_override = COALESCE(category_override, ?),
                asset_id = COALESCE(asset_id, ?) WHERE id = ?`,
        args: [row.category_override ?? null, row.asset_id ?? null, keptId],
      });
      if (tagged) {
        await db.execute({
          sql: `INSERT OR IGNORE INTO transaction_tag_links (transaction_id, tag_id, state)
                SELECT ?, tag_id, state FROM transaction_tag_links WHERE transaction_id = ?`,
          args: [keptId, duplicateId],
        });
      }
      await db.execute({ sql: 'UPDATE transactions SET duplicate_of = ? WHERE id = ?', args: [keptId, duplicateId] });
    }
  }
  return accounts;
}
