import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decrypt, encrypt } from '../../backend/src/crypto.js';
import {
  COINBASE_AUTHORIZE_URL,
  COINBASE_OAUTH_SCOPES,
  COINBASE_TOKEN_URL,
  coinbaseBalanceEur,
  coinbaseRedirectUri,
  finishCoinbaseCallback,
  startCoinbaseConnect,
  syncCoinbaseOAuth,
  type SqlClient,
} from '../../backend/src/coinbase-oauth.js';

const ENCRYPTION_KEY = 'ab'.repeat(32);

interface ConnRow {
  id: number;
  user_id: number;
  access_token: string | null;
  refresh_token: string | null;
  expires_at: string | null;
  status: string;
}

interface AccountRow {
  id: number;
  user_id: number;
  provider_account_id: string;
  name: string;
  balance: number;
  currency: string;
  last_sync: string;
  balance_native: number | null;
}

class MemoryDb implements SqlClient {
  states: { state: string; user_id: number; created_at: string }[] = [];
  connections: ConnRow[] = [];
  accounts: AccountRow[] = [];
  excluded = new Set<string>();
  private nextId = 1;

  async execute({ sql, args = [] }: { sql: string; args?: any[] }) {
    const q = sql.replace(/\s+/g, ' ').trim();
    if (q.startsWith('INSERT INTO oauth_states')) {
      this.states.push({ state: args[0], user_id: args[1], created_at: new Date().toISOString() });
      return { rows: [] };
    }
    if (q.startsWith('DELETE FROM oauth_states WHERE created_at')) return { rows: [] };
    if (q.startsWith('DELETE FROM oauth_states WHERE state')) {
      this.states = this.states.filter(s => s.state !== args[0]);
      return { rows: [] };
    }
    if (q.startsWith('SELECT user_id FROM oauth_states')) {
      const row = this.states.find(s => s.state === args[0]);
      if (!row) return { rows: [] };
      const age = Date.now() - new Date(row.created_at).getTime();
      if (age > 10 * 60 * 1000) return { rows: [] };
      return { rows: [{ user_id: row.user_id }] };
    }
    if (q.startsWith('UPDATE coinbase_connections SET status')) {
      for (const c of this.connections) {
        if (c.user_id === args[0] && c.status === 'active') c.status = 'inactive';
      }
      return { rows: [] };
    }
    if (q.startsWith('INSERT INTO coinbase_connections')) {
      const id = this.nextId++;
      this.connections.push({
        id,
        user_id: args[0],
        access_token: args[1],
        refresh_token: args[2],
        expires_at: args[3],
        status: 'active',
      });
      return { rows: [], lastInsertRowid: id };
    }
    if (q.startsWith('UPDATE coinbase_connections SET access_token')) {
      const row = this.connections.find(c => c.id === args[3]);
      if (row) {
        row.access_token = args[0];
        row.refresh_token = args[1];
        row.expires_at = args[2];
      }
      return { rows: [] };
    }
    if (q.includes('FROM excluded_provider_accounts')) {
      const key = `${args[0]}:${args[1]}`;
      return { rows: this.excluded.has(key) ? [{ ok: 1 }] : [] };
    }
    if (q.startsWith('SELECT id FROM bank_accounts')) {
      const row = this.accounts.find(a => a.user_id === args[0] && a.provider_account_id === args[1]);
      return { rows: row ? [{ id: row.id }] : [] };
    }
    if (q.startsWith('INSERT INTO bank_accounts')) {
      const id = this.nextId++;
      this.accounts.push({
        id,
        user_id: args[0],
        provider_account_id: args[2],
        name: args[3],
        balance: args[4],
        currency: args[5],
        last_sync: args[6],
        balance_native: args[7],
      });
      return { rows: [], lastInsertRowid: id };
    }
    if (q.startsWith('UPDATE bank_accounts SET balance')) {
      const row = this.accounts.find(a => a.id === args[5] && a.user_id === args[6]);
      if (row) {
        row.balance = args[0];
        row.currency = args[1];
        row.last_sync = args[2];
        row.balance_native = args[3];
        row.name = args[4];
      }
      return { rows: [] };
    }
    throw new Error(`Unexpected SQL: ${q}`);
  }
}

function restoreEnv(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const btc = {
  id: 'wallet-btc',
  name: 'BTC Wallet',
  type: 'wallet',
  balance: { amount: '1.50000000', currency: 'BTC' },
  native_balance: { amount: '1000.00', currency: 'EUR' },
};
const eth = {
  id: 'wallet-eth',
  name: 'Portefeuille en ETH',
  type: 'wallet',
  balance: { amount: '2.00000000', currency: 'ETH' },
};
const dust = {
  id: 'wallet-usdc',
  name: 'USDC Wallet',
  type: 'wallet',
  balance: { amount: '0', currency: 'USDC' },
};

function installFetch(routes: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    return routes(url, init);
  });
}

