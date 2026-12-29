import { Hono } from 'hono';
import { decrypt } from '../crypto.js';
import { ownsCompany } from '../ownership.js';
import { getUserId } from '../shared.js';
import { generateInsights } from '../insights/generate.js';
import { isValidPeriod, todayInParis } from '../insights/periods.js';
import { providerAsk } from '../insights/provider.js';
import { parseScope } from '../insights/scope.js';
import { dismissExpense, listGenerations } from '../insights/store.js';
import { loadSettings, requireSignedIn } from './assistant.js';

const router = new Hono();

// Generating spends the user's money at their provider, as the assistant does.
router.use('/api/insights/*', requireSignedIn);

// Reading never generates anything.
router.get('/api/insights', async (c) => {
  const scope = parseScope(c.req.query('scope'));
  const month = c.req.query('month');
  if (scope === null || !isValidPeriod(month, todayInParis())) return c.json({ error: 'invalid_request' }, 400);
  return c.json({ generations: await listGenerations(await getUserId(c), scope, month) });
});

router.post('/api/insights', async (c) => {
  const userId = await getUserId(c);
  const body = await c.req.json().catch(() => ({})) as any;
  const scope = parseScope(body.scope);
  if (scope === null || !isValidPeriod(body.month, todayInParis())) return c.json({ error: 'invalid_request' }, 400);
  if (typeof scope === 'number' && !(await ownsCompany(userId, scope))) return c.json({ error: 'not_found' }, 404);
  const settings = await loadSettings(userId);
  if (!settings) return c.json({ error: 'not_configured' }, 409);
  if (!settings.model) return c.json({ error: 'no_model' }, 409);
  const ask = providerAsk(settings.provider, () => decrypt(settings.api_key)!, settings.model);
  const generation = await generateInsights(userId, scope, body.month, settings.provider, ask);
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
