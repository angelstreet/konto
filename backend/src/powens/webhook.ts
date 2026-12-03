import { createHash, createHmac, timingSafeEqual } from 'crypto';

/**
 * Powens signs webhooks as
 *   BASE64(HMAC_SHA256("<METHOD>.<path>.<BI-Signature-Date>.<raw body>", secret))
 * and sends the digest in `BI-Signature` with the timestamp in `BI-Signature-Date`.
 * `<path>` is the path of the URL registered in the console, not the host.
 * https://docs.powens.com/documentation/integration-guides/webhooks
 */
export function powensSignatureMessage(method: string, endpoint: string, date: string, rawBody: string): string {
  return `${method.toUpperCase()}.${endpoint}.${date}.${rawBody}`;
}

export function computePowensSignature(secret: string, method: string, endpoint: string, date: string, rawBody: string): string {
  return createHmac('sha256', secret)
    .update(powensSignatureMessage(method, endpoint, date, rawBody), 'utf8')
    .digest('base64');
}

export type SignatureFailure = 'missing-signature' | 'missing-date' | 'invalid-date' | 'stale' | 'mismatch';

export type SignatureResult =
  | { ok: true; endpoint: string }
  | { ok: false; reason: SignatureFailure };

/**
 * Extra signed paths from `POWENS_WEBHOOK_PATH`. A candidate is only tried when
 * it names the same event as the request, so a captured sync signature cannot
 * authorize the delete route.
 */
export function powensSignedEndpoints(requestPath: string, configured: string | undefined | null): string[] {
  const paths = [requestPath];
  if (!configured) return paths;
  const slug = lastPathSegment(requestPath);
  for (const candidate of configured.split(',').map((s) => s.trim()).filter(Boolean)) {
    if (lastPathSegment(candidate) !== slug) continue;
    if (!paths.includes(candidate)) paths.push(candidate);
  }
  return paths;
}

function lastPathSegment(path: string): string {
  const parts = path.split('/').filter(Boolean);
  return parts[parts.length - 1] || '';
}

export function verifyPowensWebhookSignature(input: {
  secret: string;
  method: string;
  endpoints: string[];
  dateHeader: string | undefined;
  signatureHeader: string | undefined;
  rawBody: string;
  now?: Date;
  toleranceSeconds?: number;
}): SignatureResult {
  const signature = input.signatureHeader?.trim() ?? '';
  const date = input.dateHeader?.trim() ?? '';
  if (!signature) return { ok: false, reason: 'missing-signature' };
  if (!date) return { ok: false, reason: 'missing-date' };

  const signedAt = Date.parse(date);
  if (Number.isNaN(signedAt)) return { ok: false, reason: 'invalid-date' };

  const now = (input.now ?? new Date()).getTime();
  const toleranceMs = (input.toleranceSeconds ?? 300) * 1000;
  if (Math.abs(now - signedAt) > toleranceMs) return { ok: false, reason: 'stale' };

  const provided = decodeStandardBase64(signature);
  if (!provided || provided.length !== 32) return { ok: false, reason: 'mismatch' };

  for (const endpoint of input.endpoints) {
    const expected = createHmac('sha256', input.secret)
      .update(powensSignatureMessage(input.method, endpoint, date, input.rawBody))
      .digest();
    if (expected.length === provided.length && timingSafeEqual(expected, provided)) {
      return { ok: true, endpoint };
    }
  }
  return { ok: false, reason: 'mismatch' };
}

function decodeStandardBase64(value: string): Buffer | null {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return null;
  const buf = Buffer.from(value, 'base64');
  if (buf.length === 0) return null;
  const canonical = buf.toString('base64').replace(/=+$/, '');
  if (canonical !== value.replace(/=+$/, '')) return null;
  return buf;
}

/** States that mean the account holder has to act before Powens can sync again. */
export const POWENS_USER_ACTION_STATES = new Set([
  'scarequired',
  'webauthrequired',
  'additionalinformationneeded',
  'decoupled',
  'validating',
  'actionneeded',
  'passwordexpired',
  'wrongpass',
]);

/**
 * Bank-side or Powens-side failures. The next sync may succeed with no action
 * from the user, so they must not raise the re-auth badge.
 */
export const POWENS_TRANSIENT_STATES = new Set([
  'ratelimiting',
  'websiteunavailable',
  'bug',
  'notsupported',
]);