describe('Coinbase OAuth', () => {
  const saved = {
    id: process.env.COINBASE_CLIENT_ID,
    secret: process.env.COINBASE_CLIENT_SECRET,
    redirect: process.env.COINBASE_REDIRECT_URI,
    app: process.env.APP_URL,
    key: process.env.DB_ENCRYPTION_KEY,
  };

  beforeEach(() => {
    process.env.COINBASE_CLIENT_ID = 'cb-client';
    process.env.COINBASE_CLIENT_SECRET = 'cb-secret';
    process.env.COINBASE_REDIRECT_URI = 'http://localhost:5004/api/coinbase-callback';
    process.env.APP_URL = 'https://konto.angelstreet.io';
    process.env.DB_ENCRYPTION_KEY = ENCRYPTION_KEY;
  });

  afterEach(() => {
    restoreEnv('COINBASE_CLIENT_ID', saved.id);
    restoreEnv('COINBASE_CLIENT_SECRET', saved.secret);
    restoreEnv('COINBASE_REDIRECT_URI', saved.redirect);
    restoreEnv('APP_URL', saved.app);
    restoreEnv('DB_ENCRYPTION_KEY', saved.key);
    vi.unstubAllGlobals();
  });

  it('keeps an explicit redirect URI when APP_URL is also set', () => {
    expect(coinbaseRedirectUri()).toBe('http://localhost:5004/api/coinbase-callback');
    delete process.env.COINBASE_REDIRECT_URI;
    process.env.APP_URL = 'https://konto.angelstreet.io/';
    expect(coinbaseRedirectUri()).toBe('https://konto.angelstreet.io/api/coinbase-callback');
    delete process.env.APP_URL;
    expect(coinbaseRedirectUri()).toBe('http://localhost:5004/api/coinbase-callback');
  });

  it('refuses to start when credentials are missing', async () => {
    delete process.env.COINBASE_CLIENT_SECRET;
    const db = new MemoryDb();
    await expect(startCoinbaseConnect(db, 7)).resolves.toEqual({ error: 'Coinbase not configured' });
    expect(db.states).toHaveLength(0);
  });

  it('builds the authorize URL and remembers which user started it', async () => {
    const db = new MemoryDb();
    const started = await startCoinbaseConnect(db, 7);
    expect('url' in started).toBe(true);
    if (!('url' in started)) return;
    const url = new URL(started.url);
    expect(`${url.origin}${url.pathname}`).toBe(COINBASE_AUTHORIZE_URL);
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('client_id')).toBe('cb-client');
    expect(url.searchParams.get('redirect_uri')).toBe('http://localhost:5004/api/coinbase-callback');
    expect(url.searchParams.get('scope')).toBe(COINBASE_OAUTH_SCOPES.join(','));
    expect(url.searchParams.get('scope')).toContain('offline_access');
    expect(url.searchParams.get('scope')).toContain('wallet:accounts:read');
    const state = url.searchParams.get('state') || '';
    expect(state.length).toBeGreaterThanOrEqual(8);
    expect(started.url).not.toContain('cb-secret');
    expect(started.url).not.toContain('www.coinbase.com/oauth/authorize');
    expect(db.states).toEqual([{ state, user_id: 7, created_at: db.states[0].created_at }]);
  });

  it('exchanges the code, stores encrypted tokens, and writes balances', async () => {
    const db = new MemoryDb();
    const started = await startCoinbaseConnect(db, 7);
    if (!('url' in started)) throw new Error('connect did not start');
    const state = new URL(started.url).searchParams.get('state');
    const calls: { url: string; body?: string; auth?: string }[] = [];

    installFetch((url, init) => {
      const body = typeof init?.body === 'string' ? init.body : '';
      const headers = new Headers(init?.headers);
      calls.push({ url, body, auth: headers.get('Authorization') || undefined });
      if (url === COINBASE_TOKEN_URL) {
        const form = new URLSearchParams(body);
        expect(form.get('grant_type')).toBe('authorization_code');
        expect(form.get('code')).toBe('auth-code');
        expect(form.get('client_id')).toBe('cb-client');
        expect(form.get('client_secret')).toBe('cb-secret');
        expect(form.get('redirect_uri')).toBe('http://localhost:5004/api/coinbase-callback');
        expect(headers.get('Content-Type')).toContain('application/x-www-form-urlencoded');
        return json({ access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 3600, token_type: 'bearer' });
      }
      if (url === 'https://api.coinbase.com/v2/accounts?limit=100') {
        expect(headers.get('Authorization')).toBe('Bearer access-1');
        return json({
          data: [btc, dust],
          pagination: { next_uri: '/v2/accounts?limit=100&starting_after=wallet-btc' },
        });
      }
      if (url === 'https://api.coinbase.com/v2/accounts?limit=100&starting_after=wallet-btc') {
        return json({ data: [eth], pagination: { next_uri: null } });
      }
      if (url.startsWith('https://api.coinbase.com/v2/exchange-rates')) {
        return json({ data: { currency: 'EUR', rates: { BTC: '0.001', ETH: '0.0005', USD: '1.1' } } });
      }
      throw new Error(`Unexpected Coinbase URL ${url}`);
    });

    const done = await finishCoinbaseCallback(db, { code: 'auth-code', state: state || '' });
    expect(done).toEqual({ ok: true, synced: 2 });
    expect(db.states).toHaveLength(0);

    expect(db.connections).toHaveLength(1);
    const conn = db.connections[0];
    expect(conn.user_id).toBe(7);
    expect(conn.status).toBe('active');
    expect(conn.access_token).not.toBe('access-1');
    expect(decrypt(conn.access_token)).toBe('access-1');
    expect(decrypt(conn.refresh_token)).toBe('refresh-1');
    expect(new Date(conn.expires_at || '').getTime()).toBeGreaterThan(Date.now());

    const btcRow = db.accounts.find(a => a.provider_account_id === 'wallet-btc');
    const ethRow = db.accounts.find(a => a.provider_account_id === 'wallet-eth');
    expect(btcRow).toMatchObject({ user_id: 7, name: 'BTC', balance: 1.5, currency: 'BTC', balance_native: 1000 });
    expect(ethRow).toMatchObject({ name: 'ETH', balance: 2, currency: 'ETH', balance_native: 4000 });
    expect(db.accounts.find(a => a.provider_account_id === 'wallet-usdc')).toBeUndefined();
    expect(calls.some(c => c.url.includes('api.coinbase.com/oauth/token'))).toBe(false);
  });

  it('rejects a callback whose state was not issued, and does not call Coinbase', async () => {
    const db = new MemoryDb();
    installFetch(() => {
      throw new Error('Coinbase should not be called');
    });
    const done = await finishCoinbaseCallback(db, { code: 'auth-code', state: 'not-ours' });
    expect(done).toEqual({ ok: false, status: 403, message: 'Invalid or expired session' });
    expect(db.connections).toHaveLength(0);
  });

  it('does not store tokens when Coinbase refuses the code', async () => {
    const db = new MemoryDb();
    const started = await startCoinbaseConnect(db, 7);
    if (!('url' in started)) throw new Error('connect did not start');
    const state = new URL(started.url).searchParams.get('state') || '';
    installFetch(() => json({ error: 'invalid_grant', error_description: 'The code has expired' }, 400));
    const done = await finishCoinbaseCallback(db, { code: 'bad', state });
    expect(done.ok).toBe(false);
    if (!done.ok) expect(done.message).toBe('The code has expired');
    expect(db.connections).toHaveLength(0);
    expect(db.states).toHaveLength(0);
  });

  it('refreshes an expired token, rotates the single-use refresh token, and updates balances', async () => {
    const db = new MemoryDb();
    db.connections.push({
      id: 4,
      user_id: 7,
      access_token: 'enc-old',
      refresh_token: 'enc-old',
      expires_at: new Date(Date.now() - 60_000).toISOString(),
      status: 'active',
    });
    db.accounts.push({
      id: 9,
      user_id: 7,
      provider_account_id: 'wallet-btc',
      name: 'BTC',
      balance: 1.5,
      currency: 'BTC',
      last_sync: '2020-01-01T00:00:00.000Z',
      balance_native: 1000,
    });

    installFetch((url, init) => {
      const body = typeof init?.body === 'string' ? init.body : '';
      const headers = new Headers(init?.headers);
      if (url === COINBASE_TOKEN_URL) {
        const form = new URLSearchParams(body);
        expect(form.get('grant_type')).toBe('refresh_token');
        expect(form.get('refresh_token')).toBe('refresh-1');
        expect(form.get('client_id')).toBe('cb-client');
        expect(form.get('client_secret')).toBe('cb-secret');
        return json({ access_token: 'access-2', refresh_token: 'refresh-2', expires_in: 3600 });
      }
      if (url.startsWith('https://api.coinbase.com/v2/accounts')) {
        expect(headers.get('Authorization')).toBe('Bearer access-2');
        return json({
          data: [{ ...btc, balance: { amount: '1.25000000', currency: 'BTC' }, native_balance: { amount: '800.00', currency: 'EUR' } }],
          pagination: { next_uri: null },
        });
      }
      if (url.startsWith('https://api.coinbase.com/v2/exchange-rates')) {
        return json({ data: { currency: 'EUR', rates: { BTC: '0.001' } } });
      }
      throw new Error(`Unexpected Coinbase URL ${url}`);
    });

    const result = await syncCoinbaseOAuth(db, {
      id: 4,
      user_id: 7,
      access_token: 'access-1',
      refresh_token: 'refresh-1',
      expires_at: db.connections[0].expires_at,
    }, 'cb-client', 'cb-secret');

    expect(result.synced).toBe(1);
    expect(result.accounts[0]).toMatchObject({ balance: 1.25, balance_native: 800, currency: 'BTC' });
    expect(decrypt(db.connections[0].access_token)).toBe('access-2');
    expect(decrypt(db.connections[0].refresh_token)).toBe('refresh-2');
    expect(db.accounts[0].balance).toBe(1.25);
    expect(db.accounts[0].balance_native).toBe(800);
  });

  it('leaves stored tokens alone when refresh fails', async () => {
    const db = new MemoryDb();
    db.connections.push({
      id: 4,
      user_id: 7,
      access_token: encrypt('access-1'),
      refresh_token: encrypt('refresh-1'),
      expires_at: new Date(Date.now() - 60_000).toISOString(),
      status: 'active',
    });
    installFetch((url) => {
      if (url === COINBASE_TOKEN_URL) return json({ error: 'invalid_grant' }, 400);
      throw new Error(`Unexpected Coinbase URL ${url}`);
    });
    await expect(syncCoinbaseOAuth(db, {
      id: 4,
      user_id: 7,
      access_token: 'access-1',
      refresh_token: 'refresh-1',
      expires_at: db.connections[0].expires_at,
    }, 'cb-client', 'cb-secret')).rejects.toThrow('Token refresh failed');
    expect(decrypt(db.connections[0].access_token)).toBe('access-1');
    expect(decrypt(db.connections[0].refresh_token)).toBe('refresh-1');
  });

  it('does not refresh a token that is still valid', async () => {
    const db = new MemoryDb();
    installFetch((url) => {
      if (url === COINBASE_TOKEN_URL) throw new Error('should not refresh');
      if (url.startsWith('https://api.coinbase.com/v2/accounts')) {
        return json({ data: [eth], pagination: { next_uri: null } });
      }
      if (url.startsWith('https://api.coinbase.com/v2/exchange-rates')) {
        return json({ data: { currency: 'EUR', rates: { ETH: '0.0005' } } });
      }
      throw new Error(`Unexpected Coinbase URL ${url}`);
    });
    const result = await syncCoinbaseOAuth(db, {
      id: 4,
      user_id: 7,
      access_token: 'access-1',
      refresh_token: 'refresh-1',
      expires_at: new Date(Date.now() + 30 * 60_000).toISOString(),
    }, 'cb-client', 'cb-secret');
    expect(result.synced).toBe(1);
    expect(result.accounts[0].balance_native).toBe(4000);
  });

  it('skips a wallet the user excluded and converts a USD native balance', async () => {
    const db = new MemoryDb();
    db.excluded.add('7:wallet-btc');
    installFetch((url) => {
      if (url.startsWith('https://api.coinbase.com/v2/accounts')) {
        return json({
          data: [btc, { id: 'wallet-sol', name: 'SOL Wallet', balance: { amount: '3', currency: 'SOL' }, native_balance: { amount: '110.00', currency: 'USD' } }],
          pagination: {},
        });
      }
      if (url.startsWith('https://api.coinbase.com/v2/exchange-rates')) {
        return json({ data: { currency: 'EUR', rates: { USD: '1.1', BTC: '0.001' } } });
      }
      throw new Error(`Unexpected Coinbase URL ${url}`);
    });
    const result = await syncCoinbaseOAuth(db, {
      id: 4,
      user_id: 7,
      access_token: 'access-1',
      refresh_token: 'refresh-1',
      expires_at: new Date(Date.now() + 30 * 60_000).toISOString(),
    }, 'cb-client', 'cb-secret');
    expect(result.accounts.map(a => a.name)).toEqual(['SOL']);
    expect(result.accounts[0].balance_native).toBeCloseTo(100);
    expect(coinbaseBalanceEur({ balance: { amount: '10', currency: 'EUR' } }, { EUR: 1 })).toBe(10);
  });

  it('wires the Accounts page Coinbase button to the authorize URL', () => {
    const src = readFileSync(new URL('../../frontend/src/pages/Accounts.tsx', import.meta.url), 'utf8');
    expect(src).toContain('const connectCoinbase = async');
    expect(src).toContain('/coinbase/connect-url');
    expect(src).toContain('onClick={connectCoinbase}');
  });
});
