import { Hono } from 'hono';
import { createClient } from '@libsql/client';
import { encrypt, decrypt } from '../backend/src/crypto.js';

const app = new Hono();

// Health - no backend needed
app.get('/api/health', (c) => c.json({ status: 'ok' }));

// ─── Vercel Cron: Powens token refresh ───────────────────────────────────────
// Runs daily at 06:00 UTC via vercel.json crons config.
// Protected by CRON_SECRET env var (set in Vercel project settings).
function isAuthorizedCron(authHeader: string | undefined): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret || !authHeader) return false;
  return authHeader === `Bearer ${secret}`;
}

// bank_connections is Powens' table. provider_name holds the bank's display
// name in production (e.g. "CIC"), while "powens" may also be written there,
// so treat a row as Powens when either says so or it carries Powens identity.
function resolveRefreshProvider(row: any): string | null {
  const declared = String(row?.provider_name ?? '').trim().toLowerCase();
  if (declared === 'powens') return 'powens';
  const hasPowensIdentity = [row?.powens_connection_id, row?.powens_token]
    .some((value) => typeof value === 'string' && value.trim().length > 0);
  if (hasPowensIdentity) return 'powens';
  return declared || null;
}

const REFRESH_SUPPORTED_PROVIDERS = new Set(['powens']);

app.get('/api/cron/refresh-stale-connections', async (c) => {
  if (!isAuthorizedCron(c.req.header('Authorization'))) {
    return c.json({ error: 'Unauthorized' }, 401);
  }

  const start = Date.now();
  const tursoUrl = process.env.TURSO_DATABASE_URL || process.env.KONTO_DATABASE_URL;
  const tursoToken = process.env.TURSO_AUTH_TOKEN || process.env.KONTO_AUTH_TOKEN;
  if (!tursoUrl || !tursoToken) return c.json({ error: 'Missing Turso env vars' }, 500);

  const POWENS_DOMAIN = process.env.POWENS_DOMAIN || 'banking-api.powens.com';
  const POWENS_API = `https://${POWENS_DOMAIN}/2.0`;
  const POWENS_CLIENT_ID = process.env.POWENS_CLIENT_ID;
  const POWENS_CLIENT_SECRET = process.env.POWENS_CLIENT_SECRET;
  if (!POWENS_CLIENT_ID || !POWENS_CLIENT_SECRET) return c.json({ error: 'Missing Powens env vars' }, 500);

  const db = createClient({ url: tursoUrl, authToken: tursoToken });
  let refreshed = 0;
  let skipped = 0;
  let errors = 0;
  const skippedReasons: Record<string, number> = {};

  const skip = (reason: string) => {
    skipped++;
    skippedReasons[reason] = (skippedReasons[reason] || 0) + 1;
  };

  try {
    const connsRes = await db.execute({
      sql: `SELECT id, user_id, provider_name, powens_connection_id,
                   powens_token, powens_refresh_token
            FROM bank_connections
            WHERE status = 'active'`,
    });

    for (const row of (connsRes.rows as any[])) {
      const connId = row.id;
      try {
        const provider = resolveRefreshProvider(row);
        if (!provider || !REFRESH_SUPPORTED_PROVIDERS.has(provider)) {
          skip('unsupported_provider');
          continue;
        }

        // Tokens are AES-256-GCM encrypted in the same format as
        // backend/src/crypto.ts (12-byte IV, iv || tag || ciphertext).
        const refreshToken = decrypt(row.powens_refresh_token);
        if (!refreshToken || !refreshToken.trim()) {
          // Active connections without a refresh token are left untouched:
          // skipping must never mark them expired or disconnect them.
          skip('no_refresh_token');
          continue;
        }

        // Refresh via Powens
        const tokenRes = await fetch(`${POWENS_API}/auth/token/refresh`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            client_id: POWENS_CLIENT_ID,
            client_secret: POWENS_CLIENT_SECRET,
            refresh_token: refreshToken,
          }),
        });

        if (!tokenRes.ok) {
          // Count the failure but keep the connection active: a transient
          // Powens error must not disconnect a working connection.
          console.error(`[cron] Refresh failed for conn ${connId}: ${tokenRes.status}`);
          errors++;
          continue;
        }

        const data = await tokenRes.json() as any;
        const newAccess = data.access_token || data.token;
        if (!newAccess) {
          console.error(`[cron] Refresh for conn ${connId} returned no access token`);
          errors++;
          continue;
        }
        const newRefresh = data.refresh_token || refreshToken;

        await db.execute({
          sql: `UPDATE bank_connections
                SET powens_token = ?, powens_refresh_token = ?, status = 'active'
                WHERE id = ?`,
          args: [encrypt(newAccess), encrypt(newRefresh), connId],
        });
        refreshed++;
      } catch (err: any) {
        console.error(`[cron] Error conn ${connId}: ${err?.message || err}`);
        errors++;
      }
    }
  } catch (err: any) {
    console.error('[cron] Refresh-stale query failed:', err?.message || err);
    return c.json({ error: 'Database error' }, 500);
  } finally {
    await db.close();
  }

  const elapsed = Date.now() - start;
  const result = {
    refreshed,
    skipped,
    errors,
    skipped_reasons: skippedReasons,
    elapsed_ms: elapsed,
    ts: new Date().toISOString(),
  };
  console.log(`[cron] Powens token refresh: ${JSON.stringify(result)}`);
  return c.json(result);
});