/**
 * True when this Powens `state` should light the re-auth badge.
 * Unknown future states count too: Powens tells integrators to treat a state
 * they do not recognise as something the server cannot clear on its own.
 */
export function powensStateNeedsAuth(state: string | null | undefined): boolean {
  const normalized = (state ?? '').trim().toLowerCase();
  if (!normalized) return false;
  if (POWENS_TRANSIENT_STATES.has(normalized)) return false;
  if (POWENS_USER_ACTION_STATES.has(normalized)) return true;
  return true;
}

/** Powens datetimes arrive as `YYYY-MM-DD HH:MM:SS` or ISO-8601. */
export function parsePowensDate(value: string | null | undefined): Date | null {
  if (value == null) return null;
  const trimmed = String(value).trim();
  if (!trimmed) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const parsed = Date.parse(`${trimmed}T23:59:59Z`);
    return Number.isNaN(parsed) ? null : new Date(parsed);
  }
  const iso = trimmed.includes('T') ? trimmed : trimmed.replace(' ', 'T');
  const withZone = /[zZ]|[+-]\d{2}:?\d{2}$/.test(iso) ? iso : `${iso}Z`;
  const parsed = Date.parse(withZone);
  return Number.isNaN(parsed) ? null : new Date(parsed);
}

export function isPowensConsentExpired(expire: string | null | undefined, now: Date = new Date()): boolean {
  const parsed = parsePowensDate(expire);
  if (!parsed) return false;
  return parsed.getTime() <= now.getTime();
}

export function pickPowensState(connection: any): string | null {
  const candidates: string[] = [];
  const direct = connection?.state ?? connection?.error;
  if (direct != null && String(direct).trim() !== '') candidates.push(String(direct).trim());
  for (const source of connection?.sources || []) {
    const sourceState = source?.state ?? source?.error;
    if (sourceState != null && String(sourceState).trim() !== '') candidates.push(String(sourceState).trim());
  }
  return candidates.find((state) => powensStateNeedsAuth(state)) ?? candidates[0] ?? null;
}

/** Connection `expire` is the latest source expiry. Fall back to that max. */
export function pickPowensExpire(connection: any): string | null {
  if (connection?.expire != null && String(connection.expire).trim() !== '') return String(connection.expire);
  let best: { raw: string; time: number } | null = null;
  for (const source of connection?.sources || []) {
    for (const key of ['expire', 'access_expire'] as const) {
      const raw = source?.[key];
      if (raw == null || String(raw).trim() === '') continue;
      const parsed = parsePowensDate(String(raw));
      if (!parsed) continue;
      if (!best || parsed.getTime() > best.time) best = { raw: String(raw), time: parsed.getTime() };
    }
  }
  return best?.raw ?? null;
}

export function assessPowensConnection(connection: any, now: Date = new Date()): {
  providerState: string | null;
  expire: string | null;
  needsUserAction: boolean;
  consentExpired: boolean;
} {
  const providerState = pickPowensState(connection);
  const expire = pickPowensExpire(connection);
  const consentExpired = isPowensConsentExpired(expire, now);
  return {
    providerState,
    expire,
    consentExpired,
    needsUserAction: powensStateNeedsAuth(providerState) || consentExpired,
  };
}

export function powensWebhookDedupeKey(payload: any, rawBody: string): string {
  if (payload && payload.id_webhook_data != null && String(payload.id_webhook_data).trim() !== '') {
    return `id:${payload.id_webhook_data}`;
  }
  return `body:${createHash('sha256').update(rawBody).digest('hex')}`;
}

export interface SqlExecutor {
  execute(stmt: { sql: string; args?: any[] }): Promise<{ rows: any[] }>;
}

export interface PowensWebhookResult {
  duplicate: boolean;
  ignored: boolean;
  matched: boolean;
  needsUserAction: boolean;
  connectionId: string | null;
  accountsUpdated: number;
  transactionsUpserted: number;
}

const KNOWN_EVENTS = new Set(['connection-synced', 'connection-deleted', 'account-synced']);

