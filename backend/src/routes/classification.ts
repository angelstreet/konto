import { Hono } from 'hono';
import db from '../db.js';
import { getUserId } from '../shared.js';
import { listCategories, categoryMeta } from '../categorizer.js';
import { normalizeLabel } from '../normalizer.js';
import {
  ensureSystemRules,
  getRecurringResponse,
  getRecurringSeriesById,
  getCounterparties,
  ensureCounterparty,
  upsertUserRule,
  validCadence,
  loadClassificationContext,
  classifyDbRow,
  loadAssetResolutionContext,
  resolveTransactionAsset,
} from '../classificationService.js';

const router = new Hono();

/**
 * Validate an asset id supplied by the client. `null`/`''`/`'none'` clears the
 * link. A non-numeric id is a 400; an asset owned by another user is a 404.
 */
async function validateAssetId(
  userId: number,
  raw: any,
): Promise<{ ok: true; assetId: number | null } | { ok: false; status: 400 | 404; error: string }> {
  if (raw === null || raw === undefined || raw === '' || raw === 'none') {
    return { ok: true, assetId: null };
  }
  const assetId = Number(raw);
  if (!Number.isFinite(assetId) || assetId <= 0) {
    return { ok: false, status: 400, error: 'invalid asset_id' };
  }
  const owned = await db.execute({
    sql: 'SELECT id FROM assets WHERE id = ? AND user_id = ?',
    args: [assetId, userId],
  });
  if (owned.rows.length === 0) {
    return { ok: false, status: 404, error: 'Asset not found' };
  }
  return { ok: true, assetId };
}

const MATCH_TYPES = new Set(['contains', 'equals', 'prefix', 'starts_with', 'regex']);

function normalizeScope(scope: any): string {
  if (!scope) return 'all';
  const s = String(scope).toLowerCase();
  if (s === 'perso' || s === 'personal') return 'personal';
  if (s === 'pro' || s === 'professional') return 'professional';
  return 'all';
}

function validPattern(matchType: string, pattern: string): string | null {
  if (!pattern || !pattern.trim()) return 'pattern is required';
  if (matchType === 'regex') {
    try { new RegExp(pattern); } catch (e: any) { return `invalid regex: ${e.message}`; }
  }
  return null;
}

// GET /api/categories — category picker metadata, plus any category
// already used on the user's transactions (custom rules, overrides).
router.get('/api/categories', async (c) => {
  const categories = listCategories();
  try {
    const userId = await getUserId(c);
    const result = await db.execute({
      sql: `SELECT DISTINCT cat FROM (
              SELECT t.category AS cat FROM transactions t
              JOIN bank_accounts ba ON ba.id = t.bank_account_id
              WHERE ba.user_id = ? AND t.category IS NOT NULL
              UNION
              SELECT t.category_override AS cat FROM transactions t
              JOIN bank_accounts ba ON ba.id = t.bank_account_id
              WHERE ba.user_id = ? AND t.category_override IS NOT NULL
            )`,
      args: [userId, userId],
    });
    const known = new Set(categories.map(cat => cat.name));
    for (const row of result.rows as any[]) {
      const name = String(row.cat || '').trim();
      if (!name || known.has(name)) continue;
      known.add(name);
      categories.push({ name, ...categoryMeta(name) });
    }
  } catch {
    // Metadata must never fail because of an auth or DB hiccup.
  }
  return c.json({ categories });
});

// GET /api/category-rules
router.get('/api/category-rules', async (c) => {
  const userId = await getUserId(c);
  await ensureSystemRules(userId);
  const rows = await db.execute({
    sql: 'SELECT * FROM category_rules WHERE user_id = ? ORDER BY priority DESC, id ASC',
    args: [userId],
  });
  return c.json({ rules: rows.rows });
});

