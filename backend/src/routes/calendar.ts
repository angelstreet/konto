import { Hono } from 'hono';
import db from '../db.js';
import { getUserId } from '../shared.js';
import { buildCalendar } from '../calendar/aggregate.js';
import { calendarEntities } from '../calendar/entities.js';
import { diffDays } from '../calendar/dates.js';
import { loadCalendarInput } from '../calendar/load.js';
import { parseCustomEvent, parseMark, parseTemplate } from '../calendar/requests.js';
import { resolveTemplates } from '../calendar/sources/deadlines.js';
import {
  createCustomEvent, deleteCustomEvent, listStoredTemplates, ownsCompany, saveMark, saveTemplate, updateCustomEvent,
} from '../calendar/store.js';
import { isDay } from '../calendar/validate.js';
import { triggerBookingMatchIfStale } from '../services/bookingMatch.js';

const router = new Hono();
const MAX_PERIOD_DAYS = 400;

const todayInParis = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' });

router.get('/api/calendar', async (c) => {
  const userId = await getUserId(c);
  const from = c.req.query('from');
  const to = c.req.query('to');
  if (!isDay(from) || !isDay(to) || from > to || diffDays(from, to) > MAX_PERIOD_DAYS) {
    return c.json({ error: 'Invalid period' }, 400);
  }
  // Same refresh as the property pages: in the background, and only when stale.
  await triggerBookingMatchIfStale(userId, 'calendar').catch(() => {});
  const today = todayInParis();
  const input = await loadCalendarInput(userId, from, to, today);
  return c.json({ today, events: buildCalendar(input), entities: calendarEntities(input.companies) });
});

router.put('/api/calendar/marks', async (c) => {
  const userId = await getUserId(c);
  const mark = parseMark(await c.req.json().catch(() => null));
  if (!mark) return c.json({ error: 'Invalid mark' }, 400);
  const { event_key, ...fields } = mark;
  await saveMark(userId, event_key, fields);
  return c.json({ ok: true });
});

async function ownedEvent(userId: number, body: unknown) {
  const event = parseCustomEvent(body);
  if (!event || (event.company_id !== null && !(await ownsCompany(userId, event.company_id)))) return null;
  return event;
}

router.post('/api/calendar/events', async (c) => {
  const userId = await getUserId(c);
  const event = await ownedEvent(userId, await c.req.json().catch(() => null));
  if (!event) return c.json({ error: 'Invalid event' }, 400);
  return c.json({ id: await createCustomEvent(userId, event) });
});

router.put('/api/calendar/events/:id', async (c) => {
  const userId = await getUserId(c);
  const event = await ownedEvent(userId, await c.req.json().catch(() => null));
  if (!event) return c.json({ error: 'Invalid event' }, 400);
  const found = await updateCustomEvent(userId, { ...event, id: Number(c.req.param('id')) || 0 });
  return found ? c.json({ ok: true }) : c.json({ error: 'Not found' }, 404);
});

router.delete('/api/calendar/events/:id', async (c) => {
  const userId = await getUserId(c);
  const found = await deleteCustomEvent(userId, Number(c.req.param('id')) || 0);
  return found ? c.json({ ok: true }) : c.json({ error: 'Not found' }, 404);
});

router.get('/api/calendar/templates', async (c) => {
  const userId = await getUserId(c);
  const rows = async (sql: string) => (await db.execute({ sql, args: [userId] })).rows as any[];
  const [companies, assets, costs, templates] = await Promise.all([
    rows('SELECT id, name, legal_form, naf_code, ceased_at FROM companies WHERE user_id = ? ORDER BY name'),
    rows('SELECT id, type, company_id FROM assets WHERE user_id = ?'),
    rows('SELECT c.asset_id, c.label, c.amount, c.frequency FROM asset_costs c JOIN assets a ON a.id = c.asset_id WHERE a.user_id = ?'),
    listStoredTemplates(userId),
  ]);
  return c.json({
    templates: resolveTemplates({ companies, assets, costs, templates }).map(({ definition: _, ...t }) => t),
    entities: calendarEntities(companies),
  });
});

router.put('/api/calendar/templates', async (c) => {
  const userId = await getUserId(c);
  const template = parseTemplate(await c.req.json().catch(() => null));
  if (!template || (template.company_id && !(await ownsCompany(userId, template.company_id)))) {
    return c.json({ error: 'Invalid template' }, 400);
  }
  await saveTemplate(userId, template);
  return c.json({ ok: true });
});

export default router;