/**
 * Apply one verified Powens webhook.
 *
 * `CONNECTION_SYNCED` carries `connection.state` (`SCARequired`, `wrongpass`, …)
 * and `connection.expire`. Those land on the existing bank connection and on
 * `bank_accounts.sca_required`, which is what the accounts screen already reads.
 * Status stays `active` so the daily cron keeps syncing that connection.
 * `CONNECTION_DELETED` is the exception: status becomes `deleted`, and the cron
 * (which selects `active`) leaves it alone.
 *
 * Accounts and transactions are updated only when Konto already has the row.
 * New accounts still arrive through the bank callback and the cron sync.
 */
export async function applyPowensWebhook(
  db: SqlExecutor,
  input: { event: string; payload: any; dedupeKey: string; now?: Date },
): Promise<PowensWebhookResult> {
  const now = input.now ?? new Date();
  const empty: PowensWebhookResult = {
    duplicate: false,
    ignored: false,
    matched: false,
    needsUserAction: false,
    connectionId: null,
    accountsUpdated: 0,
    transactionsUpserted: 0,
  };

  const seen = await db.execute({
    sql: 'SELECT dedupe_key FROM powens_webhook_events WHERE dedupe_key = ? LIMIT 1',
    args: [input.dedupeKey],
  });
  if (seen.rows.length > 0) return { ...empty, duplicate: true };

  if (!KNOWN_EVENTS.has(input.event)) {
    await rememberDelivery(db, input.dedupeKey, input.event, null);
    return { ...empty, ignored: true };
  }

  if (input.event === 'connection-deleted') {
    const ids = deletedConnectionIds(input.payload);
    let matched = false;
    for (const connectionId of ids) {
      const hit = await markConnectionDeleted(db, connectionId, now);
      matched = matched || hit;
    }
    const connectionId = ids[0] ?? null;
    await rememberDelivery(db, input.dedupeKey, input.event, connectionId);
    return { ...empty, matched, needsUserAction: matched, connectionId };
  }

  const connection = readSyncedConnection(input.event, input.payload);
  if (!connection) {
    await rememberDelivery(db, input.dedupeKey, input.event, null);
    return { ...empty, ignored: true };
  }

  const assessment = assessPowensConnection(connection.raw, now);
  let userIds = connection.id ? await loadConnectionUserIds(db, connection.id) : [];
  if (userIds.length === 0) {
    userIds = await userIdsForAccounts(db, connection.accounts);
  }
  const matched = userIds.length > 0;

  if (matched && connection.id && connection.updatesConnection) {
    // Stay `active` on a user-action state. The cron only selects active rows;
    // it is the fallback when a webhook is missed, and a token refresh still
    // has to run. `deleted` is reserved for CONNECTION_DELETED.
    await db.execute({
      sql: `UPDATE bank_connections
            SET provider_state = ?,
                consent_expires_at = ?,
                provider_auth_mechanism = COALESCE(?, provider_auth_mechanism),
                provider_name = COALESCE(?, provider_name),
                last_sync = ?,
                status = 'active'
            WHERE powens_connection_id = ? AND status != 'replaced'`,
      args: [
        assessment.providerState,
        assessment.expire,
        connection.authMechanism,
        connection.bankName,
        now.toISOString(),
        connection.id,
      ],
    });
  }

  let accountsUpdated = 0;
  let transactionsUpserted = 0;
  const sca = connection.updatesConnection ? (assessment.needsUserAction ? 1 : 0) : null;
  const healthySyncAt = connection.updatesConnection && assessment.needsUserAction ? null : now.toISOString();

  for (const userId of userIds) {
    if (connection.id && connection.updatesConnection) {
      await db.execute({
        sql: `UPDATE bank_accounts SET sca_required = ?
              WHERE user_id = ? AND provider = 'powens' AND provider_connection_id = ?`,
        args: [sca, userId, connection.id],
      });
    }

    for (const account of connection.accounts) {
      const applied = await applyAccountPayload(db, userId, connection.id, account, sca, healthySyncAt);
      accountsUpdated += applied.updated ? 1 : 0;
      transactionsUpserted += applied.transactions;
    }
  }

  await rememberDelivery(db, input.dedupeKey, input.event, connection.id || null);
  return {
    duplicate: false,
    ignored: false,
    matched,
    needsUserAction: connection.updatesConnection ? assessment.needsUserAction : false,
    connectionId: connection.id || null,
    accountsUpdated,
    transactionsUpserted,
  };
}