// POST /api/category-rules
router.post('/api/category-rules', async (c) => {
  const userId = await getUserId(c);
  const body = await c.req.json().catch(() => ({}));
  const pattern = String(body.pattern || '').trim();
  const category = String(body.category || '').trim();
  const matchType = String(body.match_type || 'contains').toLowerCase();
  const scope = normalizeScope(body.scope);
  const priority = body.priority !== undefined ? Number(body.priority) : 100;

  if (!category) return c.json({ error: 'category is required' }, 400);
  if (!MATCH_TYPES.has(matchType)) return c.json({ error: 'invalid match_type' }, 400);
  const patternError = validPattern(matchType, pattern);
  if (patternError) return c.json({ error: patternError }, 400);
  if (!Number.isFinite(priority)) return c.json({ error: 'priority must be a number' }, 400);

  let assetId: number | null | undefined;
  if (body.asset_id !== undefined) {
    const check = await validateAssetId(userId, body.asset_id);
    if (!check.ok) return c.json({ error: check.error }, check.status);
    assetId = check.assetId;
  }

  const rule = await upsertUserRule(userId, {
    pattern, match_type: matchType, category, scope, priority,
    ...(assetId !== undefined ? { asset_id: assetId } : {}),
  });
  return c.json({ rule });
});

// PATCH /api/category-rules/:id
router.patch('/api/category-rules/:id', async (c) => {
  const userId = await getUserId(c);
  const id = parseInt(c.req.param('id'), 10);
  if (!Number.isFinite(id)) return c.json({ error: 'Invalid id' }, 400);
  const body = await c.req.json().catch(() => ({}));

  const existing = await db.execute({
    sql: 'SELECT * FROM category_rules WHERE id = ? AND user_id = ?',
    args: [id, userId],
  });
  if (existing.rows.length === 0) return c.json({ error: 'Not found' }, 404);
  const current = existing.rows[0] as any;

  const updates: string[] = [];
  const args: any[] = [];
  if (body.pattern !== undefined) {
    const pattern = String(body.pattern).trim();
    const matchType = body.match_type !== undefined ? String(body.match_type).toLowerCase() : current.match_type;
    if (!MATCH_TYPES.has(matchType)) return c.json({ error: 'invalid match_type' }, 400);
    const err = validPattern(matchType, pattern);
    if (err) return c.json({ error: err }, 400);
    updates.push('pattern = ?'); args.push(pattern);
  }
  if (body.match_type !== undefined) {
    const matchType = String(body.match_type).toLowerCase();
    if (!MATCH_TYPES.has(matchType)) return c.json({ error: 'invalid match_type' }, 400);
    const pattern = body.pattern !== undefined ? String(body.pattern).trim() : current.pattern;
    const err = validPattern(matchType, pattern);
    if (err) return c.json({ error: err }, 400);
    updates.push('match_type = ?'); args.push(matchType);
  }
  if (body.category !== undefined) {
    const category = String(body.category).trim();
    if (!category) return c.json({ error: 'category is required' }, 400);
    updates.push('category = ?'); args.push(category);
  }
  if (body.scope !== undefined) {
    updates.push('scope = ?'); args.push(normalizeScope(body.scope));
  }
  if (body.priority !== undefined) {
    const priority = Number(body.priority);
    if (!Number.isFinite(priority)) return c.json({ error: 'priority must be a number' }, 400);
    updates.push('priority = ?'); args.push(priority);
  }
  if (body.asset_id !== undefined) {
    const check = await validateAssetId(userId, body.asset_id);
    if (!check.ok) return c.json({ error: check.error }, check.status);
    updates.push('asset_id = ?'); args.push(check.assetId);
  }
  if (updates.length === 0) return c.json({ error: 'No fields to update' }, 400);

  await db.execute({
    sql: `UPDATE category_rules SET ${updates.join(', ')} WHERE id = ? AND user_id = ?`,
    args: [...args, id, userId],
  });
  const updated = await db.execute({ sql: 'SELECT * FROM category_rules WHERE id = ?', args: [id] });
  return c.json({ rule: updated.rows[0] });
});

// DELETE /api/category-rules/:id
router.delete('/api/category-rules/:id', async (c) => {
  const userId = await getUserId(c);
  const id = parseInt(c.req.param('id'), 10);
  if (!Number.isFinite(id)) return c.json({ error: 'Invalid id' }, 400);
  const res = await db.execute({
    sql: 'DELETE FROM category_rules WHERE id = ? AND user_id = ?',
    args: [id, userId],
  });
  if (res.rowsAffected === 0) return c.json({ error: 'Not found' }, 404);
  return c.json({ ok: true });
});

// GET /api/recurring?scope=personal|professional
router.get('/api/recurring', async (c) => {
  const userId = await getUserId(c);
  const scopeParam = c.req.query('scope') || c.req.query('usage');
  const companyParam = c.req.query('company_id');
  const response = await getRecurringResponse(userId, scopeParam, companyParam);
  return c.json(response);
});

