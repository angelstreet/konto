import { SAME_RUN_WINDOW_MS, VOLATILE_HASH_PREFIXES } from './dedupe.constants.js';
import type { DedupeRow } from './dedupe.types.js';

export function hasHash(row: DedupeRow): boolean {
  return row.tx_hash !== null && row.tx_hash !== undefined && String(row.tx_hash).trim() !== '';
}

/** Trimmed uppercase label used to tell literally identical labels apart. */
export function canonicalRawLabel(label: string | null | undefined): string {
  return String(label || '').trim().replace(/\s+/g, ' ').toUpperCase();
}

function hasStableHash(row: DedupeRow): boolean {
  return hasHash(row) && !VOLATILE_HASH_PREFIXES.some((p) => String(row.tx_hash).startsWith(p));
}

function createdMs(row: DedupeRow): number {
  return Date.parse(`${String(row.created_at || '').replace(' ', 'T')}Z`);
}

/** True when both rows are known to be two charges, not one sent twice. */
function seenTogether(a: DedupeRow, b: DedupeRow): boolean {
  if (a.sync_batch && a.sync_batch === b.sync_batch) return true;
  const ta = createdMs(a);
  const tb = createdMs(b);
  if (Math.abs(ta - tb) <= SAME_RUN_WINDOW_MS) return true;
  if (canonicalRawLabel(a.label) !== canonicalRawLabel(b.label)) return false;
  // Without sync information, identical rows cannot be proven to be a resync.
  const unknown = (!a.sync_batch && Number.isNaN(ta)) || (!b.sync_batch && Number.isNaN(tb));
  // Hashless legacy rows collapse; two hashed ones are kept.
  return unknown ? hasHash(a) && hasHash(b) : hasStableHash(a) && hasStableHash(b);
}

/** Splits rows of one charge into the groups that were seen together. */
export function splitBySyncRun<T extends DedupeRow>(rows: T[]): T[][] {
  let batches: T[][] = [];
  for (const row of rows) {
    const linked = batches.filter((batch) => batch.some((other) => seenTogether(row, other)));
    batches = batches.filter((batch) => !linked.includes(batch));
    batches.push([...linked.flat(), row]);
  }
  return batches;
}
