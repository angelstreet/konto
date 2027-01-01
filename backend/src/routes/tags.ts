import { Hono } from 'hono';
import db from '../db.js';
import { getUserId } from '../shared.js';
import { fetchClassifiedTransactions } from '../classificationService.js';
import { cleanTagName, sameTagName, TAG_NAME_MAX, TAG_SCOPES } from '../transactions/tags.js';
import { deleteTag, loadTags, saveTags } from '../transactions/tagStore.js';

const router = new Hono();
const validName = (name: string) => name.length > 0 && name.length <= TAG_NAME_MAX;

router.get('/api/tags', async (c) => c.json({ tags: (await loadTags(await getUserId(c))).tags }));

router.patch('/api/tags/:id', async (c) => {
  const userId = await getUserId(c);
  const id = Number(c.req.param('id'));
  const name = cleanTagName((await c.req.json().catch(() => ({}))).name);
  if (!validName(name)) return c.json({ error: 'invalid name' }, 400);
  const { tags } = await loadTags(userId);
  if (!tags.some((tag) => tag.id === id)) return c.json({ error: 'Not found' }, 404);
  if (tags.some((tag) => tag.id !== id && sameTagName(tag.name, name))) return c.json({ error: 'name already used' }, 409);
  await db.execute({ sql: 'UPDATE transaction_tags SET name = ? WHERE id = ? AND user_id = ?', args: [name, id, userId] });
  return c.json({ tag: { id, name } });
});

router.delete('/api/tags/:id', async (c) => {
  const deleted = await deleteTag(await getUserId(c), Number(c.req.param('id')));
  return deleted ? c.json({ ok: true }) : c.json({ error: 'Not found' }, 404);
});

// Body: { tags: string[], scope?: 'one' | 'similar' | 'same_amount' }. `tags` is the full list the payment ends up with.
router.patch('/api/transactions/:id/tags', async (c) => {
  const userId = await getUserId(c);
  const id = Number(c.req.param('id'));
  const body = await c.req.json().catch(() => ({}));
  const scope = body.scope ?? 'one';
  const names = Array.isArray(body.tags) ? body.tags.map(cleanTagName) : null;
  if (!names || !names.every(validName)) return c.json({ error: 'invalid tags' }, 400);
  if (!TAG_SCOPES.includes(scope)) return c.json({ error: 'invalid scope' }, 400);
  // Read like the list does, so tags set on a collapsed duplicate count as tags of the row shown.
  const shown = await fetchClassifiedTransactions(userId, {}, { includePending: true, classify: false });
  const row = shown.find((tx) => Number(tx.id) === id);
  if (!row) return c.json({ error: 'Not found' }, 404);
  return c.json({ tags: await saveTags(userId, row, names, scope, shown) });
});

export default router;