async function markConnectionDeleted(db: SqlExecutor, connectionId: string, now: Date): Promise<boolean> {
  const existing = await db.execute({
    sql: `SELECT id, user_id FROM bank_connections
          WHERE powens_connection_id = ? AND status != 'replaced'`,
    args: [connectionId],
  });
  if (existing.rows.length === 0) return false;

  await db.execute({
    sql: `UPDATE bank_connections
          SET status = 'deleted', provider_state = 'deleted', last_sync = ?
          WHERE powens_connection_id = ? AND status != 'replaced'`,
    args: [now.toISOString(), connectionId],
  });

  const userIds = [...new Set(existing.rows.map((row) => Number(row.user_id)))];
  for (const userId of userIds) {
    await db.execute({
      sql: `UPDATE bank_accounts SET sca_required = 1
            WHERE user_id = ? AND provider = 'powens' AND provider_connection_id = ?`,
      args: [userId, connectionId],
    });
  }
  return true;
}

async function loadConnectionUserIds(db: SqlExecutor, connectionId: string): Promise<number[]> {
  const rows = await db.execute({
    sql: `SELECT user_id FROM bank_connections
          WHERE powens_connection_id = ? AND status != 'replaced'`,
    args: [connectionId],
  });
  return distinctUserIds(rows.rows);
}

async function userIdsForAccounts(db: SqlExecutor, accounts: any[]): Promise<number[]> {
  const ids: number[] = [];
  for (const account of accounts) {
    if (account?.id == null) continue;
    const found = await db.execute({
      sql: `SELECT user_id FROM bank_accounts
            WHERE provider = 'powens' AND provider_account_id = ?`,
      args: [String(account.id)],
    });
    ids.push(...distinctUserIds(found.rows));
  }
  return [...new Set(ids)];
}

function distinctUserIds(rows: any[]): number[] {
  return [...new Set(rows.map((row) => Number(row.user_id)).filter((id) => Number.isFinite(id)))];
}

async function applyAccountPayload(
  db: SqlExecutor,
  userId: number,
  connectionId: string,
  account: any,
  sca: number | null,
  healthySyncAt: string | null,
): Promise<{ updated: boolean; transactions: number }> {
  if (account?.id == null || account?.disabled) return { updated: false, transactions: 0 };
  const providerAccountId = String(account.id);
  const found = await db.execute({
    sql: `SELECT id FROM bank_accounts
          WHERE user_id = ? AND provider = 'powens' AND provider_account_id = ?`,
    args: [userId, providerAccountId],
  });
  if (found.rows.length === 0) return { updated: false, transactions: 0 };

  const bankAccountId = Number(found.rows[0].id);
  const balance = numericOrNull(account.balance);
  await db.execute({
    sql: `UPDATE bank_accounts
          SET balance = COALESCE(?, balance),
              sca_required = COALESCE(?, sca_required),
              provider_connection_id = COALESCE(?, provider_connection_id),
              last_sync = COALESCE(?, last_sync)
          WHERE id = ?`,
    args: [balance, sca, connectionId || null, healthySyncAt, bankAccountId],
  });

  let transactions = 0;
  const txs = Array.isArray(account.transactions) ? account.transactions : [];
  for (const tx of txs) {
    const baseLabel = String(tx?.original_wording || tx?.wording || '').trim();
    const date = tx?.date || tx?.rdate || null;
    const amount = numericOrNull(tx?.value);
    if (!date || amount == null) continue;
    const fallbackKey = `${bankAccountId}|${date}|${amount}|${baseLabel}`;
    const txHash = tx?.id != null
      ? `powens_${tx.id}`
      : `powens_f_${createHash('sha256').update(fallbackKey).digest('hex').slice(0, 20)}`;
    await db.execute({
      sql: `INSERT INTO transactions (bank_account_id, date, amount, label, category, tx_hash)
            VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT(bank_account_id, tx_hash) DO UPDATE SET
              date = excluded.date, amount = excluded.amount, label = excluded.label, category = excluded.category`,
      args: [bankAccountId, date, amount, baseLabel || null, tx?.category?.name || null, txHash],
    });
    transactions++;
  }

  const investments = Array.isArray(account.investments) ? account.investments : [];
  for (const inv of investments) {
    if (!inv?.code) continue;
    const unitValue = Number(inv.original_unitvalue || inv.unitvalue || 0);
    const unitPrice = Number(inv.unitprice || 0);
    const quantity = Number(inv.quantity || 0);
    const [diff, diffPercent] = investmentDiff(unitValue, unitPrice, quantity, Number(inv.diff || 0), Number(inv.diff_percent || 0));
    await db.execute({
      sql: `INSERT INTO investments (bank_account_id, provider_investment_id, label, isin_code, code_type, quantity, unit_price, unit_value, valuation, diff, diff_percent, portfolio_share, currency, vdate, last_update)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(bank_account_id, isin_code) DO UPDATE SET
              label = excluded.label, quantity = excluded.quantity, unit_price = excluded.unit_price,
              unit_value = excluded.unit_value, valuation = excluded.valuation, diff = excluded.diff,
              diff_percent = excluded.diff_percent, portfolio_share = excluded.portfolio_share,
              vdate = excluded.vdate, last_update = excluded.last_update`,
      args: [
        bankAccountId,
        inv.id == null ? null : String(inv.id),
        inv.label || 'Unknown',
        inv.code,
        inv.code_type || 'ISIN',
        quantity,
        unitPrice,
        unitValue,
        Number(inv.valuation || 0),
        diff,
        diffPercent,
        Number(inv.portfolio_share || 0),
        inv.original_currency?.id || 'EUR',
        inv.vdate || null,
        inv.last_update || new Date().toISOString(),
      ],
    });
  }

  return { updated: true, transactions };
}

