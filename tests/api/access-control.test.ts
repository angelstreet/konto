import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// With Clerk on, settings need a login, never carry the Smoobu key, and only
// listed addresses may write. Temp libsql file and invented values only.

const ENV = ['VERCEL', 'CLERK_SECRET_KEY', 'DB_ENCRYPTION_KEY', 'ALLOWED_ORIGINS', 'CORS_ORIGINS', 'TURSO_DATABASE_URL', 'TURSO_AUTH_TOKEN'];
const saved = Object.fromEntries(ENV.map(k => [k, process.env[k]]));
const auth = { Authorization: 'Bearer konto_invented' };
const json = { 'Content-Type': 'application/json' };

let app: any;
let db: any;
let tempDir: string;

const patch = (headers: Record<string, string>) => app.request('/api/preferences', {
  method: 'PATCH', headers: { ...json, ...headers }, body: JSON.stringify({ display_currency: 'CHF' }),
});

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'konto-access-'));
  for (const k of ENV) delete process.env[k];
  process.env.VERCEL = '1'; // do not start a server
  process.env.CLERK_SECRET_KEY = 'sk_test_invented';
  process.env.DB_ENCRYPTION_KEY = 'ab'.repeat(32);
  process.env.TURSO_DATABASE_URL = `file:${join(tempDir, 'test.db')}`;
  const dbMod = await import('../../backend/src/db.js');
  db = dbMod.default;
  await dbMod.initDatabase();
  await dbMod.migrateDatabase();
  app = (await import('../../backend/src/index.js')).app;
  // Two people: the first is who a request without a login used to fall back to.
  await db.execute("INSERT INTO users (id, email, name, role, clerk_id) VALUES (901, 'a@example.com', 'A', 'user', 'clerk_a'), (902, 'b@example.com', 'B', 'user', 'clerk_b')");
  await db.execute({
    sql: "INSERT INTO api_keys (user_id, key_hash, key_prefix, name, scope) VALUES (902, ?, 'konto_inv', 'test', 'personal')",
    args: [createHash('sha256').update('konto_invented').digest('hex')],
  });
  expect((await app.request('/api/preferences', { headers: auth })).status).toBe(200);
  await db.execute("UPDATE user_preferences SET smoobu_api_key = 'invented-secret'");
});

afterAll(() => {
  for (const k of ENV) saved[k] === undefined ? delete process.env[k] : (process.env[k] = saved[k]);
  rmSync(tempDir, { recursive: true, force: true });
});

afterEach(() => vi.unstubAllGlobals());

