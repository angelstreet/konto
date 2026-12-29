import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// The net worth chart must follow the scope filter and the "hide crypto"
// setting. Temp libsql file and invented figures only.

let app: any;
let db: any;
let tempDir: string;
let user: number;
let company: number;

const day = (ago: number) => new Date(Date.now() - ago * 86400000).toISOString().slice(0, 10);

async function history(params: string): Promise<{ date: string; value: number }[]> {
  const res = await app.request(`/api/dashboard/history?range=6m&${params}`, { headers: { 'x-test-user': 'history-user' } });
  expect(res.status).toBe(200);
  return (await res.json()).history;
}
const values = async (params: string) => (await history(params)).map(p => p.value);

async function account(owner: number, type: string, usage: string, extra: { subtype?: string; company?: number; hidden?: number; provider?: string; balance?: number } = {}) {
  const res = await db.execute({
    sql: `INSERT INTO bank_accounts (user_id, provider, name, type, usage, subtype, company_id, hidden, balance)
          VALUES (?, ?, 'Test', ?, ?, ?, ?, ?, ?)`,
    args: [owner, extra.provider ?? 'test', type, usage, extra.subtype ?? null, extra.company ?? null, extra.hidden ?? 0, extra.balance ?? 0],
  });
  return Number(res.lastInsertRowid);
}

async function snap(owner: number, kind: string, id: number, type: string, ago: number, value: number) {
  await db.execute({
    sql: `INSERT INTO holding_snapshots (date, user_id, holding_key, kind, ref_id, name, type, value) VALUES (?, ?, ?, ?, ?, 'Test', ?, ?)`,
    args: [day(ago), owner, `${kind}:${id}`, kind, id, type, value],
  });
}

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'konto-history-scope-'));
  process.env.TURSO_DATABASE_URL = `file:${join(tempDir, 'test.db')}`;
  delete process.env.TURSO_AUTH_TOKEN;
  const dbMod = await import('../../backend/src/db.js');
  db = dbMod.default;
  await dbMod.initDatabase();
  await dbMod.migrateDatabase();
  user = await dbMod.ensureUser('history-user');
  const stranger = await dbMod.ensureUser('history-stranger');
  const routes = (await import('../../backend/src/routes/patrimoine.js')).default;
  const { Hono } = await import('hono');
  app = new Hono();
  app.use('*', async (c: any, next: any) => { c.clerkUserId = c.req.header('x-test-user'); await next(); });
  app.route('', routes);

  company = Number((await db.execute({ sql: "INSERT INTO companies (user_id, name) VALUES (?, 'Test Co')", args: [user] })).lastInsertRowid);
  const perso = await account(user, 'checking', 'personal');
  const pro = await account(user, 'checking', 'professional', { company });
  const crypto = await account(user, 'investment', 'personal', { subtype: 'crypto' });
  const loan = await account(user, 'loan', 'personal');
  const hidden = await account(user, 'checking', 'personal', { hidden: 1 });
  const foreign = await account(stranger, 'checking', 'personal');
  const house = Number((await db.execute({
    sql: "INSERT INTO assets (user_id, type, name, usage, current_value) VALUES (?, 'real_estate', 'Test', 'personal', 0)", args: [user],
  })).lastInsertRowid);

  for (const [ago, k] of [[2, 1], [1, 2]]) {
    await snap(user, 'account', perso, 'checking', ago, 100 * k);
    await snap(user, 'account', pro, 'checking', ago, 1000 * k);
    await snap(user, 'account', crypto, 'investment', ago, 10000 * k);
    await snap(user, 'account', loan, 'loan', ago, -50 * k);
    await snap(user, 'account', hidden, 'checking', ago, 7);
    await snap(user, 'account', 999999, 'checking', ago, 7); // deleted since
    await snap(user, 'asset', house, 'real_estate', ago, 500 * k);
    await snap(stranger, 'account', foreign, 'checking', ago, 7);
  }
  await snap(user, 'account', perso, 'checking', 3, 1e15); // corrupted day
  // Category totals: today's row also stops the route from taking a live snapshot.
  for (const ago of [1, 0]) {
    await db.execute({
      sql: "INSERT INTO patrimoine_snapshots (date, user_id, category, total_value) VALUES (?, ?, 'checking', 4242)", args: [day(ago), user],
    });
  }
});

afterAll(() => { try { rmSync(tempDir, { recursive: true, force: true }); } catch { /* ignore */ } });

