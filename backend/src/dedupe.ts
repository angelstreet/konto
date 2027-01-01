import { normalizeLabel } from './normalizer.js';
import { canonicalRawLabel, hasHash, splitByInsertPass } from './transactions/dedupeBatches.js';
import type { DedupeRow, InsertPasses } from './transactions/dedupe.types.js';
import { assignInsertPasses } from './transactions/insertPasses.js';

export type { DedupeRow };

export function amountKey(amount: number): string {
  return (Math.round(Number(amount) * 100) / 100).toFixed(2);
}

function normalizedKey(row: DedupeRow): string {
  return normalizeLabel(row.label || '').counterpartyKey;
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

/** Whether two labels can name the same charge. */
export function labelsMatch(a: string | null | undefined, b: string | null | undefined): boolean {
  return canonicalRawLabel(a) === canonicalRawLabel(b) || labelsArePrefixRelated(a, b);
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
  const moreTags = s.tag_links && s.tag_links !== t.tag_links;
  if (!missingCategory && !missingAsset && !missingManualOverride && !moreTags) return target;
  const copy: any = { ...target };
  if (missingCategory) copy.category_override = s.category_override;
  if (missingAsset) copy.asset_id = s.asset_id;
  if (missingManualOverride) {
    copy.asset_override_present = s.asset_override_present;
    copy.asset_override_asset_id = s.asset_override_asset_id;
  }
  // The last choice of a tag wins, so the row that stays goes last.
  if (moreTags) copy.tag_links = [s.tag_links, t.tag_links].filter(Boolean).join(',');
  return copy as T;
}

/** Positive when `a` should represent the charge rather than `b`. */
function compareRichness(a: DedupeRow, b: DedupeRow): number {
  if (richerLabel(a.label, b.label, a.id, b.id)) return 1;
  return richerLabel(b.label, a.label, b.id, a.id) ? -1 : 0;
}

/** Rows naming the same charge, by label. */
function clusterBy<T extends DedupeRow>(rows: T[], same: (a: T, b: T) => boolean): T[][] {
  let clusters: T[][] = [];
  for (const row of rows) {
    const linked = clusters.filter((cluster) => cluster.some((other) => same(other, row)));
    clusters = clusters.filter((cluster) => !linked.includes(cluster));
    clusters.push([...linked.flat(), row]);
  }
  return clusters;
}

/** The insert pass that carried the most copies, richest label first on a tie. */
function largestRun<T extends DedupeRow>(rows: T[], passes: InsertPasses): T[] {
  const best = (run: T[]) => [...run].sort((a, b) => compareRichness(b, a))[0];
  return splitByInsertPass(rows, passes).sort((a, b) => b.length - a.length || compareRichness(best(b), best(a)))[0] ?? [];
}

/** Keeps `kept`, carrying over the user edits of the rows it stands for. */
function absorb<T extends DedupeRow>(kept: T[], all: T[]): T[] {
  const result = [...kept];
  const dropped = all.filter((row) => !kept.includes(row));
  dropped.forEach((row, i) => {
    const match = result.findIndex((r) => labelsMatch(r.label, row.label));
    const at = match >= 0 && kept.length > 1 ? match : i % result.length;
    result[at] = copyPreservedFields(result[at], row);
  });
  return result;
}

function dedupeGroup<T extends DedupeRow>(group: T[], passes: InsertPasses): T[] {
  const withHash = group.filter(hasHash);
  const withoutHash = group.filter((r) => !hasHash(r));

  if (withHash.length === 0) {
    return clusterBy(group, (a, b) => normalizedKey(a) === normalizedKey(b))
      .flatMap((cluster) => absorb(largestRun(cluster, passes), cluster));
  }

  const kept = clusterBy(withHash, (a, b) => labelsMatch(a.label, b.label))
    .flatMap((cluster) => absorb(largestRun(cluster, passes), cluster));
  if (withoutHash.length === 0) return kept;

  // Legacy rows repeat the hashed ones; only copies beyond that count are real.
  const extra = largestRun(withoutHash, passes).slice(kept.length);
  return [...absorb(kept, [...kept, ...withoutHash.filter((r) => !extra.includes(r))]), ...extra];
}

/**
 * Read-side deduplication of rows sharing (bank_account_id, date, amount).
 *
 * A bank resync can send a charge again under a new id, so copies are counted
 * per insert pass: a charge is shown as many times as the pass that carried the
 * most copies of it, plus its `extra_copy` rows. Rows are never deleted.
 *
 * Passes depend on the rows around a charge: pass `passes` from
 * loadInsertPasses when `rows` is a filtered list.
 */
export function dedupeTransactions<T extends DedupeRow>(
  rows: T[],
  passes: InsertPasses = assignInsertPasses(rows),
): T[] {
  const groups = new Map<string, T[]>();
  const extraCopies: T[] = [];
  for (const row of rows) {
    if (row.duplicate_of != null) continue;
    if (Number(row.extra_copy || 0) === 1) {
      extraCopies.push(row);
      continue;
    }
    const key = `${row.bank_account_id}|${row.date}|${amountKey(row.amount)}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(row);
  }

  const unique = [...groups.values()].flatMap((group) => (group.length === 1 ? group : dedupeGroup(group, passes)));
  const result = [...unique, ...extraCopies];

  // Preserve the caller's original ordering.
  const indexById = new Map<string, number>();
  rows.forEach((r, i) => indexById.set(String(r.id), i));
  result.sort((a, b) => (indexById.get(String(a.id)) ?? 0) - (indexById.get(String(b.id)) ?? 0));
  return result;
}
