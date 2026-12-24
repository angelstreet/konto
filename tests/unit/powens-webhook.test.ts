import { createHmac } from 'crypto';
import { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import { describe, expect, test } from 'vitest';
import { createPowensWebhookRouter } from '../../backend/src/powens/http.js';
import {
  applyPowensWebhook,
  computePowensSignature,
  isPowensConsentExpired,
  powensSignatureMessage,
  powensSignedEndpoints,
  powensStateNeedsAuth,
  powensWebhookDedupeKey,
  verifyPowensWebhookSignature,
  type SqlExecutor,
} from '../../backend/src/powens/webhook.js';

const SECRET = 'test-secret';
const SIGNED_AT = '2022-06-27T11:08:52.577831Z';
const SYNC_PATH = '/api/powens/webhook/connection-synced';
// Independent of computePowensSignature: HMAC-SHA256 of the documented string, standard base64.
const KNOWN_BODY = '{"id_webhook_data":1,"connection":{"id":5,"state":"SCARequired","expire":"2026-12-01 00:00:00"}}';
const KNOWN_SIGNATURE = 'E+GmPdl5qKapnz8xmxxeUXPvQheaKoZNxzZarTNfQoU=';

function documentedDigest(secret: string, method: string, endpoint: string, date: string, rawBody: string): string {
  const message = `${method}.${endpoint}.${date}.${rawBody}`;
  return createHmac('sha256', secret).update(message).digest('base64');
}

describe('Powens webhook signature', () => {
  test('signs POST, the registered path, the date header, and the raw body', () => {
    const message = powensSignatureMessage('post', SYNC_PATH, SIGNED_AT, KNOWN_BODY);
    expect(message).toBe(`POST.${SYNC_PATH}.${SIGNED_AT}.${KNOWN_BODY}`);
    expect(computePowensSignature(SECRET, 'post', SYNC_PATH, SIGNED_AT, KNOWN_BODY)).toBe(KNOWN_SIGNATURE);
    expect(documentedDigest(SECRET, 'POST', SYNC_PATH, SIGNED_AT, KNOWN_BODY)).toBe(KNOWN_SIGNATURE);
  });

  test('accepts a signature over the raw body, not a re-serialized payload', () => {
    const raw = '{ "id_webhook_data": 7, "connection": { "id": 5 } }';
    const signature = computePowensSignature(SECRET, 'POST', SYNC_PATH, SIGNED_AT, raw);
    const result = verifyPowensWebhookSignature({
      secret: SECRET,
      method: 'POST',
      endpoints: [SYNC_PATH],
      dateHeader: SIGNED_AT,
      signatureHeader: signature,
      rawBody: raw,
      now: new Date(SIGNED_AT),
    });
    expect(result).toEqual({ ok: true, endpoint: SYNC_PATH });

    const reserialized = JSON.stringify(JSON.parse(raw));
    const tampered = verifyPowensWebhookSignature({
      secret: SECRET,
      method: 'POST',
      endpoints: [SYNC_PATH],
      dateHeader: SIGNED_AT,
      signatureHeader: signature,
      rawBody: reserialized,
      now: new Date(SIGNED_AT),
    });
    expect(tampered).toEqual({ ok: false, reason: 'mismatch' });
  });

  test('rejects a missing signature, a missing date, a wrong secret, and a stale date', () => {
    const signature = computePowensSignature(SECRET, 'POST', SYNC_PATH, SIGNED_AT, KNOWN_BODY);
    const base = {
      secret: SECRET,
      method: 'POST',
      endpoints: [SYNC_PATH],
      dateHeader: SIGNED_AT,
      signatureHeader: signature,
      rawBody: KNOWN_BODY,
      now: new Date(SIGNED_AT),
      toleranceSeconds: 300,
    };
    expect(verifyPowensWebhookSignature({ ...base, signatureHeader: undefined }).ok).toBe(false);
    expect(verifyPowensWebhookSignature({ ...base, signatureHeader: '   ' })).toEqual({ ok: false, reason: 'missing-signature' });
    expect(verifyPowensWebhookSignature({ ...base, dateHeader: undefined })).toEqual({ ok: false, reason: 'missing-date' });
    expect(verifyPowensWebhookSignature({ ...base, dateHeader: 'yesterday' })).toEqual({ ok: false, reason: 'invalid-date' });
    expect(verifyPowensWebhookSignature({ ...base, secret: 'other-secret' })).toEqual({ ok: false, reason: 'mismatch' });
    expect(verifyPowensWebhookSignature({
      ...base,
      now: new Date(Date.parse(SIGNED_AT) + 301_000),
    })).toEqual({ ok: false, reason: 'stale' });
    expect(verifyPowensWebhookSignature({
      ...base,
      endpoints: ['/api/powens/webhook/connection-deleted'],
    })).toEqual({ ok: false, reason: 'mismatch' });
  });

  test('a configured path is accepted only for the same event', () => {
    const configured = '/hooks/connection-synced, /hooks/connection-deleted';
    expect(powensSignedEndpoints(SYNC_PATH, configured)).toEqual([SYNC_PATH, '/hooks/connection-synced']);
    expect(powensSignedEndpoints('/api/powens/webhook/connection-deleted', configured)).toEqual([
      '/api/powens/webhook/connection-deleted',
      '/hooks/connection-deleted',
    ]);

    const signature = computePowensSignature(SECRET, 'POST', '/hooks/connection-synced', SIGNED_AT, '{}');
    expect(verifyPowensWebhookSignature({
      secret: SECRET,
      method: 'POST',
      endpoints: powensSignedEndpoints(SYNC_PATH, configured),
      dateHeader: SIGNED_AT,
      signatureHeader: signature,
      rawBody: '{}',
      now: new Date(SIGNED_AT),
    }).ok).toBe(true);
    expect(verifyPowensWebhookSignature({
      secret: SECRET,
      method: 'POST',
      endpoints: powensSignedEndpoints('/api/powens/webhook/connection-deleted', configured),
      dateHeader: SIGNED_AT,
      signatureHeader: signature,
      rawBody: '{}',
      now: new Date(SIGNED_AT),
    })).toEqual({ ok: false, reason: 'mismatch' });
  });
});

describe('Powens connection state', () => {
  test('user-action states need a reconnect; transient bank errors do not', () => {
    for (const state of ['SCARequired', 'wrongpass', 'webauthRequired', 'passwordExpired', 'additionalInformationNeeded', 'actionNeeded', 'decoupled', 'validating']) {
      expect(powensStateNeedsAuth(state)).toBe(true);
    }
    for (const state of ['websiteUnavailable', 'rateLimiting', 'bug', 'notSupported', null, '']) {
      expect(powensStateNeedsAuth(state)).toBe(false);
    }
    expect(powensStateNeedsAuth('someFutureState')).toBe(true);
  });

  test('consent expiry parses Powens datetimes and ignores garbage', () => {
    const now = new Date('2026-06-01T00:00:00Z');
    expect(isPowensConsentExpired('2020-01-01 00:00:00', now)).toBe(true);
    expect(isPowensConsentExpired('2027-01-01T00:00:00Z', now)).toBe(false);
    expect(isPowensConsentExpired('2026-06-01', now)).toBe(false);
    expect(isPowensConsentExpired('not-a-date', now)).toBe(false);
    expect(isPowensConsentExpired(null, now)).toBe(false);
  });
});

function openDb(): SqlExecutor & { get(sql: string, ...args: any[]): any; all(sql: string, ...args: any[]): any[] } {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    CREATE TABLE bank_connections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      powens_connection_id TEXT,
      powens_token TEXT NOT NULL DEFAULT 'token',
      provider_name TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      last_sync TEXT,
      consent_expires_at TEXT,
      provider_state TEXT,
      provider_auth_mechanism TEXT
    );
    CREATE TABLE bank_accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      provider TEXT,
      provider_account_id TEXT,
      provider_connection_id TEXT,
      name TEXT NOT NULL,
      balance REAL DEFAULT 0,
      sca_required INTEGER NOT NULL DEFAULT 0,
      last_sync TEXT
    );
    CREATE TABLE transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      bank_account_id INTEGER NOT NULL,
      date TEXT NOT NULL,
      amount REAL NOT NULL,
      label TEXT,
      category TEXT,
      tx_hash TEXT
    );
    CREATE UNIQUE INDEX idx_transactions_tx_hash ON transactions(bank_account_id, tx_hash);
    CREATE TABLE investments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      bank_account_id INTEGER NOT NULL,
      provider_investment_id TEXT,
      label TEXT NOT NULL,
      isin_code TEXT,
      code_type TEXT,
      quantity REAL,
      unit_price REAL,
      unit_value REAL,
      valuation REAL,
      diff REAL,
      diff_percent REAL,
      portfolio_share REAL,
      currency TEXT,
      vdate TEXT,
      last_update TEXT
    );
    CREATE UNIQUE INDEX idx_investments_unique ON investments(bank_account_id, isin_code);
    CREATE TABLE powens_webhook_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      dedupe_key TEXT NOT NULL UNIQUE,
      event_type TEXT NOT NULL,
      powens_connection_id TEXT,
      received_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
  const executor: SqlExecutor = {
    async execute({ sql, args }) {
      const stmt = sqlite.prepare(sql);
      if (/^\s*select/i.test(sql)) return { rows: stmt.all(...(args ?? [])) as any[] };
      stmt.run(...(args ?? []));
      return { rows: [] };
    },
  };
  return Object.assign(executor, {
    get: (sql: string, ...args: any[]) => sqlite.prepare(sql).get(...args),
    all: (sql: string, ...args: any[]) => sqlite.prepare(sql).all(...args) as any[],
  });
}

