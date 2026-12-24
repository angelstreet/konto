import { createHash } from 'crypto';
import { counterpartyKey } from './normalizer.js';
import { labelsArePrefixRelated, richerLabel } from './dedupe.js';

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
  };
}

const UPSERT_POWENS_TX_SQL = `INSERT INTO transactions (bank_account_id, date, amount, label, category, tx_hash, counterparty_key)
  VALUES (?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(bank_account_id, tx_hash) DO UPDATE SET
    date=excluded.date, amount=excluded.amount, label=excluded.label, category=excluded.category,
    counterparty_key=COALESCE(excluded.counterparty_key, transactions.counterparty_key)`;

/**
 * Sync a Powens transaction payload for one account.
 *
 * Reconnects can re-issue transactions with new Powens IDs and rewritten
 * labels (shorter prefix or dropped/changed middle tokens). Before inserting a
 * row with a new hash, look for a stale Powens row on the same
 * account/date/amount (to the cent) whose hash is absent from the current
 * payload and whose normalized label is compatible with the incoming one. Such a row is updated in place: the richer label and the new
 * tx_hash are kept on the same row, preserving category_override, asset_id and
 * any other user edits. Transactions that are all present in the current
 * payload are never merged against each other.
 */
export async function syncPowensTransactions(
  db: PowensSyncDb,
  accountId: number,
  txs: any[],
): Promise<PowensSyncResult> {
  const incoming = txs.map((tx) => normalizePowensTx(accountId, tx));
  const payloadHashes = new Set(incoming.map((tx) => tx.txHash));
  let reconciled = 0;

  for (const tx of incoming) {
    const existingNewHash = await db.execute({
      sql: 'SELECT id FROM transactions WHERE bank_account_id = ? AND tx_hash = ? LIMIT 1',
      args: [accountId, tx.txHash],
    });

    if (existingNewHash.rows.length === 0) {
      const candidates = await db.execute({
        sql: `SELECT id, label, tx_hash FROM transactions
              WHERE bank_account_id = ? AND substr(date, 1, 10) = ? AND ABS(amount - ?) < 0.005`,
        args: [accountId, tx.day, tx.amount],
      });
      const stale = candidates.rows.find((row: any) => {
        const hash = row.tx_hash;
        if (hash === null || hash === undefined || String(hash).trim() === '') return false;
        if (!String(hash).startsWith('powens_')) return false;
        if (payloadHashes.has(String(hash))) return false;
        return labelsArePrefixRelated(String(row.label || ''), tx.label);
      });

      if (stale) {
        const existingLabel = String(stale.label || '');
        const keepIncoming = richerLabel(tx.label, existingLabel);
        if (keepIncoming && tx.label !== existingLabel) {
          await db.execute({
            sql: 'UPDATE transactions SET label = ?, counterparty_key = ?, tx_hash = ? WHERE id = ?',
            args: [tx.label, counterpartyKey(tx.label), tx.txHash, stale.id],
          });
        } else {
          await db.execute({
            sql: 'UPDATE transactions SET tx_hash = ? WHERE id = ?',
            args: [tx.txHash, stale.id],
          });
        }
        reconciled++;
        continue;
      }
    }

    await db.execute({
      sql: UPSERT_POWENS_TX_SQL,
      args: [accountId, tx.date, tx.amount, tx.label, tx.category, tx.txHash, counterpartyKey(tx.label)],
    });
  }

  return { processed: incoming.length, reconciled };
}
