import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Deleting an account removes every row about that person and nobody else's,
// and ends the access held at Powens and Google. Temp libsql file and invented
// values only; no request leaves the test.

const ENV = ['VERCEL', 'CLERK_SECRET_KEY', 'DB_ENCRYPTION_KEY', 'TURSO_DATABASE_URL', 'TURSO_AUTH_TOKEN'];
const saved = Object.fromEntries(ENV.map(k => [k, process.env[k]]));

// Tables with nothing about a person. Anything else must be in PERSONAL_TABLES.
const NOT_PERSONAL = ['ip_blacklist', 'kv_cache', 'market_rates', 'oauth_clients'];

let db: any;
let mod: typeof import('../../backend/src/services/deleteAccount.js');
let tempDir: string;
let calls: { url: string; method: string; body: string }[];
let powensDown = false;

const tables = async () => (await db.execute(
  "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'libsql_%'",
)).rows.map((r: any) => String(r.name));
const count = async (table: string) => Number((await db.execute(`SELECT COUNT(*) AS n FROM ${table}`)).rows[0].n);

/** One row per table for this person, with every link pointing at their own rows. Ids equal the person's id. */
async function seed(userId: number) {
  // Invented text does not fit columns limited to a list of words.
  await db.execute('PRAGMA ignore_check_constraints = ON');
  const all = mod.PERSONAL_TABLES.map(([name]) => name);
  // Parents first: the reverse of the deletion order.
  for (const table of [...all].reverse()) {
    const cols = (await db.execute(`PRAGMA table_info(${table})`)).rows as any[];
    const links = new Set((await db.execute(`PRAGMA foreign_key_list(${table})`)).rows.map((r: any) => String(r.from)));
    const pick = cols.filter(c => c.pk || c.name === 'user_id' || links.has(c.name) || /^(bank_account|asset|company|tag|document)_id$/.test(c.name)
      || (c.notnull && c.dflt_value === null));
    const values = pick.map(c => {
      const link = links.has(c.name) || c.name === 'user_id' || /_id$/.test(c.name);
      if (link || /INT|REAL|NUM/i.test(c.type)) return userId;
      return `invented-${userId}`;
    });
    await db.execute({
      sql: `INSERT INTO ${table} (${pick.map(c => c.name).join(', ')}) VALUES (${pick.map(() => '?').join(', ')})`,
      args: values,
    });
  }
}

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'konto-delete-'));
  for (const k of ENV) delete process.env[k];
  process.env.VERCEL = '1'; // do not start a server
  process.env.DB_ENCRYPTION_KEY = 'ab'.repeat(32);
  process.env.TURSO_DATABASE_URL = `file:${join(tempDir, 'test.db')}`;
  const dbMod = await import('../../backend/src/db.js');
  db = dbMod.default;
  await dbMod.initDatabase();
  await dbMod.migrateDatabase();
  mod = await import('../../backend/src/services/deleteAccount.js');
  vi.stubGlobal('fetch', vi.fn(async (input: any, init: any = {}) => {
    const url = String(input);
    calls.push({ url, method: init.method || 'GET', body: String(init.body ?? '') });
    if (url.includes('googleapis.com/revoke')) return new Response('{}');
    if (url.endsWith('/users/me') && !powensDown) {
      return init.method === 'DELETE' ? new Response(null, { status: 204 }) : Response.json({ id: 77 });
    }
    return new Response('down', { status: 503 });
  }));
});

beforeEach(async () => {
  calls = [];
  powensDown = false;
  await db.batch(mod.PERSONAL_TABLES.map(([t]) => `DELETE FROM ${t}`), 'write');
});

afterAll(() => {
  vi.unstubAllGlobals();
  for (const k of ENV) saved[k] === undefined ? delete process.env[k] : (process.env[k] = saved[k]);
  rmSync(tempDir, { recursive: true, force: true });
});