const NOW = new Date('2026-06-01T12:00:00Z');

function seed(db: ReturnType<typeof openDb>) {
  db.get(`INSERT INTO bank_connections (user_id, powens_connection_id, status, provider_name) VALUES (1, '42', 'active', 'CIC')`);
  db.get(`INSERT INTO bank_connections (user_id, powens_connection_id, status) VALUES (1, '42', 'replaced')`);
  db.get(`INSERT INTO bank_accounts (user_id, provider, provider_account_id, provider_connection_id, name, balance, sca_required) VALUES (1, 'powens', '7', '42', 'Compte', 1, 0)`);
  db.get(`INSERT INTO bank_accounts (user_id, provider, provider_account_id, provider_connection_id, name, balance, sca_required) VALUES (1, 'powens', '8', '42', 'Livret', 2, 0)`);
}

describe('Powens webhook events', () => {
  test('SCARequired flags every account on the connection and leaves it active for the cron', async () => {
    const db = openDb();
    seed(db);
    const result = await applyPowensWebhook(db, {
      event: 'connection-synced',
      dedupeKey: 'id:1',
      now: NOW,
      payload: {
        id_webhook_data: 1,
        connection: {
          id: 42,
          state: null,
          expire: '2026-08-01 00:00:00',
          connector: { name: 'Crédit Mutuel', auth_mechanism: 'webauth' },
          sources: [{ state: 'SCARequired' }],
          accounts: [{ id: 7, balance: 150.5, id_connection: 42 }],
        },
      },
    });

    expect(result.matched).toBe(true);
    expect(result.needsUserAction).toBe(true);
    expect(result.accountsUpdated).toBe(1);
    const conn = db.get(`SELECT status, provider_state, consent_expires_at, provider_name, provider_auth_mechanism FROM bank_connections WHERE id = 1`);
    expect(conn.status).toBe('active');
    expect(conn.provider_state).toBe('SCARequired');
    expect(conn.consent_expires_at).toBe('2026-08-01 00:00:00');
    expect(conn.provider_name).toBe('Crédit Mutuel');
    expect(conn.provider_auth_mechanism).toBe('webauth');
    expect(db.get(`SELECT status FROM bank_connections WHERE id = 2`).status).toBe('replaced');
    expect(db.get(`SELECT sca_required, balance, last_sync FROM bank_accounts WHERE provider_account_id = '7'`)).toMatchObject({
      sca_required: 1,
      balance: 150.5,
      last_sync: null,
    });
    // The sibling was not in the payload; the connection-level flag still reaches it.
    expect(db.get(`SELECT sca_required FROM bank_accounts WHERE provider_account_id = '8'`).sca_required).toBe(1);
    expect(db.all(`SELECT id FROM bank_accounts`).length).toBe(2);
  });

  test('wrongpass and an already-past consent both require the user', async () => {
    const db = openDb();
    seed(db);
    await applyPowensWebhook(db, {
      event: 'connection-synced',
      dedupeKey: 'id:2',
      now: NOW,
      payload: { id_webhook_data: 2, connection: { id: 42, state: 'wrongpass', expire: '2027-01-01 00:00:00' } },
    });
    expect(db.get(`SELECT provider_state FROM bank_connections WHERE id = 1`).provider_state).toBe('wrongpass');
    expect(db.get(`SELECT sca_required FROM bank_accounts WHERE provider_account_id = '8'`).sca_required).toBe(1);

    const db2 = openDb();
    seed(db2);
    const expired = await applyPowensWebhook(db2, {
      event: 'connection-synced',
      dedupeKey: 'id:3',
      now: NOW,
      payload: { id_webhook_data: 3, connection: { id: 42, state: null, expire: '2020-01-01 00:00:00' } },
    });
    expect(expired.needsUserAction).toBe(true);
    expect(db2.get(`SELECT sca_required FROM bank_accounts WHERE provider_account_id = '7'`).sca_required).toBe(1);
  });

  test('a healthy sync clears the badge, updates balances, and upserts transactions once', async () => {
    const db = openDb();
    seed(db);
    db.get(`UPDATE bank_accounts SET sca_required = 1`);
    const payload = {
      id_webhook_data: 4,
      connection: {
        id: 42,
        state: null,
        expire: '2027-01-01 00:00:00',
        accounts: [{
          id: 7,
          balance: 80,
          transactions: [
            { id: 900, date: '2026-05-02', value: -12.5, wording: 'Boulangerie' },
            { id: 900, date: '2026-05-02', value: -12.5, wording: 'Boulangerie' },
          ],
          investments: [{ id: 3, label: 'World', code: 'IE00B4L5Y983', quantity: 2, unitprice: 10, unitvalue: 12, valuation: 24 }],
        }],
      },
    };
    const first = await applyPowensWebhook(db, { event: 'connection-synced', dedupeKey: powensWebhookDedupeKey(payload, ''), now: NOW, payload });
    expect(first.duplicate).toBe(false);
    expect(first.needsUserAction).toBe(false);
    expect(first.transactionsUpserted).toBe(2);
    expect(db.get(`SELECT sca_required, balance, last_sync FROM bank_accounts WHERE provider_account_id = '7'`)).toMatchObject({
      sca_required: 0,
      balance: 80,
      last_sync: NOW.toISOString(),
    });
    expect(db.all(`SELECT tx_hash, amount, label FROM transactions`)).toEqual([
      { tx_hash: 'powens_900', amount: -12.5, label: 'Boulangerie' },
    ]);
    expect(db.get(`SELECT isin_code, valuation FROM investments`).isin_code).toBe('IE00B4L5Y983');

    db.get(`UPDATE bank_accounts SET balance = 99 WHERE provider_account_id = '7'`);
    const second = await applyPowensWebhook(db, { event: 'connection-synced', dedupeKey: powensWebhookDedupeKey(payload, ''), now: NOW, payload });
    expect(second).toMatchObject({ duplicate: true, matched: false, transactionsUpserted: 0 });
    expect(db.get(`SELECT balance FROM bank_accounts WHERE provider_account_id = '7'`).balance).toBe(99);
    expect(db.all(`SELECT id FROM transactions`).length).toBe(1);
  });

  test('websiteUnavailable does not ask the user to reconnect', async () => {
    const db = openDb();
    seed(db);
    db.get(`UPDATE bank_accounts SET sca_required = 1`);
    const result = await applyPowensWebhook(db, {
      event: 'connection-synced',
      dedupeKey: 'id:5',
      now: NOW,
      payload: { id_webhook_data: 5, connection: { id: 42, state: 'websiteUnavailable', expire: '2027-01-01 00:00:00' } },
    });
    expect(result.needsUserAction).toBe(false);
    expect(db.get(`SELECT provider_state, status FROM bank_connections WHERE id = 1`)).toMatchObject({
      provider_state: 'websiteUnavailable',
      status: 'active',
    });
    expect(db.get(`SELECT sca_required FROM bank_accounts WHERE provider_account_id = '7'`).sca_required).toBe(0);
  });

  test('an unknown Powens account is not created', async () => {
    const db = openDb();
    seed(db);
    const result = await applyPowensWebhook(db, {
      event: 'connection-synced',
      dedupeKey: 'id:6',
      now: NOW,
      payload: {
        id_webhook_data: 6,
        connection: { id: 42, state: null, accounts: [{ id: 999, balance: 5, transactions: [{ id: 1, date: '2026-01-01', value: 1 }] }] },
      },
    });
    expect(result.accountsUpdated).toBe(0);
    expect(result.transactionsUpserted).toBe(0);
    expect(db.all(`SELECT id FROM bank_accounts WHERE provider_account_id = '999'`).length).toBe(0);
    expect(db.all(`SELECT id FROM transactions`).length).toBe(0);
  });

  test('a connection Konto has never seen is acknowledged and not inserted', async () => {
    const db = openDb();
    const result = await applyPowensWebhook(db, {
      event: 'connection-synced',
      dedupeKey: 'id:7',
      now: NOW,
      payload: { id_webhook_data: 7, connection: { id: 404, state: 'SCARequired' } },
    });
    expect(result.matched).toBe(false);
    expect(db.all(`SELECT id FROM bank_connections`).length).toBe(0);
  });

  test('CONNECTION_DELETED marks the live row and leaves the replaced one', async () => {
    const db = openDb();
    seed(db);
    const result = await applyPowensWebhook(db, {
      event: 'connection-deleted',
      dedupeKey: 'id:8',
      now: NOW,
      payload: { id_webhook_data: 8, id: 42, id_user: 9, id_connector: 4 },
    });
    expect(result.matched).toBe(true);
    expect(db.get(`SELECT status, provider_state FROM bank_connections WHERE id = 1`)).toMatchObject({
      status: 'deleted',
      provider_state: 'deleted',
    });
    expect(db.get(`SELECT status FROM bank_connections WHERE id = 2`).status).toBe('replaced');
    expect(db.get(`SELECT sca_required FROM bank_accounts WHERE provider_account_id = '7'`).sca_required).toBe(1);
  });

  test('account-synced without a connection object does not clear an SCA flag', async () => {
    const db = openDb();
    seed(db);
    db.get(`UPDATE bank_accounts SET sca_required = 1 WHERE provider_account_id = '7'`);
    db.get(`UPDATE bank_connections SET provider_state = 'SCARequired' WHERE id = 1`);
    await applyPowensWebhook(db, {
      event: 'account-synced',
      dedupeKey: 'id:9',
      now: NOW,
      payload: { id_webhook_data: 9, account: { id: 7, balance: 40, id_connection: 42 } },
    });
    expect(db.get(`SELECT balance, sca_required FROM bank_accounts WHERE provider_account_id = '7'`)).toMatchObject({
      balance: 40,
      sca_required: 1,
    });
    expect(db.get(`SELECT provider_state, status FROM bank_connections WHERE id = 1`)).toMatchObject({
      provider_state: 'SCARequired',
      status: 'active',
    });
  });
});

