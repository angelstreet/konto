/**
 * Coinbase App OAuth2 (https://docs.cdp.coinbase.com/coinbase-app/oauth2-integration).
 *
 * Authorize and token calls go to login.coinbase.com. Account reads go to
 * api.coinbase.com/v2. Refresh tokens are single-use, so every refresh stores
 * the new refresh token. The callback is a browser redirect with no Konto
 * session, so the user id travels in oauth_states, not in getUserId().
 */
import { randomBytes } from 'node:crypto';
import { encrypt } from './crypto.js';

export const COINBASE_AUTHORIZE_URL = 'https://login.coinbase.com/oauth2/auth';
export const COINBASE_TOKEN_URL = 'https://login.coinbase.com/oauth2/token';
export const COINBASE_API_ORIGIN = 'https://api.coinbase.com';

/** Scopes the authorize URL requests. offline_access is what returns a refresh token. */
export const COINBASE_OAUTH_SCOPES = [
  'wallet:accounts:read',
  'wallet:user:read',
  'offline_access',
] as const;

const STATE_TTL_SQL = "datetime('now', '-10 minutes')";
const ACCOUNT_PAGE_CAP = 20;

export interface SqlClient {
  execute(query: { sql: string; args?: any[] }): Promise<{ rows: any[]; lastInsertRowid?: number | bigint | null }>;
}

export class CoinbaseOAuthError extends Error {
  status: number;
  constructor(message: string, status = 502) {
    super(message);
    this.name = 'CoinbaseOAuthError';
    this.status = status;
  }
}

export interface CoinbaseToken {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

export interface OAuthConnection {
  id: number;
  user_id: number;
  access_token: string;
  refresh_token: string | null;
  expires_at: string | null;
}

export interface SyncedCoinbaseAccount {
  id: number;
  name: string;
  bank_name: 'Coinbase';
  balance: number;
  currency: string;
  balance_native: number | null;
  type: 'investment';
  subtype: 'crypto';
  provider: 'coinbase';
  usage: 'personal';
  last_sync: string;
}

export function coinbaseRedirectUri(): string {
  const explicit = process.env.COINBASE_REDIRECT_URI?.trim();
  if (explicit) return explicit;
  const appUrl = process.env.APP_URL?.trim().replace(/\/$/, '');
  if (appUrl) return `${appUrl}/api/coinbase-callback`;
  return 'http://localhost:5004/api/coinbase-callback';
}

export function coinbaseConfig(): { clientId: string; clientSecret: string; redirectUri: string } {
  return {
    clientId: process.env.COINBASE_CLIENT_ID?.trim() || '',
    clientSecret: process.env.COINBASE_CLIENT_SECRET?.trim() || '',
    redirectUri: coinbaseRedirectUri(),
  };
}

export function buildCoinbaseAuthorizeUrl(params: {
  clientId: string;
  redirectUri: string;
  state: string;
  scopes?: readonly string[];
}): string {
  const query = new URLSearchParams({
    response_type: 'code',
    client_id: params.clientId,
    redirect_uri: params.redirectUri,
    state: params.state,
    scope: (params.scopes ?? COINBASE_OAUTH_SCOPES).join(','),
  });
  return `${COINBASE_AUTHORIZE_URL}?${query.toString()}`;
}

function coinbaseErrorMessage(data: any, status: number, fallback: string): string {
  return data?.error_description || data?.error || data?.errors?.[0]?.message || data?.message || `${fallback} (${status})`;
}

async function postTokenForm(body: Record<string, string>): Promise<any> {
  const res = await fetch(COINBASE_TOKEN_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: new URLSearchParams(body).toString(),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new CoinbaseOAuthError(coinbaseErrorMessage(data, res.status, 'Coinbase token request failed'));
  }
  return data;
}

function tokenFromResponse(data: any, fallbackRefresh: string | null): CoinbaseToken {
  if (!data?.access_token) {
    throw new CoinbaseOAuthError('Coinbase token response had no access_token');
  }
  const refreshToken = data.refresh_token || fallbackRefresh;
  if (!refreshToken) {
    throw new CoinbaseOAuthError('Coinbase did not return a refresh token. Allow offline access and try again.');
  }
  const expiresIn = Number(data.expires_in);
  return {
    accessToken: String(data.access_token),
    refreshToken: String(refreshToken),
    expiresIn: Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 3600,
  };
}

export async function exchangeCoinbaseCode(params: {
  code: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}): Promise<CoinbaseToken> {
  const data = await postTokenForm({
    grant_type: 'authorization_code',
    code: params.code,
    client_id: params.clientId,
    client_secret: params.clientSecret,
    redirect_uri: params.redirectUri,
  });
  return tokenFromResponse(data, null);
}

export async function refreshCoinbaseToken(params: {
  refreshToken: string;
  clientId: string;
  clientSecret: string;
}): Promise<CoinbaseToken> {
  const data = await postTokenForm({
    grant_type: 'refresh_token',
    refresh_token: params.refreshToken,
    client_id: params.clientId,
    client_secret: params.clientSecret,
  });
  return tokenFromResponse(data, params.refreshToken);
}

export function expiresAtFrom(expiresIn: number, now = Date.now()): string {
  return new Date(now + expiresIn * 1000).toISOString();
}

/** True when the access token is missing an expiry or is inside the 60s skew. */
export function coinbaseAccessExpired(expiresAt: string | null, now = Date.now()): boolean {
  if (!expiresAt) return true;
  const at = new Date(expiresAt).getTime();
  if (Number.isNaN(at)) return true;
  return at <= now + 60_000;
}

export async function fetchCoinbaseAccounts(accessToken: string): Promise<any[]> {
  const accounts: any[] = [];
  let next: string | null = '/v2/accounts?limit=100';
  const seen = new Set<string>();
  for (let page = 0; page < ACCOUNT_PAGE_CAP && next; page++) {
    if (seen.has(next)) break;
    seen.add(next);
    const url: string = next.startsWith('http')
      ? next
      : `${COINBASE_API_ORIGIN}${next.startsWith('/') ? next : `/${next}`}`;
    const res: Response = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
    });
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new CoinbaseOAuthError(coinbaseErrorMessage(data, res.status, 'Coinbase accounts request failed'));
    }
    accounts.push(...(data.data || []));
    const nextUri: unknown = data?.pagination?.next_uri;
    next = typeof nextUri === 'string' && nextUri ? nextUri : null;
  }
  return accounts;
}

