import { Hono } from 'hono';
import db from '../db.js';
import { encrypt, decrypt } from '../crypto.js';
import { serializeSmoobuCredentials } from '../smoobu-client.js';
import { getUserId, decryptBankConn, decryptCoinbaseConn, decryptBinanceConn, decryptDriveConn,
         POWENS_CLIENT_ID, POWENS_CLIENT_SECRET, POWENS_DOMAIN, POWENS_API, REDIRECT_URI,
         classifyAccountType, classifyAccountSubtype, classifyAccountUsage, extractPowensBankMeta,
         refreshPowensToken, getDriveAccessToken, sha256, generateApiKey, getClientIP,
         calcInvestmentDiff, calcInvDiff, formatCurrencyFR, escapeHtml } from '../shared.js';
import { isAdmin } from '../ownership.js';
import { requireSignedIn } from './assistant.js';
import { deleteAccount } from '../services/deleteAccount.js';
import { manualBlacklistHandler } from '../middleware/ipBlacklist.js';

const router = new Hono();


router.post('/api/admin/blacklist', manualBlacklistHandler);

// --- Admin: List Blacklisted IPs ---
router.get('/api/admin/blacklist', async (c) => {
  const userId: number = (c as any).userId;
  if (!userId) return c.json({ error: 'Unauthorized' }, 401);
  const userRow = await db.execute({ sql: 'SELECT role FROM users WHERE id = ?', args: [userId] });
  if (!userRow.rows.length || (userRow.rows[0] as any).role !== 'admin') {
    return c.json({ error: 'Forbidden' }, 403);
  }
  const rows = await db.execute(
    "SELECT * FROM ip_blacklist WHERE expires_at IS NULL OR expires_at > datetime('now') ORDER BY blocked_at DESC"
  );
  return c.json({ blacklist: rows.rows });
});


// --- Admin: Audit Log ---
router.get('/api/admin/audit-log', async (c) => {
  const userId: number = (c as any).userId;
  if (!userId) return c.json({ error: 'Unauthorized' }, 401);

  // Check admin role
  const userRow = await db.execute({ sql: 'SELECT role FROM users WHERE id = ?', args: [userId] });
  if (!userRow.rows.length || (userRow.rows[0] as any).role !== 'admin') {
    return c.json({ error: 'Forbidden' }, 403);
  }

  const limit = Math.min(Number(c.req.query('limit') ?? 100), 1000);
  const offset = Number(c.req.query('offset') ?? 0);
  const ip = c.req.query('ip');
  const country = c.req.query('country');
  const action = c.req.query('action');
  const resource = c.req.query('resource');

  let sql = 'SELECT * FROM audit_log WHERE 1=1';
  const args: (string | number)[] = [];
  if (ip) { sql += ' AND ip = ?'; args.push(ip); }
  if (country) { sql += ' AND country = ?'; args.push(country); }
  if (action) { sql += ' AND action = ?'; args.push(action); }
  if (resource) { sql += ' AND resource LIKE ?'; args.push(`%${resource}%`); }
  sql += ' ORDER BY timestamp DESC LIMIT ? OFFSET ?';
  args.push(limit, offset);

  const rows = await db.execute({ sql, args });
  return c.json({ logs: rows.rows, limit, offset });
});


// --- Users ---
router.get('/api/users', async (c) => {
  // Only the caller's own row: this used to list everyone.
  const userId = await getUserId(c);
  const result = await db.execute({ sql: `
    SELECT u.id, u.role, u.clerk_id, u.created_at,
           COALESCE(up.email, '') AS email, up.city, up.country
    FROM users u
    LEFT JOIN user_profiles up ON up.user_id = u.id
    WHERE u.id = ?
  `, args: [userId] });
  return c.json(result.rows);
});

// --- API Key Management ---
router.get('/api/settings/api-keys', async (c) => {
  const userId = await getUserId(c);
  const rows = await db.execute({
    sql: 'SELECT id, name, key_prefix, scope, created_at, last_used_at, active FROM api_keys WHERE user_id = ? ORDER BY created_at DESC',
    args: [userId]
  });
  return c.json(rows.rows);
});