function signedRequest(path: string, body: string, secret = SECRET, date = SIGNED_AT) {
  return {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'BI-Signature': computePowensSignature(secret, 'POST', path, date, body),
      'BI-Signature-Date': date,
    },
    body,
  };
}

describe('Powens webhook HTTP', () => {
  function appFor(db: ReturnType<typeof openDb>, secret: string | null = SECRET) {
    const app = new Hono();
    app.route('', createPowensWebhookRouter({
      db,
      secret: () => secret ?? '',
      now: () => new Date(SIGNED_AT),
      toleranceSeconds: () => 300,
    }));
    return app;
  }

  test('rejects unsigned, invalid, and unconfigured requests', async () => {
    const db = openDb();
    const app = appFor(db);
    const unsigned = await app.request(SYNC_PATH, { method: 'POST', body: '{}' });
    expect(unsigned.status).toBe(401);

    const forged = await app.request(SYNC_PATH, {
      method: 'POST',
      headers: { 'BI-Signature': 'aaaa', 'BI-Signature-Date': SIGNED_AT },
      body: '{}',
    });
    expect(forged.status).toBe(401);
    expect(db.all(`SELECT id FROM powens_webhook_events`).length).toBe(0);

    const unconfigured = await appFor(db, null).request(SYNC_PATH, signedRequest(SYNC_PATH, '{}'));
    expect(unconfigured.status).toBe(503);
  });

  test('a signed sync updates the connection and a replay does not', async () => {
    const db = openDb();
    seed(db);
    const app = appFor(db);
    const body = JSON.stringify({
      id_webhook_data: 11,
      connection: { id: 42, state: 'wrongpass', expire: '2027-01-01 00:00:00', accounts: [{ id: 7, balance: 3 }] },
    });
    const first = await app.request(SYNC_PATH, signedRequest(SYNC_PATH, body));
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ ok: true, matched: true, needs_user_action: true, duplicate: false });
    expect(db.get(`SELECT provider_state, status FROM bank_connections WHERE id = 1`)).toMatchObject({
      provider_state: 'wrongpass',
      status: 'active',
    });

    db.get(`UPDATE bank_accounts SET balance = 99 WHERE provider_account_id = '7'`);
    const second = await app.request(SYNC_PATH, signedRequest(SYNC_PATH, body));
    expect(second.status).toBe(200);
    expect(await second.json()).toMatchObject({ duplicate: true });
    expect(db.get(`SELECT balance FROM bank_accounts WHERE provider_account_id = '7'`).balance).toBe(99);
  });

  test('compression and broken JSON are refused after the signature checks out', async () => {
    const db = openDb();
    const app = appFor(db);
    const gzip = await app.request(SYNC_PATH, {
      ...signedRequest(SYNC_PATH, '{}'),
      headers: { ...signedRequest(SYNC_PATH, '{}').headers, 'content-encoding': 'gzip' },
    });
    expect(gzip.status).toBe(415);

    const broken = await app.request(SYNC_PATH, signedRequest(SYNC_PATH, '{'));
    expect(broken.status).toBe(400);
  });

  test('the generic URL treats a connection payload as a sync, and deletion uses its own path', async () => {
    const db = openDb();
    seed(db);
    const app = appFor(db);
    const generic = '/api/powens/webhook';
    const syncBody = JSON.stringify({ id_webhook_data: 12, connection: { id: 42, state: 'SCARequired' } });
    const synced = await app.request(generic, signedRequest(generic, syncBody));
    expect(synced.status).toBe(200);
    expect(db.get(`SELECT provider_state, status FROM bank_connections WHERE id = 1`)).toMatchObject({
      provider_state: 'SCARequired',
      status: 'active',
    });

    const deletePath = '/api/powens/webhook/connection-deleted';
    const deleteBody = JSON.stringify({ id_webhook_data: 13, connection: { id: 42 } });
    const deleted = await app.request(deletePath, signedRequest(deletePath, deleteBody));
    expect(deleted.status).toBe(200);
    expect(db.get(`SELECT status FROM bank_connections WHERE id = 1`).status).toBe('deleted');
    expect(db.get(`SELECT status FROM bank_connections WHERE id = 2`).status).toBe('replaced');
  });
});