// ─── Vercel Cron: Smoobu booking matching ────────────────────────────────────
// Independent of bank sync. Runs daily via vercel.json crons config.
app.get('/api/cron/booking-match', async (c) => {
  if (!isAuthorizedCron(c.req.header('Authorization'))) {
    return c.json({ error: 'Unauthorized' }, 401);
  }

  const start = Date.now();
  const { ensureServerBootstrap } = await import('../backend/src/index.js');
  const { listSmoobuUsers, matchBookingsForUser } = await import('../backend/src/services/bookingMatch.js');
  try {
    await ensureServerBootstrap();
  } catch (e) {
    console.error('[cron] booking-match bootstrap failed:', e);
    return c.json({ error: 'Bootstrap failed' }, 500);
  }

  const users = await listSmoobuUsers();
  let matched = 0;
  let errors = 0;
  for (const userId of users) {
    try {
      const res = await matchBookingsForUser(userId, { reason: 'cron' });
      if (!res.dry_run) matched++;
    } catch (err: any) {
      if (err?.code !== 'match_in_progress') errors++;
      console.error(`[cron] booking-match user=${userId} failed: ${err?.message || err}`);
    }
  }

  const result = { users: users.length, matched, errors, elapsed_ms: Date.now() - start, ts: new Date().toISOString() };
  console.log(`[cron] booking match: ${JSON.stringify(result)}`);
  return c.json(result);
});

// ─── Vercel Cron: access log cleanup ─────────────────────────────────────────
app.get('/api/cron/cleanup-access-log', async (c) => {
  if (!isAuthorizedCron(c.req.header('Authorization'))) {
    return c.json({ error: 'Unauthorized' }, 401);
  }
  const { cleanupAccessLog } = await import('../backend/src/services/accessLog.js');
  const deleted = await cleanupAccessLog();
  console.log(`[cron] access log cleanup: ${deleted} deleted`);
  return c.json({ deleted });
});

// ─── All other API routes → lazy-loaded backend ────────────────────────────────
app.all('/api/:path{.*}', async (c) => {
  const { app: backend, ensureServerBootstrap } = await import('../backend/src/index.js');
  try { await ensureServerBootstrap(); } catch (e) { console.error('[vercel] bootstrap failed:', e); }
  return backend.fetch(c.req.raw);
});

export default app;

