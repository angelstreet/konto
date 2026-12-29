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

/** Trimmed uppercase label used to tell literally identical labels apart. */
function canonicalRawLabel(label: string | null | undefined): string {
  return String(label || '').trim().replace(/\s+/g, ' ').toUpperCase();
}

/**
 * Label compatibility for Powens reconnect duplicates.
 *
 * True when two labels are the same after normalization, when one normalized
 * merchant label is a meaningful prefix/shortened form of the other (e.g. a
 * reconnect re-sent "CARREFOUR MARKET" for "CARREFOUR MARKET PARIS"), or when
 * Powens rewrote the middle/tail of the label while keeping the same merchant
 * (same leading token, high token overlap, e.g. "EDF CLIENTS PARTICULI SIMM
 * CLIENT" vs "EDF CLIENTS PARTICULI CLIENT TEST", or
 * "ASSURANCE DU PROPRIETAIRE NON ASSURANCE" vs "... NON ANT").
 *
 * Very short normalized labels ("EDF", "CB") are not matched on partial
 * prefixes to avoid false merges; an identical normalized key (including one
 * side carrying a contract sub-key) still matches. Dissimilar labels sharing
 * only trailing words ("HETZNER ONLINE CUSTOMER NO" vs "RECU CUSTOMER NO") or
 * only a leading phrase with different references ("RECEIVED XRP FROM ...")
 * are rejected.
 */
export function labelsArePrefixRelated(aLabel: string | null | undefined, bLabel: string | null | undefined): boolean {
  const a = normalizeLabel(aLabel || '');
  const b = normalizeLabel(bLabel || '');
  if (a.counterpartyKey === b.counterpartyKey) {
    return a.key.length >= 4 || a.subKey !== null || b.subKey !== null;
  }
  // Same merchant key, one label lost or changed the contract reference.
  if (a.key === b.key) return a.key.length >= 3;

  const ta = a.key.split(' ').filter(Boolean);
  const tb = b.key.split(' ').filter(Boolean);
  if (ta.length === 0 || tb.length === 0) return false;
  const [short, long] = ta.length <= tb.length ? [ta, tb] : [tb, ta];
  if (short.length <= long.length) {
    const shortJoined = short.join(' ');
    if (shortJoined.length >= 4) {
      let tokensMatch = true;
      for (let i = 0; i < short.length - 1; i++) {
        if (short[i] !== long[i]) { tokensMatch = false; break; }
      }
      if (tokensMatch) {
        const last = short[short.length - 1];
        const longLast = long[short.length - 1];
        if (last === longLast) {
          if (long.length > short.length) return true;
        } else if (last.length >= 4 && longLast.startsWith(last)) {
          // Allow a truncated final token, but only when it is still distinctive.
          return true;
        }
      }
    }
  }

  // Rewritten label: Powens keeps the merchant leading token but drops or
  // replaces middle/tail tokens. Require strong token overlap on both sides so
  // unrelated charges from the same day/amount are never merged.
  if (ta[0] === tb[0]) {
    const setA = new Set(ta);
    const setB = new Set(tb);
    let common = 0;
    for (const token of setA) if (setB.has(token)) common++;
    const union = setA.size + setB.size - common;
    if (common >= 3 && common * 5 >= union * 3) return true;
  }
  return false;
}

/**
 * Richness comparison used to keep the more informative label. Raw label
 * length wins; on equal length, prefer the older row (lower id) when ids are
 * provided, then fall back to the normalized key length.
 */
export function richerLabel(
  aLabel: string | null | undefined,
  bLabel: string | null | undefined,
  aId?: number | string,
  bId?: number | string,
): boolean {
  const aRaw = String(aLabel || '').trim();
  const bRaw = String(bLabel || '').trim();
  if (aRaw.length !== bRaw.length) return aRaw.length > bRaw.length;
  if (aId !== undefined && bId !== undefined) {
    const ai = Number(aId);
    const bi = Number(bId);
    if (Number.isFinite(ai) && Number.isFinite(bi) && ai !== bi) return ai < bi;
  }
  const a = normalizeLabel(aLabel || '');
  const b = normalizeLabel(bLabel || '');
  if (a.key.length !== b.key.length) return a.key.length > b.key.length;
  return false;
}

