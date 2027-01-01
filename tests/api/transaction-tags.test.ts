import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Self-contained API tests: temp libsql file + synthetic fixtures, no real data.

let app: any;
let db: any;
let dbMod: any;
let tempDir: string;
let userA: number;
let userB: number;
let accPersonalA: number;
let accPersonalB: number;

async function req(path: string, user = 'test-user-a', init: RequestInit = {}) {
  const headers = new Headers(init.headers || {});
  headers.set('x-test-user', user);
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  const res = await app.request(path, { ...init, headers });
  let body: any = null;
  try { body = await res.json(); } catch { /* no body */ }
  return { status: res.status, body };
}

async function seedAccount(userId: number, usage: string, name: string): Promise<number> {
  const res = await db.execute({
    sql: `INSERT INTO bank_accounts (user_id, provider, name, usage, type, balance)
          VALUES (?, 'test', ?, ?, 'checking', 1000)`,
    args: [userId, name, usage],
  });
  return Number(res.lastInsertRowid);
}

async function seedTx(accountId: number, date: string, amount: number, label: string, txHash: string | null, extra: { counterparty_key?: string | null } = {}): Promise<number> {
  const res = await db.execute({
    sql: `INSERT INTO transactions (bank_account_id, date, amount, label, category, tx_hash, counterparty_key)
          VALUES (?, ?, ?, ?, NULL, ?, ?)`,
    args: [accountId, date, amount, label, txHash, extra.counterparty_key ?? null],
  });
  return Number(res.lastInsertRowid);
}

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'konto-tags-'));
  process.env.TURSO_DATABASE_URL = `file:${join(tempDir, 'test.db')}`;
  delete process.env.TURSO_AUTH_TOKEN;
  dbMod = await import('../../backend/src/db.js');
  db = dbMod.default;
  await dbMod.initDatabase();
  await dbMod.migrateDatabase();
  userA = await dbMod.ensureUser('test-user-a');
  userB = await dbMod.ensureUser('test-user-b');
  accPersonalA = await seedAccount(userA, 'personal', 'Perso A');
  accPersonalB = await seedAccount(userB, 'personal', 'Perso B');

  const { Hono } = await import('hono');
  app = new Hono();
  app.use('*', async (c: any, next: any) => {
    c.clerkUserId = c.req.header('x-test-user');
    await next();
  });
  app.route('', (await import('../../backend/src/routes/tags.js')).default);
  app.route('', (await import('../../backend/src/routes/transactions.js')).default);
});

afterAll(() => {
  db?.close?.();
  rmSync(tempDir, { recursive: true, force: true });
});

const setTags = (id: number, tags: string[], scope?: string, user?: string) =>
  req(`/api/transactions/${id}/tags`, user, { method: 'PATCH', body: JSON.stringify({ tags, scope }) });
const tagged = async (tag: number | string) =>
  (await req(`/api/transactions?tag=${tag}`)).body.transactions.map((t: any) => t.id).sort((a: number, b: number) => a - b);

describe('transaction tags', () => {
  it('tags one payment, then all similar ones, and keeps exceptions', async () => {
    const loans = [];
    for (const month of ['09', '10', '11']) {
      loans.push(await seedTx(accPersonalA, `2026-${month}-05`, -500, 'PRLV SEPA ECHEANCE PRET 00123456789', `loan_${month}`));
    }
    const rent = await seedTx(accPersonalA, '2026-10-02', 900, 'VIR SEPA LOYER DUPONT', 'rent');

    const first = await setTags(loans[0], ['Maison 1']);
    expect(first.status).toBe(200);
    const tag = first.body.tags[0].id;
    expect(await tagged(tag)).toEqual([loans[0]]);

    await setTags(loans[0], ['maison 1'], 'similar');
    await setTags(rent, ['Maison 1']);
    expect((await req('/api/tags')).body.tags).toHaveLength(1);
    expect(await tagged(tag)).toEqual([...loans, rent]);

    const later = await seedTx(accPersonalA, '2026-12-05', -500, 'PRLV SEPA ECHEANCE PRET 00123456789', 'loan_12');
    expect(await tagged(tag)).toEqual([...loans, rent, later]);

    await setTags(loans[1], []);
    expect(await tagged(tag)).toEqual([loans[0], loans[2], rent, later]);

    const summary = (await req('/api/transactions/tags?year=2026')).body;
    expect(summary.tags).toEqual([{ id: tag, name: 'Maison 1', income: 900, expenses: 1500, net: -600, count: 4 }]);
    expect(summary.untagged).toMatchObject({ expenses: 500, count: 1 });
    const categories = (await req(`/api/transactions/categories?year=2026&tag=${tag}`)).body;
    expect(categories).toMatchObject({ expenses_total: 1500, income_total: 900 });

    await setTags(loans[0], [], 'similar');
    expect(await tagged(tag)).toEqual([rent]);
  });

  it('a tag set on a hidden duplicate can be removed from similar payments', async () => {
    const first = await seedTx(accPersonalA, '2026-06-10', -33, 'PAIEMENT CB CARREFOUR MARKET', 'market_1');
    const tag = (await setTags(first, ['Maison 3'])).body.tags[0].id;
    const again = await seedTx(accPersonalA, '2026-06-10', -33, 'PAIEMENT CB CARREFOUR MARKET PARIS', 'market_2');
    await db.execute({ sql: "UPDATE transactions SET sync_batch = 'reconnect' WHERE id = ?", args: [again] });
    const shown = await tagged(tag);
    expect(shown).toEqual([again]);
    await setTags(shown[0], [], 'similar');
    expect(await tagged(tag)).toEqual([]);
  });

  it('the list with direction=all holds the payments counted for the tag', async () => {
    const { untagged } = (await req('/api/transactions/tags?year=2026')).body;
    expect((await req('/api/transactions?year=2026&tag=none&direction=all')).body.total).toBe(untagged.count);
  });

  it('rejects bad input and never crosses users', async () => {
    const mine = await seedTx(accPersonalA, '2026-07-01', -10, 'PAIEMENT CB CAFE', 'cafe');
    const theirs = await seedTx(accPersonalB, '2026-07-01', -10, 'PAIEMENT CB CAFE', 'cafe_b');
    const tag = (await setTags(mine, ['Maison 2'])).body.tags[0].id;
    expect((await setTags(theirs, ['Maison 2'])).status).toBe(404);
    expect((await setTags(mine, ['Maison 2'], 'all')).status).toBe(400);
    expect((await setTags(mine, [' '])).status).toBe(400);
    expect((await req('/api/transactions?tag=abc')).status).toBe(400);
    expect((await req('/api/tags', 'test-user-b')).body.tags).toEqual([]);
    expect((await req(`/api/tags/${tag}`, 'test-user-b', { method: 'DELETE' })).status).toBe(404);
    expect((await req(`/api/tags/${tag}`, 'test-user-b', { method: 'PATCH', body: '{"name":"x"}' })).status).toBe(404);
    expect((await req(`/api/tags/${tag}`, undefined, { method: 'PATCH', body: '{"name":"MAISON 1"}' })).status).toBe(409);
    expect((await req(`/api/tags/${tag}`, undefined, { method: 'DELETE' })).status).toBe(200);
    expect(await tagged(tag)).toEqual([]);
  });
});
