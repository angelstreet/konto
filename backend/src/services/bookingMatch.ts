/**
 * Booking ↔ bank-credit matching orchestration.
 *
 * Fetches Smoobu reservations for the user's assets (kozy_property_id),
 * loads deduplicated rental credit transactions, runs the pure matcher in
 * bookingMatcher.ts, then atomically persists links, a bookings snapshot for
 * the "x/y réservations rapprochées" indicator, and transactions.asset_id for
 * single-asset credits. Safe to run repeatedly: saving only replaces links in
 * the requested period and never overrides manual asset links/unlinks.
 */
import { randomUUID } from 'node:crypto';
import { waitUntil } from '@vercel/functions';
import db from '../db.js';
import { decrypt } from '../crypto.js';
import { parseSmoobuCredentials, smoobuFetch, type SmoobuCredentials } from '../smoobu-client.js';
import { dedupeTransactions } from '../dedupe.js';
import { isPending } from '../transactions/pending.js';
import { loadInsertPasses } from '../transactions/insertPasses.js';
import {
  buildBookingCandidates,
  channelFromBankLabel,
  bookingPropertyIdFromLabel,
  matchBookings,
  round2,
  type BookingCandidate,
  type CreditCandidate,
  type MatchedLink,
  type SmoobuReservationLike,
} from './bookingMatcher.js';

export class BookingMatchError extends Error {
  status: number;
  smoobuStatus?: number;
  code: string;
  constructor(message: string, status = 500, code = 'booking_match_error', smoobuStatus?: number) {
    super(message);
    this.name = 'BookingMatchError';
    this.status = status;
    this.code = code;
    this.smoobuStatus = smoobuStatus;
  }
}

export interface MatchBookingsOptions {
  /** YYYY-MM-DD: period of bank credits to match (and booking period for totals). */
  from?: string;
  to?: string;
  /** When true, compute links without writing anything to the database. */
  dryRun?: boolean;
  /** Override credentials (tests / dry-run scripts). */
  credentials?: SmoobuCredentials | null;
  /** Override Smoobu reservations (tests). */
  reservations?: SmoobuReservationLike[];
  /** Override Smoobu fetcher (tests). */
  fetchReservations?: (creds: SmoobuCredentials, from: string, to: string) => Promise<SmoobuReservationLike[]>;
  /** Diagnostic label for logs/status. */
  reason?: string;
}

export interface AssetMatchSummary {
  asset_id: number;
  apartment_id: string;
  matched_bookings: number;
  total_bookings: number;
  linked_transactions: number;
  linked_amount: number;
  channels: Record<string, { matched: number; total: number }>;
}

export interface MatchBookingsResult {
  period: { from: string; to: string };
  dry_run: boolean;
  totals: {
    matched_bookings: number;
    total_bookings: number;
    linked_transactions: number;
    linked_amount: number;
    duplicates_skipped: number;
    credits_available: number;
  };
  assets: AssetMatchSummary[];
  property_map: Record<string, number>;
}