function isHashedReconnectDuplicate(a: DedupeRow, b: DedupeRow, allowIdenticalRaw: boolean): boolean {
  if (!hasHash(a) || !hasHash(b)) return false;
  const rawA = canonicalRawLabel(a.label);
  const rawB = canonicalRawLabel(b.label);
  // Two literally identical hashed labels are separate real charges, unless
  // the group also carries a hashless duplicate (legacy collapse behaviour).
  if (rawA === rawB) return allowIdenticalRaw;
  const nkA = normalizedKey(a);
  const nkB = normalizedKey(b);
  if (nkA === nkB) return true;
  return labelsArePrefixRelated(a.label, b.label);
}

function copyPreservedFields<T extends DedupeRow>(target: T, source: DedupeRow): T {
  const t = target as any;
  const s = source as any;
  const missingCategory =
    (t.category_override === null || t.category_override === undefined || t.category_override === '') &&
    s.category_override !== null && s.category_override !== undefined && s.category_override !== '';
  const missingAsset =
    (t.asset_id === null || t.asset_id === undefined) &&
    s.asset_id !== null && s.asset_id !== undefined;
  const missingManualOverride =
    (t.asset_override_present === null || t.asset_override_present === undefined) &&
    s.asset_override_present !== null && s.asset_override_present !== undefined;
  if (!missingCategory && !missingAsset && !missingManualOverride) return target;
  const copy: any = { ...target };
  if (missingCategory) copy.category_override = s.category_override;
  if (missingAsset) copy.asset_id = s.asset_id;
  if (missingManualOverride) {
    copy.asset_override_present = s.asset_override_present;
    copy.asset_override_asset_id = s.asset_override_asset_id;
  }
  return copy as T;
}

/**
 * Read-side deduplication: collapse duplicate rows sharing
 * (bank_account_id, date, amount) when at least one has a NULL tx_hash, when
 * their normalized labels match, or when both have a tx_hash and one label is
 * a shortened / prefix form of the other (Powens reconnect duplicates). Rows
 * are never deleted — this only picks one representative per duplicate group.
 *
 * Two hashed rows with literally identical labels are distinct purchases
 * (two coffees the same day) and are both kept. Rows with unrelated labels
 * and hashes are also kept.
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

    // Prefer rows that carry a tx_hash; among them, collapse matching/prefix labels.
    const withHash = group.filter(hasHash);
    const withoutHash = group.filter((r) => !hasHash(r));

    if (withHash.length === 0) {
      // All rows are hashless: keep distinct normalized labels, collapse true duplicates.
      const kept: T[] = [];
      const seen = new Set<string>();
      for (const row of group) {
        const nk = normalizedKey(row);
        if (seen.has(nk)) {
          const idx = kept.findIndex((r) => normalizedKey(r) === nk);
          if (idx >= 0) kept[idx] = copyPreservedFields(kept[idx], row);
          continue;
        }
        seen.add(nk);
        kept.push(row);
      }
      result.push(...kept);
      continue;
    }

    const kept: T[] = [];
    const allowIdenticalRaw = withoutHash.length > 0;
    for (const row of withHash) {
      let matchedIdx = -1;
      for (let i = 0; i < kept.length; i++) {
        if (isHashedReconnectDuplicate(kept[i], row, allowIdenticalRaw)) {
          matchedIdx = i;
          break;
        }
      }
      if (matchedIdx === -1) {
        kept.push(row);
        continue;
      }
      const existing = kept[matchedIdx];
      // Keep the richer / longer label as the representative.
      const incomingIsRicher = richerLabel(row.label, existing.label, row.id, existing.id);
      let rep: T;
      let dup: T;
      if (incomingIsRicher) {
        rep = row;
        dup = existing;
      } else {
        rep = existing;
        dup = row;
      }
      rep = copyPreservedFields(rep, dup);
      kept[matchedIdx] = rep;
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