/**
 * Units of each currency per 1 EUR, from Coinbase's own exchange-rate feed.
 * EUR value of a quantity is quantity / rates[code]. Missing feed → { EUR: 1 }.
 */
export async function fetchCoinbaseEurPerUnit(): Promise<Record<string, number>> {
  try {
    const res = await fetch(`${COINBASE_API_ORIGIN}/v2/exchange-rates?currency=EUR`, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return { EUR: 1 };
    const data = await res.json() as any;
    const rates: Record<string, number> = { EUR: 1 };
    for (const [code, raw] of Object.entries(data?.data?.rates || {})) {
      const n = parseFloat(String(raw));
      if (Number.isFinite(n) && n > 0) rates[code] = n;
    }
    return rates;
  } catch {
    return { EUR: 1 };
  }
}

/**
 * Coinbase's EUR valuation of one wallet.
 * Prefers native_balance when Coinbase already quoted EUR, otherwise converts
 * the token quantity with the exchange-rate table above.
 */
export function coinbaseBalanceEur(acc: any, unitsPerEur: Record<string, number>): number | null {
  const qty = parseFloat(acc?.balance?.amount || '0');
  const code = acc?.balance?.currency || acc?.currency?.code || '';
  if (!code) return null;
  if (code === 'EUR') return Number.isFinite(qty) ? qty : null;
  const native = acc?.native_balance;
  if (native?.currency === 'EUR' && native.amount != null && native.amount !== '') {
    const n = parseFloat(native.amount);
    if (Number.isFinite(n)) return n;
  }
  const perEur = unitsPerEur[code];
  if (perEur && Number.isFinite(qty)) return qty / perEur;
  if (native?.currency && unitsPerEur[native.currency] && native.amount != null && native.amount !== '') {
    const n = parseFloat(native.amount);
    if (Number.isFinite(n)) return n / unitsPerEur[native.currency];
  }
  return null;
}

export function cleanCoinbaseAccountName(rawName: string | undefined, currency: string): string {
  const raw = rawName || currency;
  return raw.replace(/\s*Wallet$/i, '').replace(/^Portefeuille en\s*/i, '').replace(/\s*staké$/i, '').trim() || currency;
}

async function isExcludedCoinbaseAccount(db: SqlClient, userId: number, providerAccountId: string): Promise<boolean> {
  try {
    const res = await db.execute({
      sql: `SELECT 1 FROM excluded_provider_accounts
            WHERE user_id = ? AND provider = 'coinbase'
              AND provider_account_id IS NOT NULL AND provider_account_id = ?
            LIMIT 1`,
      args: [userId, providerAccountId],
    });
    return res.rows.length > 0;
  } catch {
    return false;
  }
}

export async function upsertCoinbaseAccounts(
  db: SqlClient,
  userId: number,
  accounts: any[],
  unitsPerEur: Record<string, number>,
): Promise<{ synced: number; accounts: SyncedCoinbaseAccount[] }> {
  const syncedAccounts: SyncedCoinbaseAccount[] = [];
  let synced = 0;
  const now = new Date().toISOString();
  for (const acc of accounts) {
    if (acc?.id == null) continue;
    const providerAccountId = String(acc.id);
    const balance = parseFloat(acc.balance?.amount || '0');
    const safeBalance = Number.isFinite(balance) ? balance : 0;
    const currency = acc.balance?.currency || acc.currency?.code || 'USD';
    if (await isExcludedCoinbaseAccount(db, userId, providerAccountId)) continue;
    const existing = await db.execute({
      sql: "SELECT id FROM bank_accounts WHERE user_id = ? AND provider = 'coinbase' AND provider_account_id = ?",
      args: [userId, providerAccountId],
    });
    if (safeBalance === 0 && existing.rows.length === 0) continue;
    const balanceNative = coinbaseBalanceEur(acc, unitsPerEur);
    const name = cleanCoinbaseAccountName(acc.name, currency);
    let dbId: number;
    if (existing.rows.length === 0) {
      const ins = await db.execute({
        sql: `INSERT INTO bank_accounts (user_id, company_id, provider, provider_account_id, name, bank_name, balance, type, usage, subtype, currency, last_sync, balance_native) VALUES (?, ?, 'coinbase', ?, ?, 'Coinbase', ?, 'investment', 'personal', 'crypto', ?, ?, ?)`,
        args: [userId, null, providerAccountId, name, safeBalance, currency, now, balanceNative],
      });
      dbId = Number(ins.lastInsertRowid);
    } else {
      dbId = Number(existing.rows[0].id);
      await db.execute({
        sql: 'UPDATE bank_accounts SET balance = ?, currency = ?, last_sync = ?, balance_native = ?, name = ? WHERE id = ? AND user_id = ?',
        args: [safeBalance, currency, now, balanceNative, name, dbId, userId],
      });
    }
    if (safeBalance !== 0) {
      synced++;
      syncedAccounts.push({
        id: dbId,
        name,
        bank_name: 'Coinbase',
        balance: safeBalance,
        currency,
        balance_native: balanceNative,
        type: 'investment',
        subtype: 'crypto',
        provider: 'coinbase',
        usage: 'personal',
        last_sync: now,
      });
    }
  }
  return { synced, accounts: syncedAccounts };
}

export async function storeCoinbaseOAuthTokens(db: SqlClient, userId: number, token: CoinbaseToken): Promise<void> {
  await db.execute({
    sql: "UPDATE coinbase_connections SET status = 'inactive' WHERE user_id = ? AND status = 'active'",
    args: [userId],
  });
  await db.execute({
    sql: `INSERT INTO coinbase_connections (user_id, access_token, refresh_token, expires_at, status) VALUES (?, ?, ?, ?, 'active')`,
    args: [userId, encrypt(token.accessToken), encrypt(token.refreshToken), expiresAtFrom(token.expiresIn)],
  });
}

export async function ensureFreshOAuthToken(
  db: SqlClient,
  conn: OAuthConnection,
  clientId: string,
  clientSecret: string,
): Promise<string> {
  if (!coinbaseAccessExpired(conn.expires_at)) return conn.access_token;
  if (!conn.refresh_token) throw new CoinbaseOAuthError('Token refresh failed', 500);
  let refreshed: CoinbaseToken;
  try {
    refreshed = await refreshCoinbaseToken({
      refreshToken: conn.refresh_token,
      clientId,
      clientSecret,
    });
  } catch (err) {
    console.error('Coinbase token refresh failed:', err);
    throw new CoinbaseOAuthError('Token refresh failed', 500);
  }
  await db.execute({
    sql: 'UPDATE coinbase_connections SET access_token = ?, refresh_token = ?, expires_at = ? WHERE id = ?',
    args: [encrypt(refreshed.accessToken), encrypt(refreshed.refreshToken), expiresAtFrom(refreshed.expiresIn), conn.id],
  });
  return refreshed.accessToken;
}

export async function syncCoinbaseOAuth(
  db: SqlClient,
  conn: OAuthConnection,
  clientId: string,
  clientSecret: string,
): Promise<{ synced: number; accounts: SyncedCoinbaseAccount[] }> {
  if (!clientId || !clientSecret) throw new CoinbaseOAuthError('Coinbase not configured', 400);
  const accessToken = await ensureFreshOAuthToken(db, conn, clientId, clientSecret);
  const [accounts, rates] = await Promise.all([
    fetchCoinbaseAccounts(accessToken),
    fetchCoinbaseEurPerUnit(),
  ]);
  return upsertCoinbaseAccounts(db, conn.user_id, accounts, rates);
}

export async function startCoinbaseConnect(
  db: SqlClient,
  userId: number,
): Promise<{ url: string } | { error: string }> {
  const cfg = coinbaseConfig();
  if (!cfg.clientId || !cfg.clientSecret) return { error: 'Coinbase not configured' };
  const state = randomBytes(16).toString('hex');
  await db.execute({ sql: 'INSERT INTO oauth_states (state, user_id) VALUES (?, ?)', args: [state, userId] });
  await db.execute({ sql: `DELETE FROM oauth_states WHERE created_at < ${STATE_TTL_SQL}`, args: [] });
  return {
    url: buildCoinbaseAuthorizeUrl({ clientId: cfg.clientId, redirectUri: cfg.redirectUri, state }),
  };
}

export type CoinbaseCallbackResult =
  | { ok: true; synced: number; warning?: string }
  | { ok: false; status: 400 | 403 | 502; message: string };

export async function finishCoinbaseCallback(
  db: SqlClient,
  query: { code?: string; state?: string; error?: string },
): Promise<CoinbaseCallbackResult> {
  if (query.error) return { ok: false, status: 400, message: query.error };
  if (!query.code) return { ok: false, status: 400, message: 'No authorization code received' };
  if (!query.state) return { ok: false, status: 403, message: 'Invalid or expired session' };

  const stateRes = await db.execute({
    sql: `SELECT user_id FROM oauth_states WHERE state = ? AND created_at >= ${STATE_TTL_SQL}`,
    args: [query.state],
  });
  await db.execute({ sql: 'DELETE FROM oauth_states WHERE state = ?', args: [query.state] });
  if (stateRes.rows.length === 0) return { ok: false, status: 403, message: 'Invalid or expired session' };
  const userId = Number(stateRes.rows[0].user_id);

  const cfg = coinbaseConfig();
  if (!cfg.clientId || !cfg.clientSecret) return { ok: false, status: 400, message: 'Coinbase not configured' };

  let token: CoinbaseToken;
  try {
    token = await exchangeCoinbaseCode({
      code: query.code,
      clientId: cfg.clientId,
      clientSecret: cfg.clientSecret,
      redirectUri: cfg.redirectUri,
    });
  } catch (err: any) {
    return { ok: false, status: 502, message: err?.message || 'Token exchange failed' };
  }

  await storeCoinbaseOAuthTokens(db, userId, token);

  try {
    const [accounts, rates] = await Promise.all([
      fetchCoinbaseAccounts(token.accessToken),
      fetchCoinbaseEurPerUnit(),
    ]);
    const result = await upsertCoinbaseAccounts(db, userId, accounts, rates);
    return { ok: true, synced: result.synced };
  } catch (err) {
    console.error('Failed to fetch Coinbase accounts:', err);
    return { ok: true, synced: 0, warning: 'Balances will appear on the next sync.' };
  }
}