router.post('/api/settings/api-keys', async (c) => {
  const userId = await getUserId(c);
  const body = await c.req.json().catch(() => ({}));
  const name = body.name || 'default';
  const scope = body.scope === 'analytics' ? 'analytics' : 'personal';
  if (scope === 'analytics' && !(await isAdmin(userId))) return c.json({ error: 'Analytics keys are for admins only' }, 403);
  const rawKey = generateApiKey();
  const keyHash = sha256(rawKey);
  const keyPrefix = rawKey.slice(0, 14); // 'konto_' + first 8 chars
  const ins = await db.execute({
    sql: "INSERT INTO api_keys (user_id, key_hash, key_prefix, name, scope) VALUES (?, ?, ?, ?, ?)",
    args: [userId, keyHash, keyPrefix, name, scope]
  });
  const id = Number(ins.lastInsertRowid);
  return c.json({ id, name, key_prefix: keyPrefix, scope, key: rawKey, created_at: new Date().toISOString() });
});

router.delete('/api/settings/api-keys/:id', async (c) => {
  const userId = await getUserId(c);
  const id = Number(c.req.param('id'));
  const check = await db.execute({ sql: 'SELECT id FROM api_keys WHERE id = ? AND user_id = ?', args: [id, userId] });
  if (!check.rows.length) return c.json({ error: 'Not found' }, 404);
  await db.execute({ sql: 'DELETE FROM api_keys WHERE id = ?', args: [id] });
  return c.json({ ok: true });
});

router.post('/api/settings/api-keys/:id/renew', async (c) => {
  const userId = await getUserId(c);
  const id = Number(c.req.param('id'));
  const check = await db.execute({ sql: 'SELECT * FROM api_keys WHERE id = ? AND user_id = ?', args: [id, userId] });
  if (!check.rows.length) return c.json({ error: 'Not found' }, 404);
  const old_key = check.rows[0] as any;
  // Deactivate old key
  await db.execute({ sql: 'UPDATE api_keys SET active = 0 WHERE id = ?', args: [id] });
  // Create new key
  const rawKey = generateApiKey();
  const keyHash = sha256(rawKey);
  const keyPrefix = rawKey.slice(0, 14);
  const ins = await db.execute({
    sql: "INSERT INTO api_keys (user_id, key_hash, key_prefix, name, scope) VALUES (?, ?, ?, ?, ?)",
    args: [userId, keyHash, keyPrefix, old_key.name, old_key.scope]
  });
  const newId = Number(ins.lastInsertRowid);
  return c.json({ id: newId, name: old_key.name, key_prefix: keyPrefix, scope: old_key.scope, key: rawKey, created_at: new Date().toISOString() });
});

// --- Integrations (per-user encrypted API keys for external services) ---
router.get('/api/settings/integrations', async (c) => {
  const userId = await getUserId(c);
  const row = await db.execute({ sql: 'SELECT smoobu_api_key FROM user_preferences WHERE user_id = ?', args: [userId] });
  const prefs = row.rows[0] as any;
  return c.json({
    smoobu_api_key: prefs?.smoobu_api_key ? '••••••••' : null,
  });
});

router.put('/api/settings/integrations', async (c) => {
  const userId = await getUserId(c);
  const body = await c.req.json();
  if (body.smoobu_api_key !== undefined) {
    // New Smoobu keys come with a secret (HMAC-signed requests); stored together as JSON.
    const stored = body.smoobu_api_key
      ? serializeSmoobuCredentials({ keyId: String(body.smoobu_api_key).trim(), secret: body.smoobu_api_secret ? String(body.smoobu_api_secret).trim() : undefined })
      : null;
    const encrypted = stored ? encrypt(stored) : null;
    await db.execute({
      sql: `INSERT INTO user_preferences (user_id, smoobu_api_key) VALUES (?, ?)
            ON CONFLICT(user_id) DO UPDATE SET smoobu_api_key = excluded.smoobu_api_key, updated_at = datetime('now')`,
      args: [userId, encrypted],
    });
  }
  return c.json({ ok: true });
});

// --- Profile ---
router.get('/api/profile', async (c) => {
  const userId = await getUserId(c);
  const result = await db.execute({
    sql: `SELECT u.id, COALESCE(up.email, '') AS email, up.city, up.country, u.created_at
          FROM users u
          LEFT JOIN user_profiles up ON up.user_id = u.id
          WHERE u.id = ?`,
    args: [userId]
  });
  if (result.rows.length === 0) return c.json({ error: 'User not found' }, 404);
  return c.json(result.rows[0]);
});

router.put('/api/profile', async (c) => {
  const userId = await getUserId(c);
  const body = await c.req.json();
  // PII cleanup task #950: reject name, phone, address; accept city, country
  const { city, country } = body;
  // Upsert into user_profiles (city, country only)
  await db.execute({
    sql: `INSERT INTO user_profiles (user_id, city, country)
          VALUES (?, ?, ?)
          ON CONFLICT(user_id) DO UPDATE SET
            city = excluded.city,
            country = excluded.country`,
    args: [userId, city || null, country || null]
  });
  const result = await db.execute({
    sql: `SELECT u.id, COALESCE(up.email, '') AS email, up.city, up.country, u.created_at
          FROM users u
          LEFT JOIN user_profiles up ON up.user_id = u.id
          WHERE u.id = ?`,
    args: [userId]
  });
  return c.json(result.rows[0]);
});

