import { createHash, randomUUID } from 'crypto';
import { counterpartyKey } from './normalizer.js';
import { labelsMatch, richerLabel } from './dedupe.js';
import { findStaleRow } from './transactions/staleRow.js';

export interface PowensSyncDb {
  execute(stmt: any): Promise<{ rows: any[] }>;
}

export interface PowensSyncResult {
  processed: number;
  reconciled: number;
}

function sha256(data: string): string {
  return createHash('sha256').update(data).digest('hex');
}

/** Deterministic tx_hash for Powens rows: provider id when present, else a stable hash of account/date/amount/label. */
export function powensTxHash(accountId: number, tx: any): string {
  if (tx.id !== undefined && tx.id !== null && String(tx.id).trim() !== '') {
    return `powens_${tx.id}`;
  }
  const label = (tx.original_wording || tx.wording || '').trim();
  const date = String(tx.date || tx.rdate || '').slice(0, 10);
  const value = Number(tx.value ?? tx.amount ?? 0).toFixed(2);
  return `powens_f_${sha256(`${accountId}|${date}|${value}|${label}`).slice(0, 24)}`;
}

interface NormalizedPowensTx {
  date: string;
  day: string;
  amount: number;
  label: string;
  category: string | null;
  txHash: string;
  coming: number;
}

function normalizePowensTx(accountId: number, tx: any): NormalizedPowensTx {
  const date = String(tx.date || tx.rdate || '');
  return {
    date,
    day: date.slice(0, 10),
    amount: Number(tx.value ?? tx.amount ?? 0),
    label: String(tx.original_wording || tx.wording || ''),
    category: tx.category?.name || null,
    txHash: powensTxHash(accountId, tx),
    coming: tx.coming ? 1 : 0,
  };
}

const UPSERT_POWENS_TX_SQL = `INSERT INTO transactions (bank_account_id, date, amount, label, category, tx_hash, counterparty_key, coming, sync_batch)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(bank_account_id, tx_hash) DO UPDATE SET
    date=excluded.date, amount=excluded.amount, label=excluded.label, category=excluded.category,
    counterparty_key=COALESCE(excluded.counterparty_key, transactions.counterparty_key),
    coming=excluded.coming, sync_batch=excluded.sync_batch`;

/** A row marked as a duplicate is a real charge when both arrive together. */
const UNMARK_SEEN_TOGETHER_SQL = `UPDATE transactions SET duplicate_of = NULL
  WHERE bank_account_id = ? AND sync_batch = ? AND duplicate_of IN
    (SELECT id FROM transactions WHERE bank_account_id = ? AND sync_batch = ?)`;

/**
 * Sync a Powens transaction payload for one account.
 *
 * Resyncs and reconnects can re-issue transactions with new Powens ids and
 * rewritten labels, and Powens documents no identifier that survives this.
 * Before inserting a new hash, an existing row for the same charge that the
 * payload no longer names is taken over in place (see transactions/staleRow.ts),
 * preserving category_override, asset_id and any other user edits. So N copies
 * in the payload never leave more than N rows, and rows that are all present in
 * the payload are never merged against each other.
 */
export async function syncPowensTransactions(
  db: PowensSyncDb,
  accountId: number,
  txs: any[],
): Promise<PowensSyncResult> {
  // Transactions the bank removed must neither be stored nor hold their old row.
  const incoming = txs.filter((tx) => !tx.deleted).map((tx) => normalizePowensTx(accountId, tx));
  const payloadHashes = new Set(incoming.map((tx) => tx.txHash));
  const syncBatch = `powens_${randomUUID()}`;
  let reconciled = 0;

  for (const tx of incoming) {
    const existingNewHash = await db.execute({
      sql: 'SELECT id FROM transactions WHERE bank_account_id = ? AND tx_hash = ? LIMIT 1',
      args: [accountId, tx.txHash],
    });

    if (existingNewHash.rows.length === 0) {
      const stale = await findStaleRow(db, accountId, tx, payloadHashes);
      if (stale) {
        const existingLabel = String(stale.label || '');
        const takeLabel = tx.label !== existingLabel && labelsMatch(tx.label, existingLabel)
          && richerLabel(tx.label, existingLabel);
        const label = takeLabel ? tx.label : existingLabel;
        await db.execute({
          sql: `UPDATE transactions SET label = ?, counterparty_key = ?, tx_hash = ?, coming = ?, sync_batch = ?
                WHERE id = ?`,
          args: [label, counterpartyKey(label), tx.txHash, tx.coming, syncBatch, stale.id],
        });
        reconciled++;
        continue;
      }
    }

    await db.execute({
      sql: UPSERT_POWENS_TX_SQL,
      args: [accountId, tx.date, tx.amount, tx.label, tx.category, tx.txHash, counterpartyKey(tx.label), tx.coming, syncBatch],
    });
  }

  await db.execute({ sql: UNMARK_SEEN_TOGETHER_SQL, args: [accountId, syncBatch, accountId, syncBatch] });

  return { processed: incoming.length, reconciled };
}
