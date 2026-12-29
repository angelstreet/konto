import { Hono } from 'hono';
import { decrypt } from '../crypto.js';
import { getUserId } from '../shared.js';
import { SCOPES } from '../insights/constants.js';
import { generateInsights } from '../insights/generate.js';
import { isValidMonth, todayInParis } from '../insights/periods.js';
import { providerAsk } from '../insights/provider.js';
import { dismissExpense, listGenerations } from '../insights/store.js';
import type { InsightScope } from '../insights/types.js';
import { loadSettings, requireSignedIn } from './assistant.js';

const router = new Hono();

// Generating spends the user's money at their provider, as the assistant does.
router.use('/api/insights/*', requireSignedIn);

const isScope = (v: unknown): v is InsightScope => (SCOPES as readonly unknown[]).includes(v);

// Reading never generates anything.
router.get('/api/insights', async (c) => {
  const scope = c.req.query('scope');
  const month = c.req.query('month');
  if (!isScope(scope) || !isValidMonth(month, todayInParis())) return c.json({ error: 'invalid_request' }, 400);
  return c.json({ generations: await listGenerations(await getUserId(c), scope, month) });
});

router.post('/api/insights', async (c) => {
  const userId = await getUserId(c);
  const body = await c.req.json().catch(() => ({})) as any;
  if (!isScope(body.scope) || !isValidMonth(body.month, todayInParis())) return c.json({ error: 'invalid_request' }, 400);
  const settings = await loadSettings(userId);
  if (!settings) return c.json({ error: 'not_configured' }, 409);
  if (!settings.model) return c.json({ error: 'no_model' }, 409);
  const ask = providerAsk(settings.provider, () => decrypt(settings.api_key)!, settings.model);
  const generation = await generateInsights(userId, body.scope, body.month, settings.provider, ask);
  return c.json({ generation });
});

router.post('/api/insights/dismissals', async (c) => {
  const userId = await getUserId(c);
  const body = await c.req.json().catch(() => ({})) as any;
  if (!Number.isSafeInteger(body.transaction_id) || body.transaction_id <= 0) return c.json({ error: 'invalid_request' }, 400);
  if (!(await dismissExpense(userId, body.transaction_id))) return c.json({ error: 'not_found' }, 404);
  return c.json({ ok: true });
});

export default router;
