import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Without Clerk there is no login, so the API only answers to known names.

const ENV = ['VERCEL', 'CLERK_SECRET_KEY', 'APP_URL', 'ALLOWED_ORIGINS', 'CORS_ORIGINS', 'TURSO_DATABASE_URL', 'TURSO_AUTH_TOKEN'];
const saved = Object.fromEntries(ENV.map(k => [k, process.env[k]]));
let app: any;
let tempDir: string;
const status = async (Host: string) => (await app.request('/api/preferences', { headers: { Host } })).status;

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'konto-host-'));
  for (const k of ENV) delete process.env[k];
  process.env.VERCEL = '1'; // do not start a server
  process.env.ALLOWED_ORIGINS = 'http://localhost:3004,http://192.0.2.10:3004';
  process.env.TURSO_DATABASE_URL = `file:${join(tempDir, 'test.db')}`;
  const dbMod = await import('../../backend/src/db.js');
  await dbMod.initDatabase();
  await dbMod.migrateDatabase();
  app = (await import('../../backend/src/index.js')).app;
});

afterAll(() => {
  for (const k of ENV) saved[k] === undefined ? delete process.env[k] : (process.env[k] = saved[k]);
  rmSync(tempDir, { recursive: true, force: true });
});

describe('host check without Clerk', () => {
  it('answers to this machine and to listed addresses', async () => {
    for (const host of ['localhost:5004', '127.0.0.1:5004', '[::1]:5004', '192.0.2.10:3004']) expect(await status(host)).toBe(200);
  });
  it('refuses a foreign name pointed at this machine', async () => {
    expect(await status('attacker.example:5004')).toBe(403);
  });
});