function investmentDiff(unitValue: number, unitPrice: number, quantity: number, apiDiff: number, apiDiffPercent: number): [number, number] {
  const diff = apiDiff !== 0 ? apiDiff : (unitPrice > 0 ? (unitValue - unitPrice) * quantity : 0);
  const diffPercent = apiDiffPercent !== 0 ? apiDiffPercent : (unitPrice > 0 ? ((unitValue / unitPrice) - 1) * 100 : 0);
  return [diff, diffPercent];
}

function numericOrNull(value: unknown): number | null {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

type SyncedConnection = {
  id: string;
  raw: any;
  bankName: string | null;
  authMechanism: string | null;
  accounts: any[];
  /** False when the payload has an account but no connection object, so state columns stay as they are. */
  updatesConnection: boolean;
};

function readSyncedConnection(event: string, payload: any): SyncedConnection | null {
  const raw = payload?.connection ?? null;
  if (event === 'account-synced' && raw?.id == null && payload?.account?.id != null) {
    const account = payload.account;
    return {
      id: account.id_connection == null ? '' : String(account.id_connection),
      raw: account,
      bankName: null,
      authMechanism: null,
      accounts: [account],
      updatesConnection: false,
    };
  }
  if (raw?.id == null) return null;

  const connector = raw.connector || {};
  const accounts = Array.isArray(raw.accounts) ? [...raw.accounts] : [];
  if (event === 'account-synced' && payload?.account?.id != null) {
    const already = accounts.some((account) => String(account?.id) === String(payload.account.id));
    if (!already) accounts.push(payload.account);
  }

  return {
    id: String(raw.id),
    raw,
    bankName: connector.name ? String(connector.name).trim() || null : null,
    authMechanism: connector.auth_mechanism ? String(connector.auth_mechanism).trim() || null : null,
    accounts,
    updatesConnection: true,
  };
}

function deletedConnectionIds(payload: any): string[] {
  const ids: string[] = [];
  if (payload?.connection?.id != null) ids.push(String(payload.connection.id));
  if (Array.isArray(payload?.connections)) {
    for (const connection of payload.connections) {
      if (connection?.id != null) ids.push(String(connection.id));
    }
  }
  // Some deletions post the connection object itself (id_user / id_connector set).
  if (payload?.id != null && (payload.id_user != null || payload.id_connector != null)) {
    ids.push(String(payload.id));
  }
  return [...new Set(ids)];
}

async function rememberDelivery(db: SqlExecutor, dedupeKey: string, event: string, connectionId: string | null): Promise<void> {
  try {
    await db.execute({
      sql: `INSERT INTO powens_webhook_events (dedupe_key, event_type, powens_connection_id)
            VALUES (?, ?, ?)`,
      args: [dedupeKey, event, connectionId],
    });
  } catch (err: any) {
    if (!/unique/i.test(String(err?.message || err))) throw err;
  }
}
