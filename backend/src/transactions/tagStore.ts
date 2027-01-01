import db from '../db.js';
import { changeRules, makeTagResolver, ruleMatches, sameTagName, tagChanges, tagMatchKey, directionOf } from './tags.js';
import type { Tag, TagRule, TagScope, TaggableRow } from './tags.types.js';

export async function loadTags(userId: number): Promise<{ tags: Tag[]; rules: TagRule[] }> {
  const [tags, rules] = await Promise.all([
    db.execute({ sql: 'SELECT id, name FROM transaction_tags WHERE user_id = ?', args: [userId] }),
    db.execute({
      sql: `SELECT r.tag_id, r.match_key, r.direction, r.amount, r.state
            FROM transaction_tag_rules r JOIN transaction_tags g ON g.id = r.tag_id WHERE g.user_id = ?`,
      args: [userId],
    }),
  ]);
  return {
    tags: (tags.rows as any[]).map((t) => ({ id: Number(t.id), name: String(t.name) }))
      .sort((a, b) => a.name.localeCompare(b.name, 'fr', { numeric: true, sensitivity: 'base' })),
    rules: (rules.rows as any[]).map((r) => ({
      tag_id: Number(r.tag_id), match_key: String(r.match_key), direction: Number(r.direction),
      amount: r.amount == null ? null : Number(r.amount), state: Number(r.state),
    })),
  };
}

/** Adds the tags of each row and drops the raw column they come from. */
export async function withTags<T extends TaggableRow>(userId: number, rows: T[]): Promise<{ rows: (T & { tags: Tag[] })[]; tags: Tag[] }> {
  const { tags, rules } = await loadTags(userId);
  const resolve = makeTagResolver(tags, rules);
  return { tags, rows: rows.map((row) => ({ ...row, tags: resolve(row), tag_links: undefined })) };
}

type ShownRow = TaggableRow & { id: number };

async function setTag(tagId: number, on: boolean, scope: TagScope, row: ShownRow, rules: TagRule[], shown: ShownRow[]) {
  if (scope === 'one') {
    await db.execute({
      sql: `INSERT INTO transaction_tag_links (transaction_id, tag_id, state) VALUES (?, ?, ?)
            ON CONFLICT(transaction_id, tag_id) DO UPDATE SET state = excluded.state`,
      args: [row.id, tagId, on ? 1 : 0],
    });
    return;
  }
  // The rule now speaks for these payments: earlier choices made one by one would hide it.
  const links = await db.execute({
    sql: `SELECT t.id, t.label, t.amount FROM transaction_tag_links l JOIN transactions t ON t.id = l.transaction_id
          WHERE l.tag_id = ?`,
    args: [tagId],
  });
  const reach = {
    match_key: tagMatchKey(row.label), direction: directionOf(row.amount), amount: scope === 'same_amount' ? row.amount : null,
  };
  const replaced = (links.rows as any[])
    .filter((link) => Number(link.id) === row.id || ruleMatches(reach, { label: link.label, amount: Number(link.amount) }));
  // A choice still seen on a row of the list comes from a hidden duplicate with another label: the row needs its own.
  const own = new Set((links.rows as any[]).map((link) => Number(link.id)));
  const inherited = shown.filter((other) => !own.has(Number(other.id)) && ruleMatches(reach, other)
    && (other.tag_links || '').split(',').some((link) => Number(link.split(':')[0]) === tagId));
  await db.batch([
    { sql: 'DELETE FROM transaction_tag_rules WHERE tag_id = ?', args: [tagId] },
    ...changeRules(rules, tagId, on, scope, row).filter((rule) => rule.tag_id === tagId).map((rule) => ({
      sql: 'INSERT INTO transaction_tag_rules (tag_id, match_key, direction, amount, state) VALUES (?, ?, ?, ?, ?)',
      args: [rule.tag_id, rule.match_key, rule.direction, rule.amount, rule.state],
    })),
    ...replaced.map((link) => ({
      sql: 'DELETE FROM transaction_tag_links WHERE transaction_id = ? AND tag_id = ?', args: [Number(link.id), tagId],
    })),
    ...inherited.map((other) => ({
      sql: 'INSERT INTO transaction_tag_links (transaction_id, tag_id, state) VALUES (?, ?, ?)', args: [Number(other.id), tagId, on ? 1 : 0],
    })),
  ], 'write');
}

/**
 * Gives a payment exactly the tags named, creating the missing ones, and carries the change to the payments in scope.
 * `shown` is the whole list, read like the page does.
 */
export async function saveTags(userId: number, row: ShownRow, names: string[], asked: TagScope, shown: ShownRow[]): Promise<Tag[]> {
  const scope = tagMatchKey(row.label) ? asked : 'one';
  const { tags, rules } = await loadTags(userId);
  const current = makeTagResolver(tags, rules)(row);
  const wanted: Tag[] = [];
  for (const name of names) {
    let tag = [...tags, ...wanted].find((known) => sameTagName(known.name, name));
    if (!tag) {
      const added = await db.execute({ sql: 'INSERT INTO transaction_tags (user_id, name) VALUES (?, ?)', args: [userId, name] });
      tag = { id: Number(added.lastInsertRowid), name };
    }
    if (!wanted.includes(tag)) wanted.push(tag);
  }
  const { on, off } = tagChanges(current, wanted, scope);
  for (const tag of on) await setTag(tag.id, true, scope, row, rules, shown);
  for (const tag of off) await setTag(tag.id, false, scope, row, rules, shown);
  return wanted;
}

export async function deleteTag(userId: number, id: number): Promise<boolean> {
  const owned = await db.execute({ sql: 'SELECT id FROM transaction_tags WHERE id = ? AND user_id = ?', args: [id, userId] });
  if (owned.rows.length === 0) return false;
  await db.batch([
    { sql: 'DELETE FROM transaction_tag_links WHERE tag_id = ?', args: [id] },
    { sql: 'DELETE FROM transaction_tag_rules WHERE tag_id = ?', args: [id] },
    { sql: 'DELETE FROM transaction_tags WHERE id = ?', args: [id] },
  ], 'write');
  return true;
}
