import { describe, expect, test, vi } from 'vitest';
import { createClient } from '@libsql/client';

const db = createClient({ url: ':memory:' });
vi.mock('../../backend/src/db.js', () => ({ default: db }));
vi.mock('../../backend/src/shared.js', () => ({
  getCryptoEurPrices: async () => ({}),
  getFiatEurRates: async () => ({}),
  accountBalanceEur: (a: any) => Number(a.balance),
}));
const { refreshTodaySnapshot } = await import('../../backend/src/services/snapshots.js');

// Synthetic balances only.
describe("today's snapshot", () => {
  test('follows a same-day balance change and leaves past days alone', async () => {
    await db.executeMultiple(`
      CREATE TABLE users (id INTEGER PRIMARY KEY);
      INSERT INTO users VALUES (1);
      CREATE TABLE bank_accounts (id INTEGER PRIMARY KEY, user_id INTEGER, name TEXT, custom_name TEXT,
        type TEXT, balance REAL, hidden INTEGER DEFAULT 0);
      CREATE TABLE assets (id INTEGER PRIMARY KEY, user_id INTEGER);
      CREATE TABLE patrimoine_snapshots (date TEXT, user_id INTEGER, category TEXT, total_value REAL,
        UNIQUE(date, user_id, category));
      CREATE TABLE holding_snapshots (date TEXT, user_id INTEGER, holding_key TEXT, kind TEXT, ref_id INTEGER,
        name TEXT, type TEXT, value REAL, UNIQUE(date, user_id, holding_key));
      INSERT INTO bank_accounts (id, user_id, name, type, balance) VALUES
        (1, 1, 'A', 'savings', 100), (2, 1, 'B', 'savings', 50), (3, 1, 'C', 'checking', 10);
      INSERT INTO holding_snapshots VALUES ('2000-01-01', 1, 'account:1', 'account', 1, 'A', 'savings', 999);
    `);
    await refreshTodaySnapshot(1);
    await db.executeMultiple(`
      UPDATE bank_accounts SET balance = 70 WHERE id = 1;
      UPDATE bank_accounts SET balance = 80 WHERE id = 2;
      UPDATE bank_accounts SET balance = 0 WHERE id = 3;
    `);
    await refreshTodaySnapshot(1);

    const today = new Date().toISOString().slice(0, 10);
    const holdings = await db.execute({ sql: 'SELECT value FROM holding_snapshots WHERE date = ? ORDER BY ref_id', args: [today] });
    expect(holdings.rows.map((r) => r.value)).toEqual([70, 80, 0]);
    const categories = await db.execute({ sql: 'SELECT category FROM patrimoine_snapshots WHERE date = ? ORDER BY category', args: [today] });
    expect(categories.rows.map((r) => r.category)).toEqual(['savings', 'total']);
    const past = await db.execute("SELECT value FROM holding_snapshots WHERE date = '2000-01-01'");
    expect(past.rows[0].value).toBe(999);
  });
});
