import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Cold starts must not repeat the migrations nor invent transactions, and the
// daily snapshot must write every row. Temp libsql file, invented figures only.

let dbMod: any;
let db: any;
let tempDir: string;

const ruleCount = async () =>
  Number((await db.execute("SELECT COUNT(*) AS n FROM category_rules WHERE source = 'system'")).rows[0].n);

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'konto-bootstrap-'));
  process.env.TURSO_DATABASE_URL = `file:${join(tempDir, 'test.db')}`;
  delete process.env.TURSO_AUTH_TOKEN;
  dbMod = await import('../../backend/src/db.ts');
  db = dbMod.default;
  await dbMod.prepareDatabase('v1');
  await db.execute("INSERT INTO users (id, email, name, role) VALUES (1, 'a@konto.internal', 'User', 'user')");
});

afterAll(() => {
  db?.close();
  if (tempDir) rmSync(tempDir, { recursive: true, force: true });
});

describe('prepareDatabase', () => {
  it('migrates once per version', async () => {
    await dbMod.prepareDatabase('v1');
    expect(await ruleCount()).toBe(0); // skipped: user 1 got no system rules
    await dbMod.prepareDatabase('v2');
    expect(await ruleCount()).toBeGreaterThan(0);
  });
});

describe('createPatrimoineSnapshot', () => {
  it('writes category totals and one row per holding', async () => {
    const now = new Date().toISOString();
    for (const [key, data] of [['crypto_eur_prices', '{"BTC":1}'], ['fiat_eur_rates', '{"CHF":1}']]) {
      await db.execute({ sql: 'INSERT INTO kv_cache (key, data, updated_at) VALUES (?, ?, ?)', args: [key, data, now] });
    }
    for (const [type, balance] of [['checking', 100], ['investment', 50]]) {
      await db.execute({
        sql: "INSERT INTO bank_accounts (user_id, provider, name, type, balance) VALUES (1, 'test', 'Test', ?, ?)",
        args: [type, balance],
      });
    }
    const { createPatrimoineSnapshot } = await import('../../backend/src/services/snapshots.ts');
    await createPatrimoineSnapshot(1, '2020-01-01');
    await createPatrimoineSnapshot(1, '2020-01-01'); // same day again replaces, never duplicates

    const cats = await db.execute("SELECT category, total_value FROM patrimoine_snapshots ORDER BY category");
    expect(cats.rows.map((r: any) => [r.category, r.total_value])).toEqual([['checking', 100], ['investment', 50], ['total', 150]]);
    const holdings = await db.execute('SELECT value FROM holding_snapshots ORDER BY value');
    expect(holdings.rows.map((r: any) => r.value)).toEqual([50, 100]);
  });
});
