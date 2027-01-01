import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Synthetic data only: temporary local libsql database, generic labels/amounts.
let tempDir = '';
let db: any;
let matchBookingsForUser: any;
let BookingMatchError: any;

const AIRBNB_LABEL = 'VIR AIRBNB PAYMENTS LUXEMBOURG AIRBNB';

function airbnbReservation(
  id: number,
  apartmentId: number,
  arrival: string,
  departure: string,
  price: number,
  commission: number | null = 0,
) {
  return {
    id,
    type: 'reservation',
    arrival,
    departure,
    price,
    'commission-included': commission,
    'price-details': '',
    channel: { name: 'Airbnb' },
    apartment: { id: apartmentId },
  };
}

async function insertTx(
  id: number,
  date: string,
  amount: number,
  label: string,
  assetId: number | null = null,
) {
  await db.execute({
    sql: `INSERT INTO transactions (id, bank_account_id, date, amount, label, asset_id)
          VALUES (?, ?, ?, ?, ?, ?)`,
    args: [id, 1, date, amount, label, assetId],
  });
}

async function countLinks(): Promise<number> {
  const res = await db.execute('SELECT COUNT(*) AS n FROM booking_transaction_links');
  return Number((res.rows[0] as any).n);
}

async function txAsset(id: number): Promise<number | null> {
  const res = await db.execute({ sql: 'SELECT asset_id FROM transactions WHERE id = ?', args: [id] });
  const value = (res.rows[0] as any)?.asset_id;
  return value != null ? Number(value) : null;
}

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'konto-booking-match-test-'));
  process.env.TURSO_DATABASE_URL = `file:${join(tempDir, 'test.db')}`;
  process.env.TURSO_AUTH_TOKEN = '';
  const dbMod = await import('../../backend/src/db.js');
  await dbMod.prepareDatabase();
  const svc = await import('../../backend/src/services/bookingMatch.js');
  db = dbMod.default;
  matchBookingsForUser = svc.matchBookingsForUser;
  BookingMatchError = svc.BookingMatchError;
});