export interface BookingMatchStatus {
  last_run_at: string | null;
  last_attempt_at: string | null;
  last_status: string | null;
  last_error: string | null;
  updated_at: string | null;
  /** True when no successful run exists or the last success is older than 24h. */
  stale: boolean;
  /** True when a run is currently marked running (recent attempt). */
  running: boolean;
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const MATCH_TTL_MS = 24 * 60 * 60 * 1000;
const ERROR_RETRY_COOLDOWN_MS = 15 * 60 * 1000;
const RUNNING_MAX_MS = 10 * 60 * 1000;
const DB_LOCK_TTL_MS = 5 * 60 * 1000;
const DB_LOCK_WAIT_MS = 5 * 1000;
const MAX_ERROR_LENGTH = 300;

export function shiftIsoDay(iso: string, deltaDays: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

function sanitizeSmoobuDetail(text: string): string {
  return text
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);
}

export async function fetchSmoobuReservations(
  creds: SmoobuCredentials,
  from: string,
  to: string,
): Promise<SmoobuReservationLike[]> {
  const all: SmoobuReservationLike[] = [];
  let page = 1;
  let pageCount = 1;
  while (page <= pageCount) {
    if (page > 200) {
      throw new BookingMatchError('Smoobu API pagination limit reached', 502, 'smoobu_pagination');
    }
    let res: Response;
    try {
      res = await smoobuFetch(
        creds,
        `/api/reservations?from=${from}&to=${to}&pageSize=100&page=${page}`,
      );
    } catch (err: any) {
      throw new BookingMatchError(
        `Smoobu API request failed: ${err?.message || 'network error'}`,
        502,
        'smoobu_unreachable',
      );
    }
    if (!res.ok) {
      let detail = '';
      try {
        detail = sanitizeSmoobuDetail(await res.text());
      } catch {
        // ignore unreadable error body
      }
      throw new BookingMatchError(
        `Smoobu API error (${res.status})${detail ? `: ${detail}` : ''}`,
        502,
        'smoobu_error',
        res.status,
      );
    }
    let data: any;
    try {
      data = await res.json();
    } catch {
      throw new BookingMatchError('Smoobu API returned invalid JSON', 502, 'smoobu_invalid_json', res.status);
    }
    const bookings = Array.isArray(data?.bookings) ? data.bookings : [];
    all.push(...bookings);
    pageCount = Math.max(1, Number(data?.page_count) || 1);
    page++;
  }
  return all;
}

export async function getSmoobuCredentials(userId: number): Promise<SmoobuCredentials | null> {
  const row = await db.execute({
    sql: 'SELECT smoobu_api_key FROM user_preferences WHERE user_id = ?',
    args: [userId],
  });
  const encrypted = (row.rows[0] as any)?.smoobu_api_key;
  if (!encrypted) return null;
  let stored: string | null = null;
  try {
    stored = decrypt(encrypted);
  } catch {
    throw new BookingMatchError('Stored Smoobu credentials could not be decrypted', 500, 'smoobu_credentials');
  }
  if (!stored) return null;
  try {
    return parseSmoobuCredentials(stored);
  } catch {
    throw new BookingMatchError('Stored Smoobu credentials are malformed', 500, 'smoobu_credentials');
  }
}

function isValidDay(value: unknown): value is string {
  return typeof value === 'string' && ISO_DAY.test(value);
}

function defaultPeriod(): { from: string; to: string } {
  const year = new Date().getUTCFullYear();
  return { from: `${year - 1}-01-01`, to: `${year + 1}-12-31` };
}

function parseTimestamp(value: string | null | undefined): number {
  if (!value) return NaN;
  const text = String(value).trim();
  if (!text) return NaN;
  if (/[zZ]$|[+-]\d\d:?\d\d$/.test(text)) return Date.parse(text);
  return Date.parse(`${text.replace(' ', 'T')}Z`);
}

export async function getBookingMatchStatus(userId: number): Promise<BookingMatchStatus> {
  let row: any = null;
  try {
    const res = await db.execute({
      sql: `SELECT last_run_at, last_attempt_at, last_status, last_error, updated_at
            FROM booking_match_status WHERE user_id = ?`,
      args: [userId],
    });
    row = res.rows[0] || null;
  } catch {
    // Status table missing (pre-migration): treat as stale, no history.
    row = null;
  }
  const last_run_at = row?.last_run_at ? String(row.last_run_at) : null;
  const last_attempt_at = row?.last_attempt_at ? String(row.last_attempt_at) : null;
  const last_status = row?.last_status ? String(row.last_status) : null;
  const last_error = row?.last_error ? String(row.last_error) : null;
  const updated_at = row?.updated_at ? String(row.updated_at) : null;
  const lastRunMs = parseTimestamp(last_run_at);
  const stale = !Number.isFinite(lastRunMs) || Date.now() - lastRunMs >= MATCH_TTL_MS;
  const attemptMs = parseTimestamp(last_attempt_at);
  const attemptRecent =
    last_status === 'running' && Number.isFinite(attemptMs) && Date.now() - attemptMs < RUNNING_MAX_MS;
  // A "running" status only counts while its DB lock is still live. If the
  // process died (e.g. serverless timeout) both the status and the lock expire
  // on their TTLs and the next trigger can start again.
  const running = attemptRecent && (await hasActiveDbLock(userId));
  return { last_run_at, last_attempt_at, last_status, last_error, updated_at, stale, running };
}

async function hasActiveDbLock(userId: number, nowMs = Date.now()): Promise<boolean> {
  try {
    const res = await db.execute({
      sql: 'SELECT locked_until FROM booking_match_locks WHERE user_id = ?',
      args: [userId],
    });
    const untilMs = parseTimestamp((res.rows[0] as any)?.locked_until);
    return Number.isFinite(untilMs) && untilMs > nowMs;
  } catch {
    return false;
  }
}

async function writeStatusStart(userId: number, timestamp: string): Promise<void> {
  try {
    await db.execute({
      sql: `INSERT INTO booking_match_status (user_id, last_attempt_at, last_status, last_error, updated_at)
            VALUES (?, ?, 'running', NULL, ?)
            ON CONFLICT(user_id) DO UPDATE SET
              last_attempt_at = excluded.last_attempt_at,
              last_status = 'running',
              last_error = NULL,
              updated_at = excluded.updated_at`,
      args: [userId, timestamp, timestamp],
    });
  } catch (err: any) {
    console.error(`[booking-match] could not record start for user=${userId}: ${err?.message || err}`);
  }
}

async function writeStatusSuccess(userId: number, timestamp: string): Promise<void> {
  try {
    await db.execute({
      sql: `INSERT INTO booking_match_status (user_id, last_run_at, last_attempt_at, last_status, last_error, updated_at)
            VALUES (?, ?, ?, 'ok', NULL, ?)
            ON CONFLICT(user_id) DO UPDATE SET
              last_run_at = excluded.last_run_at,
              last_attempt_at = excluded.last_attempt_at,
              last_status = 'ok',
              last_error = NULL,
              updated_at = excluded.updated_at`,
      args: [userId, timestamp, timestamp, timestamp],
    });
  } catch (err: any) {
    console.error(`[booking-match] could not record success for user=${userId}: ${err?.message || err}`);
  }
}

async function writeStatusError(userId: number, timestamp: string, message: string): Promise<void> {
  try {
    await db.execute({
      sql: `INSERT INTO booking_match_status (user_id, last_attempt_at, last_status, last_error, updated_at)
            VALUES (?, ?, 'error', ?, ?)
            ON CONFLICT(user_id) DO UPDATE SET
              last_attempt_at = excluded.last_attempt_at,
              last_status = 'error',
              last_error = excluded.last_error,
              updated_at = excluded.updated_at`,
      args: [userId, timestamp, message.slice(0, MAX_ERROR_LENGTH), timestamp],
    });
  } catch (err: any) {
    console.error(`[booking-match] could not record error for user=${userId}: ${err?.message || err}`);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function acquireDbLock(userId: number, waitMs = DB_LOCK_WAIT_MS): Promise<string | null> {
  const token = randomUUID();
  const deadline = Date.now() + waitMs;
  while (true) {
    const now = new Date();
    const nowIso = now.toISOString();
    const until = new Date(now.getTime() + DB_LOCK_TTL_MS).toISOString();
    try {
      await db.execute({
        sql: `INSERT INTO booking_match_locks (user_id, token, locked_until)
              VALUES (?, ?, ?)
              ON CONFLICT(user_id) DO UPDATE SET
                token = excluded.token,
                locked_until = excluded.locked_until
              WHERE booking_match_locks.locked_until <= ?`,
        args: [userId, token, until, nowIso],
      });
      const check = await db.execute({
        sql: 'SELECT token FROM booking_match_locks WHERE user_id = ?',
        args: [userId],
      });
      if ((check.rows[0] as any)?.token === token) return token;
    } catch (err: any) {
      console.error(`[booking-match] lock error for user=${userId}: ${err?.message || err}`);
      return null;
    }
    if (Date.now() >= deadline) return null;
    await sleep(250);
  }
}

async function releaseDbLock(userId: number, token: string): Promise<void> {
  try {
    await db.execute({
      sql: 'DELETE FROM booking_match_locks WHERE user_id = ? AND token = ?',
      args: [userId, token],
    });
  } catch (err: any) {
    console.error(`[booking-match] unlock error for user=${userId}: ${err?.message || err}`);
  }
}

const userRunTails = new Map<number, Promise<void>>();

function enqueueUserRun<T>(userId: number, task: () => Promise<T>): Promise<T> {
  const previous = userRunTails.get(userId) || Promise.resolve();
  const run = previous.catch(() => {}).then(task);
  const tail = run.then(() => undefined, () => undefined);
  userRunTails.set(userId, tail);
  tail.finally(() => {
    if (userRunTails.get(userId) === tail) userRunTails.delete(userId);
  });
  return run;
}

const backgroundRuns = new Map<number, Promise<void>>();

export function isBookingMatchBackgroundRunning(userId: number): boolean {
  return backgroundRuns.has(userId);
}

/**
 * On Vercel serverless the invocation is frozen as soon as the HTTP response
 * is sent, so unawaited work must be registered with waitUntil to keep the
 * function alive until it finishes. Outside Vercel (local dev, tests, cron
 * scripts) this is a no-op and the promise simply runs on the event loop.
 */
function registerBackgroundTask(task: Promise<void>): void {
  if (!process.env.VERCEL) return;
  try {
    waitUntil(task);
  } catch (err: any) {
    console.error(`[booking-match] waitUntil registration failed: ${err?.message || err}`);
  }
}

export function startBackgroundMatch(userId: number, source: string, creds?: SmoobuCredentials | null): boolean {
  if (backgroundRuns.has(userId)) return false;
  const task = (async () => {
    try {
      await matchBookingsForUser(userId, { credentials: creds, reason: source });
    } catch (err: any) {
      if (err?.code !== 'match_in_progress') {
        console.error(`[booking-match] background ${source} user=${userId} failed: ${err?.message || err}`);
      }
    } finally {
      backgroundRuns.delete(userId);
    }
  })();
  backgroundRuns.set(userId, task);
  registerBackgroundTask(task);
  return true;
}

interface LoadedCredits {
  credits: CreditCandidate[];
  rawById: Map<number, any>;
  duplicatesSkipped: number;
}

async function loadCandidateCredits(
  userId: number,
  from: string,
  to: string,
  allowedAssetIds: Set<number>,
): Promise<LoadedCredits> {
  const result = await db.execute({
    sql: `SELECT t.*
          FROM transactions t JOIN bank_accounts ba ON ba.id = t.bank_account_id
          WHERE ba.user_id = ? AND t.amount > 0
            AND substr(t.date, 1, 10) >= ? AND substr(t.date, 1, 10) <= ?`,
    args: [userId, from, to],
  });

  // Load manual overrides separately so a read-only dry run also works against
  // a production database that has not run the new migration yet.
  const overrideByTx = new Map<number, { present: number; asset_id: number | null }>();
  try {
    const overrideRes = await db.execute({
      sql: 'SELECT transaction_id, asset_id FROM transaction_asset_overrides WHERE user_id = ?',
      args: [userId],
    });
    for (const row of overrideRes.rows as any[]) {
      overrideByTx.set(Number(row.transaction_id), {
        present: 1,
        asset_id: row.asset_id != null ? Number(row.asset_id) : null,
      });
    }
  } catch {
    // Pre-migration database: no overrides recorded yet.
  }

  const rows = (result.rows as any[]).filter((row) => !isPending(row)).map((row) => {
    const override = overrideByTx.get(Number(row.id));
    return override
      ? {
          ...row,
          asset_override_present: override.present,
          asset_override_asset_id: override.asset_id,
        }
      : row;
  });
  // Same read-side collapse as fetchClassifiedTransactions so the linked row id
  // is always the representative that the cashflow endpoint sees.
  const deduped = dedupeTransactions(rows, await loadInsertPasses(db, userId));
  const rentalRaw = rows.filter((r) => channelFromBankLabel(r.label));
  const rentalDeduped = deduped.filter((r) => channelFromBankLabel(r.label));

  let existingLinkTxIds = new Set<number>();
  try {
    const linkRes = await db.execute({
      sql: 'SELECT DISTINCT transaction_id FROM booking_transaction_links WHERE user_id = ?',
      args: [userId],
    });
    existingLinkTxIds = new Set((linkRes.rows as any[]).map((r) => Number(r.transaction_id)));
  } catch {
    // Pre-migration database: no matcher links exist yet.
  }

  const credits: CreditCandidate[] = [];
  const rawById = new Map<number, any>();
  for (const row of rentalDeduped) {
    const channel = channelFromBankLabel(row.label);
    if (!channel) continue;
    const txId = Number(row.id);
    // Manual overrides (manual link or explicit unlink) always win.
    if (row.asset_override_present != null) continue;
    if (row.asset_id != null) {
      // A pre-existing asset_id without a matcher link is a legacy manual link.
      if (!existingLinkTxIds.has(txId)) continue;
      // Never re-route a credit linked to an asset outside the Smoobu scope.
      if (!allowedAssetIds.has(Number(row.asset_id))) continue;
    }
    const credit: CreditCandidate = {
      id: txId,
      date: String(row.date || '').slice(0, 10),
      amount: round2(Number(row.amount)),
      label: String(row.label || ''),
      channel,
      propertyId: channel === 'BOOKING' ? bookingPropertyIdFromLabel(row.label) : null,
    };
    credits.push(credit);
    rawById.set(credit.id, row);
  }
  return {
    credits,
    rawById,
    duplicatesSkipped: Math.max(0, rentalRaw.length - rentalDeduped.length),
  };
}

function summarizeForPeriod(
  assets: Array<{ id: number; kozy_property_id: string }>,
  candidates: BookingCandidate[],
  links: MatchedLink[],
  creditsById: Map<number, CreditCandidate>,
  period: { from: string; to: string },
): AssetMatchSummary[] {
  const bookingById = new Map(candidates.map((b) => [b.bookingId, b]));
  const inPeriod = (day: string) => day >= period.from && day <= period.to;
  return assets
    .map((asset) => {
      const assetId = Number(asset.id);
      const assetBookings = candidates.filter(
        (b) => b.assetId === assetId && inPeriod(b.departure),
      );
      const channels: Record<string, { matched: number; total: number }> = {};
      for (const b of assetBookings) {
        const key = b.channel;
        if (!channels[key]) channels[key] = { matched: 0, total: 0 };
        channels[key].total += 1;
      }
      const matchedIds = new Set<string>();
      const channelMatched = new Map<string, Set<string>>();
      const txIds = new Set<number>();
      let linkedAmount = 0;
      for (const link of links) {
        if (link.asset_id !== assetId) continue;
        const booking = bookingById.get(link.smoobu_booking_id);
        if (booking && inPeriod(booking.departure)) {
          matchedIds.add(link.smoobu_booking_id);
          if (!channelMatched.has(booking.channel)) channelMatched.set(booking.channel, new Set());
          channelMatched.get(booking.channel)!.add(link.smoobu_booking_id);
        }
        const credit = creditsById.get(link.transaction_id);
        if (!credit || !inPeriod(credit.date)) continue;
        txIds.add(link.transaction_id);
        linkedAmount += Number(link.allocated_amount) || 0;
      }
      for (const [key, ids] of channelMatched) {
        if (!channels[key]) channels[key] = { matched: 0, total: 0 };
        channels[key].matched = ids.size;
      }
      return {
        asset_id: assetId,
        apartment_id: String(asset.kozy_property_id),
        matched_bookings: matchedIds.size,
        total_bookings: assetBookings.length,
        linked_transactions: txIds.size,
        linked_amount: round2(linkedAmount),
        channels,
      };
    })
    .sort((a, b) => a.asset_id - b.asset_id);
}

async function countExistingPeriodData(
  userId: number,
  from: string,
  to: string,
): Promise<{ links: number; bookings: number }> {
  const linkRes = await db.execute({
    sql: `SELECT COUNT(*) AS n FROM booking_transaction_links l
          JOIN transactions t ON t.id = l.transaction_id
          JOIN bank_accounts ba ON ba.id = t.bank_account_id
          WHERE l.user_id = ? AND l.method IN ('single', 'batch', 'split')
            AND substr(t.date, 1, 10) >= ? AND substr(t.date, 1, 10) <= ?`,
    args: [userId, from, to],
  });
  const bookingRes = await db.execute({
    sql: `SELECT COUNT(*) AS n FROM smoobu_bookings
          WHERE user_id = ? AND departure >= ? AND departure <= ?`,
    args: [userId, from, to],
  });
  return {
    links: Number((linkRes.rows[0] as any)?.n) || 0,
    bookings: Number((bookingRes.rows[0] as any)?.n) || 0,
  };
}

async function persistMatches(
  userId: number,
  from: string,
  to: string,
  candidates: BookingCandidate[],
  links: MatchedLink[],
  rawById: Map<number, any>,
  transactionAssets: Map<number, number | null>,
): Promise<void> {
  const trx = await db.transaction('write');
  try {
    // Replace only matcher links whose credit date is in the requested period;
    // older history stays untouched.
    const oldLinks = await trx.execute({
      sql: `SELECT l.transaction_id, l.asset_id
            FROM booking_transaction_links l
            JOIN transactions t ON t.id = l.transaction_id
            JOIN bank_accounts ba ON ba.id = t.bank_account_id
            WHERE l.user_id = ? AND l.method IN ('single', 'batch', 'split')
              AND substr(t.date, 1, 10) >= ? AND substr(t.date, 1, 10) <= ?`,
      args: [userId, from, to],
    });
    for (const row of oldLinks.rows as any[]) {
      const txId = Number(row.transaction_id);
      const oldAssetId = Number(row.asset_id);
      await trx.execute({
        sql: `UPDATE transactions SET asset_id = NULL
              WHERE id = ? AND asset_id = ?
                AND NOT EXISTS (
                  SELECT 1 FROM transaction_asset_overrides o
                  WHERE o.user_id = ? AND o.transaction_id = ?
                )`,
        args: [txId, oldAssetId, userId, txId],
      });
    }
    await trx.execute({
      sql: `DELETE FROM booking_transaction_links
            WHERE user_id = ? AND method IN ('single', 'batch', 'split')
              AND transaction_id IN (
                SELECT t.id FROM transactions t
                JOIN bank_accounts ba ON ba.id = t.bank_account_id
                WHERE ba.user_id = ? AND substr(t.date, 1, 10) >= ? AND substr(t.date, 1, 10) <= ?
              )`,
      args: [userId, userId, from, to],
    });
    await trx.execute({
      sql: `DELETE FROM smoobu_bookings
            WHERE user_id = ? AND departure >= ? AND departure <= ?`,
      args: [userId, from, to],
    });

    if (candidates.length > 0) {
      await trx.batch(
        candidates.map((b) => ({
          sql: `INSERT INTO smoobu_bookings
                  (user_id, asset_id, smoobu_booking_id, apartment_id, channel, booking_type,
                   arrival, departure, expected_payout, matched, fetched_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
                ON CONFLICT(user_id, smoobu_booking_id) DO UPDATE SET
                  asset_id = excluded.asset_id,
                  apartment_id = excluded.apartment_id,
                  channel = excluded.channel,
                  booking_type = excluded.booking_type,
                  arrival = excluded.arrival,
                  departure = excluded.departure,
                  expected_payout = excluded.expected_payout,
                  matched = excluded.matched,
                  fetched_at = excluded.fetched_at`,
          args: [
            userId,
            b.assetId,
            b.bookingId,
            b.apartmentId,
            b.channel,
            b.bookingType,
            b.arrival,
            b.departure,
            b.expectedPayout,
            links.some((l) => l.smoobu_booking_id === b.bookingId) ? 1 : 0,
          ],
        })),
      );
    }

    if (links.length > 0) {
      await trx.batch(
        links.map((link) => ({
          sql: `INSERT INTO booking_transaction_links
                  (user_id, asset_id, transaction_id, smoobu_booking_id, channel, allocated_amount, method)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(user_id, transaction_id, smoobu_booking_id) DO UPDATE SET
                  asset_id = excluded.asset_id,
                  channel = excluded.channel,
                  allocated_amount = excluded.allocated_amount,
                  method = excluded.method`,
          args: [
            userId,
            link.asset_id,
            link.transaction_id,
            link.smoobu_booking_id,
            link.channel,
            link.allocated_amount,
            link.method,
          ],
        })),
      );
    }

    // transactions.asset_id is set only when every allocation of the credit
    // belongs to the same asset. Mixed-property credits keep asset_id NULL and
    // are split per asset through booking_transaction_links.
    for (const [txId, assetId] of transactionAssets) {
      if (assetId == null) continue;
      if (!rawById.has(txId)) continue;
      await trx.execute({
        sql: `UPDATE transactions SET asset_id = ?
              WHERE id = ? AND (asset_id IS NULL OR asset_id = ?)
                AND NOT EXISTS (
                  SELECT 1 FROM transaction_asset_overrides o
                  WHERE o.user_id = ? AND o.transaction_id = ?
                )`,
        args: [assetId, txId, assetId, userId, txId],
      });
    }

    await trx.commit();
  } catch (err) {
    try {
      await trx.rollback();
    } catch {
      // ignore rollback after failed commit
    }
    throw err;
  } finally {
    try {
      trx.close();
    } catch {
      // already closed after commit/rollback
    }
  }
}

async function computeMatch(
  userId: number,
  from: string,
  to: string,
  options: MatchBookingsOptions,
  persist: boolean,
): Promise<MatchBookingsResult> {
  const assetsRes = await db.execute({
    sql: `SELECT id, kozy_property_id FROM assets
          WHERE user_id = ? AND kozy_property_id IS NOT NULL AND TRIM(kozy_property_id) != ''`,
    args: [userId],
  });
  const assets = (assetsRes.rows as any[]).map((r) => ({
    id: Number(r.id),
    kozy_property_id: String(r.kozy_property_id).trim(),
  }));
  const apartmentToAsset = new Map<string, number>();
  for (const asset of assets) apartmentToAsset.set(asset.kozy_property_id, asset.id);

  if (assets.length === 0) {
    return {
      period: { from, to },
      dry_run: !persist,
      totals: {
        matched_bookings: 0,
        total_bookings: 0,
        linked_transactions: 0,
        linked_amount: 0,
        duplicates_skipped: 0,
        credits_available: 0,
      },
      assets: [],
      property_map: {},
    };
  }

  let creds: SmoobuCredentials | null;
  if (options.reservations) {
    creds = options.credentials ?? null;
  } else if (options.credentials !== undefined) {
    creds = options.credentials;
  } else {
    creds = await getSmoobuCredentials(userId);
  }
  if (!options.reservations && !creds) {
    throw new BookingMatchError('Smoobu API key not configured', 400, 'smoobu_not_configured');
  }

  // Reservations need a margin around the credit period: early-January credits
  // pay late-December checkouts, and late-December checkout credits arrive in
  // early January.
  const reservations =
    options.reservations ??
    (await (options.fetchReservations || fetchSmoobuReservations)(
      creds as SmoobuCredentials,
      shiftIsoDay(from, -60),
      shiftIsoDay(to, 30),
    ));
  if (!Array.isArray(reservations) || reservations.length === 0) {
    throw new BookingMatchError('Smoobu returned an empty reservation list', 502, 'smoobu_empty');
  }

  const candidates = buildBookingCandidates(reservations, apartmentToAsset);
  if (persist && candidates.length === 0) {
    const existing = await countExistingPeriodData(userId, from, to);
    if (existing.links > 0 || existing.bookings > 0) {
      // Never wipe existing matches because Smoobu returned no usable booking
      // for the linked apartments.
      throw new BookingMatchError(
        'Smoobu returned no matching booking for the linked apartments',
        502,
        'smoobu_empty_candidates',
      );
    }
  }
  const allowedAssetIds = new Set(assets.map((a) => a.id));
  const { credits, rawById, duplicatesSkipped } = await loadCandidateCredits(
    userId,
    from,
    to,
    allowedAssetIds,
  );

  const result = matchBookings(candidates, credits);
  const creditsById = new Map(credits.map((c) => [c.id, c]));

  // Invariant: the allocations of one credit must never exceed its amount.
  const allocatedByTx = new Map<number, number>();
  for (const link of result.links) {
    const credit = creditsById.get(link.transaction_id);
    if (!credit) continue;
    const total = round2((allocatedByTx.get(link.transaction_id) || 0) + (Number(link.allocated_amount) || 0));
    if (total > credit.amount + 0.01) {
      throw new BookingMatchError(
        `Booking allocations exceed credit amount for transaction ${link.transaction_id}`,
        500,
        'allocation_overflow',
      );
    }
    allocatedByTx.set(link.transaction_id, total);
  }

  if (persist) {
    await persistMatches(
      userId,
      from,
      to,
      candidates,
      result.links,
      rawById,
      result.transactionAssets,
    );
  }

  const byAsset = summarizeForPeriod(assets, candidates, result.links, creditsById, { from, to });
  const linkedTxIds = new Set<number>();
  let linkedAmount = 0;
  for (const link of result.links) {
    const credit = creditsById.get(link.transaction_id);
    if (!credit || credit.date < from || credit.date > to) continue;
    linkedTxIds.add(link.transaction_id);
    linkedAmount += Number(link.allocated_amount) || 0;
  }
  const totals = {
    matched_bookings: byAsset.reduce((sum, a) => sum + a.matched_bookings, 0),
    total_bookings: byAsset.reduce((sum, a) => sum + a.total_bookings, 0),
    linked_transactions: linkedTxIds.size,
    linked_amount: round2(linkedAmount),
    duplicates_skipped: duplicatesSkipped,
    credits_available: credits.length,
  };

  return {
    period: { from, to },
    dry_run: !persist,
    totals,
    assets: byAsset,
    property_map: result.propertyMap,
  };
}

export async function matchBookingsForUser(
  userId: number,
  options: MatchBookingsOptions = {},
): Promise<MatchBookingsResult> {
  const defaults = defaultPeriod();
  const from = isValidDay(options.from) ? options.from : defaults.from;
  const to = isValidDay(options.to) ? options.to : defaults.to;
  if (from > to) {
    throw new BookingMatchError('Invalid period: from must be before to', 400, 'invalid_period');
  }

  if (options.dryRun) {
    // Read-only: no lock, status, or write transaction.
    return computeMatch(userId, from, to, options, false);
  }

  return enqueueUserRun(userId, async () => {
    const lockToken = await acquireDbLock(userId);
    if (!lockToken) {
      throw new BookingMatchError('Booking matching is already running for this user', 409, 'match_in_progress');
    }
    const attemptAt = new Date().toISOString();
    await writeStatusStart(userId, attemptAt);
    try {
      const result = await computeMatch(userId, from, to, options, true);
      await writeStatusSuccess(userId, new Date().toISOString());
      console.log(
        `[booking-match] ${options.reason || 'manual'} user=${userId}: ${result.totals.matched_bookings}/${result.totals.total_bookings} bookings, ${result.totals.linked_amount} EUR linked`,
      );
      return result;
    } catch (err: any) {
      // Shown in the app: only messages written for people.
      const known = err instanceof BookingMatchError;
      if (!known) console.error('[booking-match]', err);
      await writeStatusError(userId, new Date().toISOString(), known ? err.message : 'Booking matching failed');
      throw err;
    } finally {
      await releaseDbLock(userId, lockToken);
    }
  });
}

export async function listSmoobuUsers(): Promise<number[]> {
  const res = await db.execute({
    sql: `SELECT DISTINCT a.user_id
          FROM assets a
          JOIN user_preferences up ON up.user_id = a.user_id
          WHERE a.kozy_property_id IS NOT NULL AND TRIM(a.kozy_property_id) != ''
            AND up.smoobu_api_key IS NOT NULL AND TRIM(up.smoobu_api_key) != ''`,
    args: [],
  });
  return (res.rows as any[])
    .map((r) => Number(r.user_id))
    .filter((id) => Number.isFinite(id));
}

/**
 * Background matching hook after bank sync / refresh. Non-blocking: the sync
 * response is never held up by Smoobu matching; failures are recorded in
 * booking_match_status and logged.
 */
export async function runBookingMatchingAfterSync(userId: number, source = 'bank-sync'): Promise<void> {
  try {
    const creds = await getSmoobuCredentials(userId);
    if (!creds) return;
    if (backgroundRuns.has(userId)) return;
    startBackgroundMatch(userId, source, creds);
  } catch (err: any) {
    console.error(`[booking-match] after ${source} user=${userId} failed: ${err?.message || err}`);
  }
}

/**
 * Automatic initial/refresh run when an asset cashflow is requested and no
 * matching data exists or it is older than 24h. Starts a background run and
 * returns immediately; a short cooldown after errors avoids hammering Smoobu.
 */
export async function triggerBookingMatchIfStale(
  userId: number,
  source = 'asset-cashflow',
): Promise<{ started: boolean; refreshing: boolean }> {
  if (backgroundRuns.has(userId)) return { started: false, refreshing: true };
  const status = await getBookingMatchStatus(userId);
  if (!status.stale) return { started: false, refreshing: status.running };
  if (status.running) return { started: false, refreshing: true };
  const attemptMs = parseTimestamp(status.last_attempt_at);
  if (
    status.last_status === 'error' &&
    Number.isFinite(attemptMs) &&
    Date.now() - attemptMs < ERROR_RETRY_COOLDOWN_MS
  ) {
    return { started: false, refreshing: false };
  }
  let creds: SmoobuCredentials | null = null;
  try {
    creds = await getSmoobuCredentials(userId);
  } catch (err: any) {
    console.error(`[booking-match] credentials error for user=${userId}: ${err?.message || err}`);
    return { started: false, refreshing: false };
  }
  if (!creds) return { started: false, refreshing: false };
  const started = startBackgroundMatch(userId, source, creds);
  return { started, refreshing: started || backgroundRuns.has(userId) };
}

export { matchBookings };