describe('account deletion', () => {
  it('knows every table in the database', async () => {
    const known = [...mod.PERSONAL_TABLES.map(([name]) => name), ...NOT_PERSONAL];
    expect((await tables()).filter(t => !known.includes(t))).toEqual([]);
  });

  it('removes every row of that person and leaves the others alone', async () => {
    await seed(901);
    await seed(902);
    const before = Object.fromEntries(await Promise.all(mod.PERSONAL_TABLES.map(async ([t]) => [t, await count(t)])));
    expect(Object.entries(before).filter(([, n]) => n !== 2)).toEqual([]);

    await mod.deleteAccount(901);

    for (const [table, where] of mod.PERSONAL_TABLES) {
      expect([table, await count(table)]).toEqual([table, 1]);
      const left = await db.execute({ sql: `SELECT 1 FROM ${table} WHERE ${where}`, args: [902] });
      expect([table, left.rows.length]).toEqual([table, 1]);
    }
  });

  const connect = async () => {
    await db.execute("INSERT INTO users (id, email, name, role) VALUES (901, 'a@example.com', 'A', 'user')");
    for (const id of ['1', '2']) {
      await db.execute({ sql: "INSERT INTO bank_connections (user_id, powens_connection_id, powens_token, status) VALUES (901, ?, ?, 'active')", args: [id, `token-${id}`] });
    }
    await db.execute("INSERT INTO drive_connections (user_id, access_token, refresh_token, status) VALUES (901, 'access', 'refresh', 'active')");
  };

  it('ends the access at Powens once per Powens user, and at Google', async () => {
    await connect();
    expect(await mod.deleteAccount(901)).toEqual({ unrevoked: [] });
    expect(calls.filter(c => c.method === 'DELETE')).toHaveLength(1);
    expect(calls.find(c => c.url.includes('revoke'))?.body).toBe('token=refresh');
  });

  it('still deletes the data when Powens is down, and says so', async () => {
    powensDown = true;
    await connect();
    expect(await mod.deleteAccount(901)).toEqual({ unrevoked: ['powens'] });
    expect(await count('bank_connections')).toBe(0);
    expect(await count('users')).toBe(0);
  });

  it("is not blocked by someone else's link, and leaves their row in place", async () => {
    await connect();
    await db.execute("INSERT INTO users (id, email, name, role) VALUES (902, 'b@example.com', 'B', 'user')");
    await db.execute("INSERT INTO companies (id, user_id, name) VALUES (5, 901, 'Invented')");
    await db.execute("INSERT INTO bank_accounts (user_id, company_id, name) VALUES (902, 5, 'Theirs')");
    await mod.deleteAccount(901);
    expect((await db.execute('SELECT user_id, company_id FROM bank_accounts')).rows.map((r: any) => [r.user_id, r.company_id])).toEqual([[902, null]]);
  });

  it('keeps the Google access when an older connection may use the same account', async () => {
    await connect();
    await db.execute("INSERT INTO drive_connections (user_id, access_token, refresh_token, status, google_account_id) VALUES (901, 'access', 'other', 'active', 'g1')");
    const newer = (await db.execute("SELECT * FROM drive_connections WHERE google_account_id = 'g1'")).rows;
    expect(await mod.revokeDrive(newer as any[])).toBe(true);
    expect(calls).toEqual([]);
  });

  it('a page still open cannot bring the account or its history back', async () => {
    const { ensureUser } = await import('../../backend/src/db.js');
    const { createPatrimoineSnapshot } = await import('../../backend/src/services/snapshots.js');
    const id = await ensureUser('clerk_gone');
    await mod.deleteAccount(id);
    await expect(ensureUser('clerk_gone')).rejects.toMatchObject({ status: 401 });
    await createPatrimoineSnapshot(id);
    expect(await count('users')).toBe(0);
    expect(await count('patrimoine_snapshots')).toBe(0);
  });
});