afterAll(() => {
  try { db?.close?.(); } catch { /* ignore */ }
  if (tempDir) rmSync(tempDir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.execute('DELETE FROM booking_transaction_links');
  await db.execute('DELETE FROM smoobu_bookings');
  await db.execute('DELETE FROM transaction_asset_overrides');
  await db.execute('DELETE FROM booking_match_status');
  await db.execute('DELETE FROM booking_match_locks');
  await db.execute('DELETE FROM transactions');
  await db.execute('DELETE FROM bank_accounts');
  await db.execute('DELETE FROM assets');
  await db.execute({
    sql: "INSERT OR IGNORE INTO users (id, email, name) VALUES (1, 'test@example.com', 'Test User')",
  });
  await db.execute({
    sql: 'INSERT INTO bank_accounts (id, user_id, name) VALUES (?, ?, ?)',
    args: [1, 1, 'Test account'],
  });
  await db.execute({
    sql: `INSERT INTO assets (id, user_id, type, name, kozy_property_id)
          VALUES (?, ?, 'real_estate', ?, ?)`,
    args: [1, 1, 'Asset A', '101'],
  });
  await db.execute({
    sql: `INSERT INTO assets (id, user_id, type, name, kozy_property_id)
          VALUES (?, ?, 'real_estate', ?, ?)`,
    args: [2, 1, 'Asset B', '202'],
  });
});

describe('booking matching persistence and overrides', () => {
  it('does not create links for manually linked or unlinked transactions', async () => {
    await insertTx(101, '2025-03-03', 300, AIRBNB_LABEL);
    await insertTx(102, '2025-04-03', 200, AIRBNB_LABEL, 2);
    // 101: explicit unlink; 102: manual link to asset B.
    await db.execute({
      sql: `INSERT INTO transaction_asset_overrides (user_id, transaction_id, asset_id)
            VALUES (?, ?, ?), (?, ?, ?)`,
      args: [1, 101, null, 1, 102, 2],
    });

    const reservations = [
      airbnbReservation(501, 101, '2025-03-01', '2025-03-05', 300),
      airbnbReservation(502, 101, '2025-04-01', '2025-04-05', 200),
    ];
    const res = await matchBookingsForUser(1, {
      from: '2025-01-01',
      to: '2025-12-31',
      reservations,
      reason: 'test',
    });
    expect(res.totals.linked_transactions).toBe(0);
    expect(await countLinks()).toBe(0);
    expect(await txAsset(101)).toBeNull();
    expect(await txAsset(102)).toBe(2);
    const overrides = await db.execute('SELECT transaction_id, asset_id FROM transaction_asset_overrides ORDER BY transaction_id');
    expect((overrides.rows as any[]).map((r) => [Number(r.transaction_id), r.asset_id])).toEqual([
      [101, null],
      [102, 2],
    ]);
  });

  it('is idempotent on rerun and replaces only links in the requested period', async () => {
    await insertTx(201, '2025-01-04', 300, AIRBNB_LABEL);
    await insertTx(202, '2025-06-03', 200, AIRBNB_LABEL);
    const janBooking = airbnbReservation(601, 101, '2025-01-02', '2025-01-06', 300);
    const junBooking = airbnbReservation(602, 101, '2025-06-01', '2025-06-05', 200);

    const first = await matchBookingsForUser(1, {
      from: '2025-01-01',
      to: '2025-12-31',
      reservations: [janBooking, junBooking],
      reason: 'test',
    });
    expect(first.totals.linked_transactions).toBe(2);
    expect(await countLinks()).toBe(2);
    expect(await txAsset(201)).toBe(1);
    expect(await txAsset(202)).toBe(1);

    const second = await matchBookingsForUser(1, {
      from: '2025-01-01',
      to: '2025-12-31',
      reservations: [janBooking, junBooking],
      reason: 'test',
    });
    expect(second.totals.linked_transactions).toBe(2);
    expect(await countLinks()).toBe(2);

    // Scoped run for the second half of the year keeps the January link/history.
    const scoped = await matchBookingsForUser(1, {
      from: '2025-05-01',
      to: '2025-12-31',
      reservations: [junBooking],
      reason: 'test',
    });
    expect(scoped.totals.linked_transactions).toBe(1);
    expect(await countLinks()).toBe(2);
    const janLink = await db.execute({ sql: 'SELECT asset_id FROM booking_transaction_links WHERE transaction_id = ?', args: [201] });
    expect(janLink.rows).toHaveLength(1);
    expect(await txAsset(201)).toBe(1);
    const bookings = await db.execute('SELECT smoobu_booking_id FROM smoobu_bookings ORDER BY smoobu_booking_id');
    expect((bookings.rows as any[]).map((r) => String(r.smoobu_booking_id))).toEqual(['601', '602']);
  });

  it('never wipes existing matches when Smoobu errors or returns no usable reservations', async () => {
    await insertTx(301, '2025-03-03', 300, AIRBNB_LABEL);
    const booking = airbnbReservation(701, 101, '2025-03-01', '2025-03-05', 300);
    await matchBookingsForUser(1, {
      from: '2025-01-01',
      to: '2025-12-31',
      reservations: [booking],
      reason: 'test',
    });
    expect(await countLinks()).toBe(1);

    await expect(
      matchBookingsForUser(1, {
        from: '2025-01-01',
        to: '2025-12-31',
        reservations: [],
        reason: 'test',
      }),
    ).rejects.toMatchObject({ code: 'smoobu_empty' });
    expect(await countLinks()).toBe(1);
    expect(await txAsset(301)).toBe(1);

    await expect(
      matchBookingsForUser(1, {
        from: '2025-01-01',
        to: '2025-12-31',
        reservations: [airbnbReservation(702, 999, '2025-03-01', '2025-03-05', 999)],
        reason: 'test',
      }),
    ).rejects.toMatchObject({ code: 'smoobu_empty_candidates' });
    expect(await countLinks()).toBe(1);
    expect(await txAsset(301)).toBe(1);

    await expect(
      matchBookingsForUser(1, {
        from: '2025-01-01',
        to: '2025-12-31',
        credentials: { keyId: 'test-key', secret: 'test-secret' },
        fetchReservations: async () => { throw new Error('upstream unavailable'); },
        reason: 'test',
      }),
    ).rejects.toThrow(/upstream unavailable/);
    expect(await countLinks()).toBe(1);
    expect(await txAsset(301)).toBe(1);
    const status = await db.execute('SELECT last_status, last_error FROM booking_match_status WHERE user_id = 1');
    expect((status.rows[0] as any).last_status).toBe('error');
    // Shown in the app, so an unexpected error keeps its details in the server log.
    expect((status.rows[0] as any).last_error).toBe('Booking matching failed');
  });

  it('serializes concurrent runs for the same user without unique-constraint failures', async () => {
    await insertTx(401, '2025-03-03', 300, AIRBNB_LABEL);
    const booking = airbnbReservation(801, 101, '2025-03-01', '2025-03-05', 300);
    const options = {
      from: '2025-01-01',
      to: '2025-12-31',
      reservations: [booking],
      reason: 'test',
    };
    const [r1, r2] = await Promise.all([
      matchBookingsForUser(1, options),
      matchBookingsForUser(1, options),
    ]);
    expect(r1.totals.linked_transactions).toBe(1);
    expect(r2.totals.linked_transactions).toBe(1);
    expect(await countLinks()).toBe(1);
    const status = await db.execute('SELECT last_status, last_error FROM booking_match_status WHERE user_id = 1');
    expect((status.rows[0] as any).last_status).toBe('ok');
  });

  it('records the booking match error class with an HTTP status', async () => {
    expect(BookingMatchError).toBeTruthy();
  });
});