// --- RGPD: Account deletion (right to erasure) ---
// Signed-in person only: a leaked API key must not be able to erase an account.
for (const path of ['/api/account', '/api/user/account']) {
  router.delete(path, requireSignedIn, async (c) => {
    const { unrevoked } = await deleteAccount(await getUserId(c));
    return c.json({ ok: true, message: 'All your data has been permanently deleted.', unrevoked });
  });
}

// --- RGPD: Data export (right to portability) ---
async function exportUserData(userId: number) {
  // PII cleanup task #950: remove name, phone, address from export
  const user = await db.execute({
    sql: `SELECT u.id, COALESCE(up.email, '') AS email, up.city, up.country, u.created_at
          FROM users u LEFT JOIN user_profiles up ON up.user_id = u.id
          WHERE u.id = ?`,
    args: [userId]
  });
  const companies = await db.execute({ sql: 'SELECT * FROM companies WHERE user_id = ?', args: [userId] });
  const fiscalDocuments = await db.execute({ sql: 'SELECT * FROM fiscal_documents WHERE user_id = ?', args: [userId] });
  const pensionDocuments = await db.execute({ sql: 'SELECT country, effective_on, extracted, created_at FROM pension_documents WHERE user_id = ? ORDER BY effective_on DESC', args: [userId] });
  const accounts = await db.execute({ sql: 'SELECT id, name, custom_name, bank_name, account_number, iban, balance, type, usage, currency, created_at FROM bank_accounts WHERE user_id = ?', args: [userId] });
  const transactions = await db.execute({ sql: 'SELECT t.date, t.amount, t.label, t.category FROM transactions t JOIN bank_accounts ba ON t.bank_account_id = ba.id WHERE ba.user_id = ?', args: [userId] });
  const investments = await db.execute({ sql: 'SELECT i.name, i.type, i.quantity, i.purchase_price, i.current_price, i.currency FROM investments i JOIN bank_accounts ba ON i.bank_account_id = ba.id WHERE ba.user_id = ?', args: [userId] });
  const assets = await db.execute({ sql: 'SELECT type, name, purchase_price, current_value, address, created_at FROM assets WHERE user_id = ?', args: [userId] });
  const income = await db.execute({ sql: 'SELECT * FROM income_entries WHERE user_id = ?', args: [userId] });
  const fiscal = await db.execute({ sql: 'SELECT year, revenue, tax, category FROM fiscal_data WHERE user_id = ? ORDER BY year DESC', args: [userId] });
  const preferences = await db.execute({ sql: 'SELECT display_currency, crypto_display, kozy_enabled FROM user_preferences WHERE user_id = ?', args: [userId] });
  const aiSettings = await db.execute({ sql: 'SELECT provider, model, effort, updated_at FROM ai_settings WHERE user_id = ?', args: [userId] });
  const aiInsights = await db.execute({ sql: 'SELECT scope, month, created_at, model, total_tokens, payload FROM ai_insights WHERE user_id = ?', args: [userId] });
  const loans = await db.execute({ sql: 'SELECT name, amount, rate, duration_months, start_date, status FROM loan_details WHERE user_id = ?', args: [userId] });

  return {
    exported_at: new Date().toISOString(),
    format: 'RGPD Data Export',
    version: '2.0',
    user: user.rows[0] || null,
    preferences: preferences.rows[0] || null,
    ai_settings: aiSettings.rows[0] || null,
    ai_insights: aiInsights.rows,
    companies: companies.rows,
    fiscal_documents: fiscalDocuments.rows,
    pension_documents: pensionDocuments.rows.map((r: any) => ({ ...r, extracted: decrypt(r.extracted) })),
    bank_accounts: accounts.rows,
    transactions: transactions.rows,
    investments: investments.rows,
    assets: assets.rows,
    income: income.rows,
    fiscal_data: fiscal.rows,
    loans: loans.rows,
  };
}

router.get('/api/account/data', async (c) => {
  const userId = await getUserId(c);
  const data = await exportUserData(userId);
  return c.json(data);
});

// Alias: GET /api/user/export
router.get('/api/user/export', async (c) => {
  const userId = await getUserId(c);
  const data = await exportUserData(userId);
  return c.json(data);
});

// --- Companies ---


export default router;
