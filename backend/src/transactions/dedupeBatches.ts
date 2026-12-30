import { VOLATILE_HASH_PREFIXES } from './dedupe.constants.js';
import type { DedupeRow, InsertPasses } from './dedupe.types.js';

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

/** True when both rows are known to be two charges, not one sent twice. */
function seenTogether(a: DedupeRow, b: DedupeRow, passes: InsertPasses): boolean {
  const pa = passes.get(String(a.id));
  const pb = passes.get(String(b.id));
  if (pa !== undefined && pa === pb) return true;
  if (canonicalRawLabel(a.label) !== canonicalRawLabel(b.label)) return false;
  // Without insert information, hashless legacy rows collapse and hashed ones are kept.
  if (pa === undefined || pb === undefined) return hasHash(a) && hasHash(b);
  return hasStableHash(a) && hasStableHash(b);
}

/** Splits rows of one charge into the groups that were seen together. */
export function splitByInsertPass<T extends DedupeRow>(rows: T[], passes: InsertPasses): T[][] {
  let batches: T[][] = [];
  for (const row of rows) {
    const linked = batches.filter((batch) => batch.some((other) => seenTogether(row, other, passes)));
    batches = batches.filter((batch) => !linked.includes(batch));
    batches.push([...linked.flat(), row]);
  }
  return batches;
}
