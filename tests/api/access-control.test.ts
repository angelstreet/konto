import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// With Clerk on, settings need a login, never carry the Smoobu key, and only
// listed addresses may write. Temp libsql file and invented values only.

const ENV = ['VERCEL', 'CLERK_SECRET_KEY', 'API_TOKEN', 'ALLOWED_ORIGINS', 'CORS_ORIGINS', 'TURSO_DATABASE_URL', 'TURSO_AUTH_TOKEN'];
const saved = Object.fromEntries(ENV.map(k => [k, process.env[k]]));
const auth = { Authorization: 'Bearer test-token' };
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
  process.env.API_TOKEN = 'test-token';
  process.env.TURSO_DATABASE_URL = `file:${join(tempDir, 'test.db')}`;
  const dbMod = await import('../../backend/src/db.js');
  db = dbMod.default;
  await dbMod.initDatabase();
  await dbMod.migrateDatabase();
  app = (await import('../../backend/src/index.js')).app;
  expect((await app.request('/api/preferences', { headers: auth })).status).toBe(200);
  await db.execute("UPDATE user_preferences SET smoobu_api_key = 'invented-secret'");
});

afterAll(() => {
  for (const k of ENV) saved[k] === undefined ? delete process.env[k] : (process.env[k] = saved[k]);
  rmSync(tempDir, { recursive: true, force: true });
});

describe('access control', () => {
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
});
