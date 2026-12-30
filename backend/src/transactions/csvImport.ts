import { dedupeTransactions } from '../dedupe.js';
import { counterpartyKey } from '../normalizer.js';
import type { QueryDb } from './countable.types.js';
import type { CsvRow } from './csvImport.types.js';

const cents = (amount: unknown) => Math.round(Number(amount) * 100) / 100;
const chargeKey = (date: unknown, amount: unknown) => `${String(date).slice(0, 10)}|${cents(amount)}`;

/**
 * Inserts the rows of one CSV file. A day and amount already stored N times
 * absorbs N rows of the file; the copies beyond that are real charges.
 */
export async function importCsvRows(db: QueryDb, accountId: number, rows: CsvRow[], batchId: string) {
  const existing = await db.execute({ sql: 'SELECT * FROM transactions WHERE bank_account_id = ?', args: [accountId] });
  const stored = new Map<string, number>();
  for (const row of dedupeTransactions(existing.rows as any[])) {
    const key = chargeKey(row.date, row.amount);
    stored.set(key, (stored.get(key) || 0) + 1);
  }

  const seen = new Map<string, number>();
  let imported = 0;
  let skipped = 0;
  for (const row of rows) {
    const amount = cents(row.amount);
    const key = chargeKey(row.date, amount);
    const copy = (seen.get(key) || 0) + 1;
    seen.set(key, copy);
    if (copy <= (stored.get(key) || 0)) {
      skipped++;
      continue;
    }
    const label = row.label || '';
    const suffix = copy > 1 ? `_${copy}` : '';
    const txHash = `${batchId}_${row.date}_${amount}_${label.slice(0, 30).replace(/[^a-zA-Z0-9]/g, '')}${suffix}`;
    await db.execute({
      sql: `INSERT INTO transactions (bank_account_id, date, amount, label, category, tx_hash, counterparty_key, sync_batch, extra_copy)
            VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?)
            ON CONFLICT(bank_account_id, tx_hash) DO NOTHING`,
      args: [accountId, row.date, amount, label, txHash, counterpartyKey(label), batchId, stored.has(key) ? 1 : 0],
    });
    imported++;
  }
  return { imported, skipped };
}
