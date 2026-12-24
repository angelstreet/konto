import { normalizeLabel } from './normalizer.js';

export interface DedupeRow {
  id: number | string;
  bank_account_id: number;
  date: string;
  amount: number;
  label?: string | null;
  tx_hash?: string | null;
  [key: string]: any;
}

function amountKey(amount: number): string {
  return (Math.round(Number(amount) * 100) / 100).toFixed(2);
}

function hasHash(row: DedupeRow): boolean {
  return row.tx_hash !== null && row.tx_hash !== undefined && String(row.tx_hash).trim() !== '';
}

function normalizedKey(row: DedupeRow): string {
  return normalizeLabel(row.label || '').counterpartyKey;
}

/**
 * Read-side deduplication: collapse duplicate rows sharing
 * (bank_account_id, date, amount) when at least one has a NULL tx_hash, or
 * when their normalized labels match. Rows are never deleted — this only
 * picks one representative per duplicate group.
 *
 * A row with a tx_hash and a different normalized label is a distinct
 * purchase (two coffees the same day) and is kept.
 */
export function dedupeTransactions<T extends DedupeRow>(rows: T[]): T[] {
  const groups = new Map<string, T[]>();
  const order: string[] = [];
  for (const row of rows) {
    const key = `${row.bank_account_id}|${row.date}|${amountKey(row.amount)}`;
    if (!groups.has(key)) {
      groups.set(key, []);
      order.push(key);
    }
    groups.get(key)!.push(row);
  }

  const result: T[] = [];
  for (const key of order) {
    const group = groups.get(key)!;
    if (group.length === 1) {
      result.push(group[0]);
      continue;
    }

    // Prefer rows that carry a tx_hash; among them, collapse matching normalized labels.
    const withHash = group.filter(hasHash);
    const withoutHash = group.filter((r) => !hasHash(r));

    if (withHash.length === 0) {
      // All rows are hashless: keep distinct normalized labels, collapse true duplicates.
      const seen = new Set<string>();
      for (const row of group) {
        const nk = normalizedKey(row);
        if (seen.has(nk)) continue;
        seen.add(nk);
        result.push(row);
      }
      continue;
    }

    const kept: T[] = [];
    const seenLabels = new Set<string>();
    for (const row of withHash) {
      const nk = normalizedKey(row);
      if (seenLabels.has(nk)) continue;
      seenLabels.add(nk);
      kept.push(row);
    }

    // Hashless rows are duplicates when the group already has a hash-bearing
    // row (the spec: "when one has NULL tx_hash"), or when their normalized
    // label matches a kept row.
    if (kept.length === 0 && withoutHash.length > 0) {
      kept.push(withoutHash[0]);
    }

    result.push(...kept);
  }

  // Preserve the caller's original ordering.
  const indexById = new Map<string, number>();
  rows.forEach((r, i) => indexById.set(String(r.id), i));
  result.sort((a, b) => (indexById.get(String(a.id)) ?? 0) - (indexById.get(String(b.id)) ?? 0));
  return result;
}