describe('access control', () => {
  it('saves a new bank connection for the person who started it, never for a default user', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ access_token: 'invented', connections: [], accounts: [] })));
    const start = async () => {
      const res = await app.request('/api/bank/connect-url', { headers: auth });
      const state = new URL((await res.json()).url).searchParams.get('state')!;
      return { state, cookie: res.headers.get('set-cookie')!.split(';')[0] };
    };
    let visit = 0; // one address per return, or the rate limit answers first
    const back = (query: string, cookie = '') => app.request(`/api/bank-callback?${query}`, { headers: { Cookie: cookie, 'X-Forwarded-For': `203.0.113.${++visit}` } });
    const mine = await start();
    expect((await back(`code=c&connection_id=7&state=${mine.state}`, mine.cookie)).status).toBe(200);
    const owners = async () => (await db.execute('SELECT user_id FROM bank_connections')).rows.map((r: any) => Number(r.user_id));
    expect(await owners()).toEqual([902]);

    // No state, one already used, another browser, or too old: nothing is stored, the code is not exchanged.
    const calls = vi.mocked(fetch).mock.calls.length;
    const other = await start();
    const old = await start();
    await db.execute({ sql: "UPDATE oauth_states SET created_at = datetime('now', '-31 minutes') WHERE state = ?", args: [old.state] });
    expect((await back('code=c&connection_id=8')).status).toBe(403);
    expect((await back('connection_id=7')).status).toBe(403);
    expect((await back(`code=c&connection_id=8&state=${mine.state}`, mine.cookie)).status).toBe(403);
    expect((await back(`code=c&connection_id=8&state=${other.state}`)).status).toBe(403);
    expect((await back(`code=c&connection_id=8&state=${old.state}`, old.cookie)).status).toBe(403);

    // Its own connection can be re-approved from another device; a new one cannot.
    await db.execute("INSERT INTO oauth_states (state, user_id) VALUES ('fresh', 902)");
    expect((await back('code=c&connection_id=9&state=fresh')).status).toBe(403);

    // A reconnect link is opened on another device, so it needs no cookie.
    await db.execute("INSERT INTO oauth_states (state, user_id) VALUES ('reconnect', 902)");
    expect((await back('connection_id=7&state=reconnect')).status).toBe(200);
    expect((await app.request('/api/coinbase-callback?code=c', { headers: { 'X-Forwarded-For': '203.0.113.99' } })).status).toBe(403);
    expect(await owners()).toEqual([902]);
    expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes('/auth/token/access'))).toBe(true);
    expect(vi.mocked(fetch).mock.calls.slice(calls).some(([url]) => String(url).includes('/auth/token/access'))).toBe(false);
  });

  it('has no master token', async () => {
    process.env.API_TOKEN = 'master';
    try {
      expect((await app.request('/api/preferences', { headers: { Authorization: 'Bearer master' } })).status).toBe(401);
    } finally { delete process.env.API_TOKEN; }
  });

  it('never picks a default user when logins are on', async () => {
    const { getUserId } = await import('../../backend/src/shared.js');
    await expect(getUserId({})).rejects.toMatchObject({ status: 401 });
  });

  it('refuses to read or change settings without a login', async () => {
    expect((await app.request('/api/preferences')).status).toBe(401);
    expect((await patch({})).status).toBe(401);
  });

  it('never returns the Smoobu key', async () => {
    const read = await app.request('/api/preferences', { headers: auth });
    const written = await patch(auth);
    for (const res of [read, written]) {
      expect(res.status).toBe(200);
      const text = await res.text();
      expect(text).toContain('display_currency');
      expect(text).not.toContain('smoobu');
      expect(text).not.toContain('invented-secret');
    }
  });

  it('refuses writes from any Vercel site and keeps the local app working', async () => {
    expect((await patch({ ...auth, Origin: 'https://attacker.vercel.app' })).status).toBe(403);
    expect((await patch({ ...auth, Origin: 'http://localhost:3004' })).status).toBe(200);
  });

  it('gives no cross-origin read access to a Vercel site', async () => {
    const res = await app.request('/api/health', { headers: { Origin: 'https://attacker.vercel.app' } });
    expect(res.headers.get('Access-Control-Allow-Origin')).not.toBe('https://attacker.vercel.app');
  });

  it('issues an app code only to a logged-in user, a known app and its own address', async () => {
    const callback = 'http://localhost:5006/integrations/konto/connect/callback';
    const submit = (headers: Record<string, string>, fields: Record<string, string> = {}) => app.request('/api/oauth/authorize', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...headers },
      body: new URLSearchParams({ action: 'authorize', client_id: 'clawbox', redirect_uri: callback, user_id: '999', ...fields }).toString(),
    });
    const page = `/api/oauth/authorize?client_id=clawbox&response_type=code&redirect_uri=${encodeURIComponent(callback)}`;
    expect((await app.request(page)).status).toBe(401);
    expect((await submit({})).status).toBe(401);
    expect((await submit(auth, { redirect_uri: 'https://attacker.example' })).status).toBe(400);
    expect((await submit(auth, { action: 'deny', redirect_uri: 'https://attacker.example' })).status).toBe(400);
    expect((await submit(auth, { client_id: 'unknown' })).status).toBe(400);
    const count = async () => (await db.execute('SELECT user_id FROM oauth_authorization_codes')).rows;
    expect(await count()).toHaveLength(0);

    expect((await app.request(page, { headers: auth })).status).toBe(200);
    const ok = await submit(auth);
    expect(ok.status).toBe(302);
    expect(ok.headers.get('Location')).toContain(`${callback}?code=`);
    const rows = await count();
    expect(rows).toHaveLength(1);
    expect(Number(rows[0].user_id)).not.toBe(999); // the submitted user is ignored
  });
});
