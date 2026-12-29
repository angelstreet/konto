import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Capture the waitUntil hook used by the background booking matcher.
const { waitUntilMock } = vi.hoisted(() => ({ waitUntilMock: vi.fn() }));
vi.mock('@vercel/functions', () => ({ waitUntil: waitUntilMock }));

// Synthetic data only: temporary local libsql database, no production data.
let tempDir = '';
let db: any;
let svc: any;
let encrypt: (value: string) => string | null;

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'konto-booking-match-background-test-'));
  process.env.TURSO_DATABASE_URL = `file:${join(tempDir, 'test.db')}`;
  process.env.TURSO_AUTH_TOKEN = '';
  process.env.DB_ENCRYPTION_KEY = '11'.repeat(32);
  const dbMod = await import('../../backend/src/db.js');
  await dbMod.prepareDatabase();
  const cryptoMod = await import('../../backend/src/crypto.js');
  svc = await import('../../backend/src/services/bookingMatch.js');
  db = dbMod.default;
  encrypt = cryptoMod.encrypt as (value: string) => string | null;
});

afterAll(() => {
  delete process.env.VERCEL;
  try { db?.close?.(); } catch { /* ignore */ }
  if (tempDir) rmSync(tempDir, { recursive: true, force: true });
});

beforeEach(async () => {
  delete process.env.VERCEL;
  waitUntilMock.mockReset();
  await db.execute('DELETE FROM booking_transaction_links');
  await db.execute('DELETE FROM smoobu_bookings');
  await db.execute('DELETE FROM transaction_asset_overrides');
  await db.execute('DELETE FROM booking_match_status');
  await db.execute('DELETE FROM booking_match_locks');
  await db.execute('DELETE FROM user_preferences');
  await db.execute('DELETE FROM transactions');
  await db.execute('DELETE FROM bank_accounts');
  await db.execute('DELETE FROM assets');
  await db.execute({
    sql: "INSERT OR IGNORE INTO users (id, email, name) VALUES (99, 'bg-test@example.com', 'Background Test')",
  });
});

describe('background booking matching on Vercel serverless', () => {
  it('hands the background task promise to waitUntil on Vercel', async () => {
    process.env.VERCEL = '1';
    const started = svc.startBackgroundMatch(99, 'asset-cashflow', { keyId: 'test-key' });
    expect(started).toBe(true);
    expect(waitUntilMock).toHaveBeenCalledTimes(1);
    const task = waitUntilMock.mock.calls[0][0];
    expect(task).toBeInstanceOf(Promise);
    await task;
    expect(svc.isBookingMatchBackgroundRunning(99)).toBe(false);
    const status = await db.execute('SELECT last_status FROM booking_match_status WHERE user_id = 99');
    expect((status.rows[0] as any).last_status).toBe('ok');
  });

  it('is a safe no-op outside Vercel', async () => {
    expect(process.env.VERCEL).toBeUndefined();
    const started = svc.startBackgroundMatch(99, 'asset-cashflow', { keyId: 'test-key' });
    expect(started).toBe(true);
    expect(waitUntilMock).not.toHaveBeenCalled();
    await vi.waitFor(() => {
      expect(svc.isBookingMatchBackgroundRunning(99)).toBe(false);
    });
  });

  it('recovers from a stale running status and an expired lock', async () => {
    process.env.VERCEL = '1';
    const oldIso = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    await db.execute({
      sql: `INSERT INTO booking_match_status (user_id, last_attempt_at, last_status, last_error, updated_at)
            VALUES (?, ?, 'running', NULL, ?)`,
      args: [99, oldIso, oldIso],
    });
    await db.execute({
      sql: 'INSERT INTO booking_match_locks (user_id, token, locked_until) VALUES (?, ?, ?)',
      args: [99, 'dead-run-token', oldIso],
    });
    await db.execute({
      sql: 'INSERT INTO user_preferences (user_id, smoobu_api_key) VALUES (?, ?)',
      args: [99, encrypt('{"keyId":"test-key","secret":"test-secret"}')],
    });

    const before = await svc.getBookingMatchStatus(99);
    expect(before.running).toBe(false);
    expect(before.stale).toBe(true);

    const trigger = await svc.triggerBookingMatchIfStale(99, 'asset-cashflow');
    expect(trigger.started).toBe(true);
    expect(waitUntilMock).toHaveBeenCalledTimes(1);
    await waitUntilMock.mock.calls[0][0];

    const after = await svc.getBookingMatchStatus(99);
    expect(after.last_status).toBe('ok');
    expect(after.running).toBe(false);
    const locks = await db.execute('SELECT token FROM booking_match_locks WHERE user_id = 99');
    expect(locks.rows).toHaveLength(0);
  });

  it('lets the next run take over an expired DB lock instead of failing with 409', async () => {
    const oldIso = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    await db.execute({
      sql: 'INSERT INTO booking_match_locks (user_id, token, locked_until) VALUES (?, ?, ?)',
      args: [99, 'dead-run-token', oldIso],
    });
    const res = await svc.matchBookingsForUser(99, { reason: 'test' });
    expect(res.totals.linked_transactions).toBe(0);
    const locks = await db.execute('SELECT token FROM booking_match_locks WHERE user_id = 99');
    expect(locks.rows).toHaveLength(0);
    const status = await db.execute('SELECT last_status FROM booking_match_status WHERE user_id = 99');
    expect((status.rows[0] as any).last_status).toBe('ok');
  });
});