// GET /api/recurring/:id
router.get('/api/recurring/:id', async (c) => {
  const userId = await getUserId(c);
  const id = parseInt(c.req.param('id'), 10);
  if (!Number.isFinite(id)) return c.json({ error: 'Invalid id' }, 400);
  const series = await getRecurringSeriesById(userId, id);
  if (!series) return c.json({ error: 'Not found' }, 404);
  return c.json({ series });
});

// PATCH /api/recurring/:id
router.patch('/api/recurring/:id', async (c) => {
  const userId = await getUserId(c);
  const id = parseInt(c.req.param('id'), 10);
  if (!Number.isFinite(id)) return c.json({ error: 'Invalid id' }, 400);
  const body = await c.req.json().catch(() => ({}));

  const existing = await db.execute({
    sql: 'SELECT * FROM recurring_series WHERE id = ? AND user_id = ?',
    args: [id, userId],
  });
  if (existing.rows.length === 0) return c.json({ error: 'Not found' }, 404);

  const updates: string[] = [];
  const args: any[] = [];
  if (body.user_confirmed !== undefined) {
    updates.push('user_confirmed = ?'); args.push(body.user_confirmed ? 1 : 0);
  }
  if (body.status !== undefined) {
    const status = String(body.status);
    if (!['active', 'ignored', 'paused', 'inactive'].includes(status)) {
      return c.json({ error: 'invalid status' }, 400);
    }
    updates.push('status = ?'); args.push(status);
  }
  if (body.expected_amount !== undefined) {
    const amount = Math.abs(Number(body.expected_amount));
    if (!Number.isFinite(amount)) return c.json({ error: 'invalid expected_amount' }, 400);
    updates.push('expected_amount = ?'); args.push(amount);
  }
  if (body.cadence !== undefined) {
    const cadence = String(body.cadence);
    if (!validCadence(cadence)) return c.json({ error: 'invalid cadence' }, 400);
    updates.push('cadence = ?'); args.push(cadence);
  }
  if (body.category !== undefined) {
    const category = String(body.category || '').trim();
    if (!category) return c.json({ error: 'category is required' }, 400);
    updates.push('category = ?'); args.push(category);
  }
  if (body.amount_varies !== undefined) {
    updates.push('amount_varies = ?'); args.push(body.amount_varies ? 1 : 0);
  }
  if (body.next_expected !== undefined) {
    const next = String(body.next_expected || '');
    if (next && !/^\d{4}-\d{2}-\d{2}$/.test(next)) return c.json({ error: 'invalid next_expected' }, 400);
    updates.push('next_expected = ?'); args.push(next || null);
  }
  if (body.last_seen !== undefined) {
    const last = String(body.last_seen || '');
    if (last && !/^\d{4}-\d{2}-\d{2}$/.test(last)) return c.json({ error: 'invalid last_seen' }, 400);
    updates.push('last_seen = ?'); args.push(last || null);
  }
  if (body.usage !== undefined) {
    updates.push('usage = ?'); args.push(normalizeScope(body.usage));
  }
  if (body.asset_id !== undefined) {
    const check = await validateAssetId(userId, body.asset_id);
    if (!check.ok) return c.json({ error: check.error }, check.status);
    updates.push('asset_id = ?'); args.push(check.assetId);
  }
  if (updates.length === 0) return c.json({ error: 'No fields to update' }, 400);

  updates.push("updated_at = datetime('now')");
  await db.execute({
    sql: `UPDATE recurring_series SET ${updates.join(', ')} WHERE id = ? AND user_id = ?`,
    args: [...args, id, userId],
  });
  const series = await getRecurringSeriesById(userId, id);
  return c.json({ series });
});