describe('GET /api/dashboard/history', () => {
  it('keeps the category totals when nothing is filtered', async () => {
    expect(await values('net=1')).toEqual([4242, 4242]);
  });

  it('follows the Perso scope, net of loans', async () => {
    expect(await values('net=1&usage=personal')).toEqual([10550, 21100]);
  });

  it('leaves crypto out when it is hidden, in every scope', async () => {
    expect(await values('net=1&usage=personal&exclude_crypto=1')).toEqual([550, 1100]);
    expect(await values('net=1&exclude_crypto=1')).toEqual([1550, 3100]);
  });

  it('leaves loans out in gross mode', async () => {
    expect(await values('usage=personal&exclude_crypto=1')).toEqual([600, 1200]);
  });

  it('follows the Pro and company scopes', async () => {
    expect(await values('net=1&usage=professional')).toEqual([1000, 2000]);
    expect(await values(`net=1&company_id=${company}`)).toEqual([1000, 2000]);
  });

  it('separates crypto from the other investments, and says since when all were followed', async () => {
    const owner = await (await import('../../backend/src/db.js')).ensureUser('history-funds');
    const wallet = await account(owner, 'investment', 'personal', { subtype: 'crypto', balance: 1 });
    const pea = await account(owner, 'investment', 'personal', { subtype: 'stocks', balance: 1 });
    const late = await account(owner, 'investment', 'personal', { balance: 1 });
    const bank = await account(owner, 'checking', 'personal');
    for (const ago of [2, 1, 0]) {
      await snap(owner, 'account', wallet, 'investment', ago, 300);
      await snap(owner, 'account', pea, 'investment', ago, 20);
      if (ago < 2) await snap(owner, 'account', late, 'investment', ago, 5);
      await snap(owner, 'account', bank, 'checking', ago, 9);
    }
    await db.execute({ sql: "INSERT INTO patrimoine_snapshots (date, user_id, category, total_value) VALUES (?, ?, 'total', 334)", args: [day(0), owner] });
    const get = async (q: string) => (await app.request(`/api/dashboard/history?range=1m&${q}`, { headers: { 'x-test-user': 'history-funds' } })).json();
    const crypto = await get('asset_class=crypto');
    expect(crypto.history.map((p: any) => p.value)).toEqual([300, 300, 300]);
    expect(crypto.baselineDate).toBe(day(2));
    const funds = await get('asset_class=funds&usage=personal');
    expect(funds.history.map((p: any) => p.value)).toEqual([20, 25, 25]);
    expect(funds.baselineDate).toBe(day(1));
    expect(await get('asset_class=funds&usage=professional')).toMatchObject({ history: [], baselineDate: null });

    // Connected after today's snapshot: the days before it cannot be compared.
    await account(owner, 'investment', 'personal', { subtype: 'crypto', balance: 1 });
    expect((await get('asset_class=crypto')).baselineDate).toBe(day(0));
  });

  it('counts a coin bought later on an exchange as a purchase, and follows the page scopes', async () => {
    const owner = await (await import('../../backend/src/db.js')).ensureUser('history-exchange');
    const co = Number((await db.execute({ sql: "INSERT INTO companies (user_id, name) VALUES (?, 'Test Co')", args: [owner] })).lastInsertRowid);
    const btc = await account(owner, 'investment', 'personal', { subtype: 'crypto', provider: 'coinbase', balance: 1 });
    const sol = await account(owner, 'investment', 'personal', { subtype: 'crypto', provider: 'coinbase', balance: 1 });
    // A company account still marked personal: the page shows it under Pro only.
    const firm = await account(owner, 'investment', 'personal', { subtype: 'crypto', company: co, balance: 1 });
    for (const ago of [2, 1, 0]) {
      await snap(owner, 'account', btc, 'investment', ago, 100);
      if (ago === 0) await snap(owner, 'account', sol, 'investment', ago, 5);
      await snap(owner, 'account', firm, 'investment', ago, 7);
    }
    await db.execute({ sql: "INSERT INTO patrimoine_snapshots (date, user_id, category, total_value) VALUES (?, ?, 'total', 112)", args: [day(0), owner] });
    const get = async (q: string) => (await app.request(`/api/dashboard/history?range=1m&asset_class=crypto&${q}`, { headers: { 'x-test-user': 'history-exchange' } })).json();
    const personal = await get('usage=personal');
    expect(personal.history.map((p: any) => p.value)).toEqual([100, 100, 105]);
    expect(personal.baselineDate).toBe(day(2));
    expect((await get('usage=professional')).history.map((p: any) => p.value)).toEqual([7, 7, 7]);
    expect((await get(`company_id=${co}`)).history.map((p: any) => p.value)).toEqual([7, 7, 7]);
  });
});
