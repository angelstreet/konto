import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createClient } from '@libsql/client';
import app from '../../api/index.js';
import { encrypt, decrypt } from '../../backend/src/crypto.js';

// Synthetic data only — no real tokens, bank names or account data.
const TEST_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const CRON_SECRET = 'synthetic-cron-secret';
const POWENS_DOMAIN = 'powens.example.test';
const REFRESH_URL = `https://${POWENS_DOMAIN}/2.0/auth/token/refresh`;

// Matches the production bank_connections schema (including migrated columns).
// There is deliberately no `provider` column: the handler must use provider_name.
const SCHEMA = `
CREATE TABLE bank_connections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  company_id INTEGER,
  powens_connection_id TEXT,
  powens_token TEXT NOT NULL,
  provider_name TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  last_sync TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  consent_expires_at TEXT,
  provider_state TEXT,
  provider_auth_mechanism TEXT,
  powens_refresh_token TEXT
);
`;

type ConnectionRow = {
  user_id?: number;
  provider_name: string | null;
  powens_connection_id: string | null;
  powens_token: string;
  powens_refresh_token: string | null;
  status?: string;
};

describe('GET /api/cron/refresh-stale-connections', () => {
  let dir: string;
  let dbPath: string;
  let fetchMock: ReturnType<typeof vi.fn>;
  const originalEnv = { ...process.env };

  beforeEach(async () => {
    process.env.CRON_SECRET = CRON_SECRET;
    process.env.POWENS_CLIENT_ID = 'synthetic-client-id';
    process.env.POWENS_CLIENT_SECRET = 'synthetic-client-secret';
    process.env.POWENS_DOMAIN = POWENS_DOMAIN;
    process.env.DB_ENCRYPTION_KEY = TEST_ENCRYPTION_KEY;

    dir = mkdtempSync(join(tmpdir(), 'konto-cron-test-'));
    dbPath = join(dir, 'test.db');
    process.env.TURSO_DATABASE_URL = `file:${dbPath}`;
    process.env.TURSO_AUTH_TOKEN = 'synthetic-turso-token';
    delete process.env.KONTO_DATABASE_URL;
    delete process.env.KONTO_AUTH_TOKEN;

    const setup = createClient({ url: `file:${dbPath}` });
    await setup.executeMultiple(SCHEMA);
    setup.close();

    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    process.env = { ...originalEnv };
    rmSync(dir, { recursive: true, force: true });
  });

  async function insertConnection(row: ConnectionRow): Promise<number> {
    const client = createClient({ url: `file:${dbPath}` });
    const res = await client.execute({
      sql: `INSERT INTO bank_connections
              (user_id, provider_name, powens_connection_id, powens_token,
               powens_refresh_token, status)
            VALUES (?, ?, ?, ?, ?, ?)`,
      args: [
        row.user_id ?? 1,
        row.provider_name,
        row.powens_connection_id,
        row.powens_token,
        row.powens_refresh_token,
        row.status ?? 'active',
      ],
    });
    client.close();
    return Number(res.lastInsertRowid);
  }

  async function readConnection(id: number): Promise<any> {
    const client = createClient({ url: `file:${dbPath}` });
    const res = await client.execute({ sql: 'SELECT * FROM bank_connections WHERE id = ?', args: [id] });
    client.close();
    return res.rows[0] as any;
  }

  function cronRequest(authHeader?: string) {
    const headers: Record<string, string> = {};
    if (authHeader) headers.Authorization = authHeader;
    return app.request('/api/cron/refresh-stale-connections', { headers });
  }

  it('uses the production provider_name schema and returns 200 when there is nothing to refresh', async () => {
    const res = await cronRequest(`Bearer ${CRON_SECRET}`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ refreshed: 0, skipped: 0, errors: 0 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects unauthorized requests and leaves connections untouched', async () => {
    const id = await insertConnection({
      provider_name: 'Example Bank',
      powens_connection_id: 'conn-auth',
      powens_token: encrypt('access-token')!,
      powens_refresh_token: encrypt('refresh-token')!,
    });

    const missing = await cronRequest();
    expect(missing.status).toBe(401);
    const wrong = await cronRequest('Bearer not-the-secret');
    expect(wrong.status).toBe(401);

    expect(fetchMock).not.toHaveBeenCalled();
    const row = await readConnection(id);
    expect(row.status).toBe('active');
    expect(decrypt(row.powens_refresh_token)).toBe('refresh-token');
  });

  it('skips active connections with no refresh token without marking them expired', async () => {
    const id = await insertConnection({
      provider_name: 'Example Bank',
      powens_connection_id: 'conn-no-refresh',
      powens_token: encrypt('access-token')!,
      powens_refresh_token: null,
    });

    const res = await cronRequest(`Bearer ${CRON_SECRET}`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ refreshed: 0, skipped: 1, errors: 0 });
    expect(body.skipped_reasons.no_refresh_token).toBe(1);

    expect(fetchMock).not.toHaveBeenCalled();
    const row = await readConnection(id);
    expect(row.status).toBe('active');
    expect(decrypt(row.powens_token)).toBe('access-token');
    expect(row.powens_refresh_token).toBeNull();
  });

  it('skips connections whose provider is not supported for refresh', async () => {
    const id = await insertConnection({
      provider_name: 'other-provider',
      powens_connection_id: null,
      powens_token: '',
      powens_refresh_token: encrypt('refresh-token')!,
    });

    const res = await cronRequest(`Bearer ${CRON_SECRET}`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ refreshed: 0, skipped: 1, errors: 0 });
    expect(body.skipped_reasons.unsupported_provider).toBe(1);

    expect(fetchMock).not.toHaveBeenCalled();
    const row = await readConnection(id);
    expect(row.status).toBe('active');
    expect(decrypt(row.powens_refresh_token)).toBe('refresh-token');
  });

  it('refreshes an eligible Powens connection with encrypted tokens and keeps it active', async () => {
    const id = await insertConnection({
      provider_name: 'Example Bank',
      powens_connection_id: 'conn-refresh',
      powens_token: encrypt('old-access')!,
      powens_refresh_token: encrypt('old-refresh')!,
    });
    fetchMock.mockResolvedValue(new Response(JSON.stringify({
      access_token: 'new-access',
      refresh_token: 'new-refresh',
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }));

    const res = await cronRequest(`Bearer ${CRON_SECRET}`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ refreshed: 1, skipped: 0, errors: 0 });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(REFRESH_URL);
    expect(init.method).toBe('POST');
    const sent = JSON.parse(init.body);
    expect(sent).toEqual({
      client_id: 'synthetic-client-id',
      client_secret: 'synthetic-client-secret',
      refresh_token: 'old-refresh',
    });

    const row = await readConnection(id);
    expect(row.status).toBe('active');
    expect(decrypt(row.powens_token)).toBe('new-access');
    expect(decrypt(row.powens_refresh_token)).toBe('new-refresh');
  });

  it('treats an explicit powens provider_name as supported', async () => {
    const id = await insertConnection({
      provider_name: 'powens',
      powens_connection_id: 'conn-powens-name',
      powens_token: encrypt('old-access')!,
      powens_refresh_token: encrypt('old-refresh')!,
    });
    fetchMock.mockResolvedValue(new Response(JSON.stringify({
      access_token: 'new-access',
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }));

    const res = await cronRequest(`Bearer ${CRON_SECRET}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ refreshed: 1, skipped: 0, errors: 0 });

    const row = await readConnection(id);
    expect(row.status).toBe('active');
    expect(decrypt(row.powens_token)).toBe('new-access');
    // Powens did not rotate the refresh token, so the old one is kept.
    expect(decrypt(row.powens_refresh_token)).toBe('old-refresh');
  });

  it('does not disconnect an active connection when Powens rejects a refresh', async () => {
    const id = await insertConnection({
      provider_name: 'Example Bank',
      powens_connection_id: 'conn-fail',
      powens_token: encrypt('old-access')!,
      powens_refresh_token: encrypt('old-refresh')!,
    });
    fetchMock.mockResolvedValue(new Response('upstream error', { status: 503 }));

    const res = await cronRequest(`Bearer ${CRON_SECRET}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ refreshed: 0, skipped: 0, errors: 1 });

    const row = await readConnection(id);
    expect(row.status).toBe('active');
    expect(decrypt(row.powens_token)).toBe('old-access');
    expect(decrypt(row.powens_refresh_token)).toBe('old-refresh');
  });
});
