import { it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// The privacy policy promises that access log entries go after 90 days.
const ENV = ['VERCEL', 'TURSO_DATABASE_URL', 'TURSO_AUTH_TOKEN', 'CRON_SECRET'];
const saved = Object.fromEntries(ENV.map(k => [k, process.env[k]]));
let tempDir: string;
let db: any;

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'konto-access-log-'));
  for (const k of ENV) delete process.env[k];
  process.env.VERCEL = '1';
  process.env.CRON_SECRET = 'invented';
  process.env.TURSO_DATABASE_URL = `file:${join(tempDir, 'test.db')}`;
  const dbMod = await import('../../backend/src/db.js');
  db = dbMod.default;
  await dbMod.initDatabase();
  await dbMod.migrateDatabase();
});

afterAll(() => {
  for (const k of ENV) saved[k] === undefined ? delete process.env[k] : (process.env[k] = saved[k]);
  rmSync(tempDir, { recursive: true, force: true });
});

it('drops old entries and expired blocks, and keeps the rest', async () => {
  await db.execute("INSERT INTO audit_log (timestamp, ip, action, resource, status) VALUES (datetime('now', '-91 days'), 'old', 'GET', '/', 200), (datetime('now', '-89 days'), 'recent', 'GET', '/', 200)");
  await db.execute("INSERT INTO ip_blacklist (ip, reason, expires_at) VALUES ('over', 'x', datetime('now', '-1 hour')), ('running', 'x', datetime('now', '+1 hour')), ('manual', 'x', NULL)");
  const app = (await import('../../api/index.js')).default;

  expect((await app.request('/api/cron/cleanup-access-log')).status).toBe(401);
  const res = await app.request('/api/cron/cleanup-access-log', { headers: { Authorization: 'Bearer invented' } });
  expect(await res.json()).toEqual({ deleted: 1 });

  expect((await db.execute('SELECT ip FROM audit_log')).rows.map((r: any) => r.ip)).toEqual(['recent']);
  expect((await db.execute('SELECT ip FROM ip_blacklist ORDER BY ip')).rows.map((r: any) => r.ip)).toEqual(['manual', 'running']);
});

// Deleting an account removes its entries, so they have to say whose they are.
it('records whose request it was, and nobody once the account is gone', async () => {
  await db.execute('DELETE FROM audit_log');
  const { Hono } = await import('hono');
  const { auditLogMiddleware } = await import('../../backend/src/middleware/auditLog.js');
  const { getUserId } = await import('../../backend/src/shared.js');
  const { ensureUser } = await import('../../backend/src/db.js');
  const { deleteAccount } = await import('../../backend/src/services/deleteAccount.js');
  const user = await ensureUser('log-user');
  const app = new Hono();
  app.use('*', auditLogMiddleware);
  app.use('*', async (c: any, next) => { c.clerkUserId = 'log-user'; await next(); });
  app.get('/me', async c => c.json(await getUserId(c)));
  app.delete('/me', async c => c.json(await deleteAccount(await getUserId(c))));

  await app.request('/me');
  expect((await db.execute('SELECT user_id FROM audit_log')).rows.map((r: any) => r.user_id)).toEqual([user]);
  await app.request('/me', { method: 'DELETE' });
  expect((await db.execute('SELECT action, user_id FROM audit_log')).rows.map((r: any) => [r.action, r.user_id])).toEqual([['DELETE', null]]);
});
