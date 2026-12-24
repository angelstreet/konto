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
} from '../classificationService.js';

const router = new Hono();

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

// GET /api/categories — category picker metadata
router.get('/api/categories', (c) => {
  return c.json({ categories: listCategories() });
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

  const rule = await upsertUserRule(userId, { pattern, match_type: matchType, category, scope, priority });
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
  const response = await getRecurringResponse(userId, scopeParam);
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
  const category = body.category === null || body.category === undefined
    ? null
    : String(body.category).trim() || null;

  const txRes = await db.execute({
    sql: `SELECT t.id, t.label, t.counterparty_key, t.category_override,
                 ba.usage as account_usage
          FROM transactions t JOIN bank_accounts ba ON ba.id = t.bank_account_id
          WHERE t.id = ? AND ba.user_id = ?`,
    args: [id, userId],
  });
  if (txRes.rows.length === 0) return c.json({ error: 'Not found' }, 404);
  const tx = txRes.rows[0] as any;

  await db.execute({
    sql: 'UPDATE transactions SET category_override = ? WHERE id = ?',
    args: [category, id],
  });

  let rule = null;
  if (body.apply_to_counterparty && category) {
    const norm = normalizeLabel(tx.label || '');
    const ck = tx.counterparty_key || norm.counterpartyKey;
    await ensureCounterparty(userId, ck, norm.display, category);
    rule = await upsertUserRule(userId, {
      pattern: norm.key,
      match_type: 'equals',
      category,
      scope: 'all',
      priority: 150,
    });
  }

  return c.json({
    transaction: {
      id,
      category_override: category,
      category: category || null,
      counterparty_key: tx.counterparty_key || normalizeLabel(tx.label || '').counterpartyKey,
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