// PATCH /api/transactions/:id/category
router.patch('/api/transactions/:id/category', async (c) => {
  const userId = await getUserId(c);
  const id = parseInt(c.req.param('id'), 10);
  if (!Number.isFinite(id)) return c.json({ error: 'Invalid id' }, 400);
  const body = await c.req.json().catch(() => ({}));
  const categoryProvided = body.category !== undefined;
  const assetProvided = body.asset_id !== undefined;
  if (!categoryProvided && !assetProvided) {
    return c.json({ error: 'No fields to update' }, 400);
  }
  const category = categoryProvided
    ? (body.category === null ? null : String(body.category).trim() || null)
    : undefined;

  let assetId: number | null | undefined;
  if (assetProvided) {
    const check = await validateAssetId(userId, body.asset_id);
    if (!check.ok) return c.json({ error: check.error }, check.status);
    assetId = check.assetId;
  }

  const txRes = await db.execute({
    sql: `SELECT t.id, t.label, t.counterparty_key, t.category_override, t.asset_id,
                 ba.usage as account_usage
          FROM transactions t JOIN bank_accounts ba ON ba.id = t.bank_account_id
          WHERE t.id = ? AND ba.user_id = ?`,
    args: [id, userId],
  });
  if (txRes.rows.length === 0) return c.json({ error: 'Not found' }, 404);
  const tx = txRes.rows[0] as any;

  if (categoryProvided) {
    await db.execute({
      sql: 'UPDATE transactions SET category_override = ? WHERE id = ?',
      args: [category ?? null, id],
    });
  }
  if (assetProvided) {
    await db.execute({
      sql: 'UPDATE transactions SET asset_id = ? WHERE id = ?',
      args: [assetId ?? null, id],
    });
    // Remember the manual link OR explicit unlink so the booking matcher never
    // overrides it on a later run.
    await db.execute({
      sql: `INSERT INTO transaction_asset_overrides (user_id, transaction_id, asset_id, updated_at)
            VALUES (?, ?, ?, datetime('now'))
            ON CONFLICT(user_id, transaction_id) DO UPDATE SET
              asset_id = excluded.asset_id,
              updated_at = datetime('now')`,
      args: [userId, id, assetId ?? null],
    });
  }

  let rule = null;
  const effectiveCategory = categoryProvided
    ? category
    : (tx.category_override || await (async () => {
        const ctx = await loadClassificationContext(userId);
        return classifyDbRow({
          label: tx.label,
          category_override: tx.category_override,
          counterparty_key: tx.counterparty_key,
          account_usage: tx.account_usage,
        }, ctx).category;
      })());

  if (body.apply_to_counterparty && (effectiveCategory || assetProvided)) {
    const norm = normalizeLabel(tx.label || '');
    const ck = tx.counterparty_key || norm.counterpartyKey;
    if (categoryProvided && category) {
      await ensureCounterparty(userId, ck, norm.display, category);
    }
    rule = await upsertUserRule(userId, {
      pattern: norm.key,
      match_type: 'equals',
      category: effectiveCategory || 'autre',
      scope: 'all',
      priority: 150,
      ...(assetProvided ? { asset_id: assetId ?? null } : {}),
    });
  }

  const updatedRes = await db.execute({
    sql: `SELECT t.id, t.label, t.counterparty_key, t.category_override, t.asset_id,
                 o.id as asset_override_present, o.asset_id as asset_override_asset_id,
                 ba.usage as account_usage
          FROM transactions t
          JOIN bank_accounts ba ON ba.id = t.bank_account_id
          LEFT JOIN transaction_asset_overrides o
            ON o.user_id = ba.user_id AND o.transaction_id = t.id
          WHERE t.id = ?`,
    args: [id],
  });
  const updated = updatedRes.rows[0] as any;
  const ctx = await loadClassificationContext(userId);
  const resolution = await loadAssetResolutionContext(userId);
  const resolvedAsset = resolveTransactionAsset(updated, ctx, resolution);

  return c.json({
    transaction: {
      id,
      category_override: updated.category_override ?? null,
      category: updated.category_override ?? effectiveCategory ?? null,
      counterparty_key: updated.counterparty_key || normalizeLabel(updated.label || '').counterpartyKey,
      asset_id: resolvedAsset.asset_id,
      asset_name: resolvedAsset.asset_name,
      asset_source: resolvedAsset.asset_source,
    },
    rule,
  });
});

// GET /api/counterparties?uncategorized=1
router.get('/api/counterparties', async (c) => {
  const userId = await getUserId(c);
  const uncategorized = c.req.query('uncategorized') === '1' || c.req.query('uncategorized') === 'true';
  const counterparties = await getCounterparties(userId, { uncategorized });
  return c.json({ counterparties });
});

// Expose category metadata for a single name (used by quick pickers).
router.get('/api/categories/:name', (c) => {
  const name = decodeURIComponent(c.req.param('name'));
  return c.json({ name, ...categoryMeta(name) });
});

export default router;
