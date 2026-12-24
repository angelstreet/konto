import type { Client } from '@libsql/client';
import { SYSTEM_RULES } from './categorizer.js';

type Executor = Pick<Client, 'execute'>;

/**
 * Converge a user's `source = 'system'` category_rules rows to the current
 * in-code SYSTEM_RULES: insert missing rules, update changed category/scope/
 * priority, and delete obsolete or duplicate system rows.
 *
 * Never touches `source = 'user'` rows. Rows whose pattern stays keep their
 * `asset_id` link because updates never overwrite it. Idempotent: running it
 * repeatedly leaves the same rows.
 */
export async function syncSystemRules(db: Executor, userId: number): Promise<void> {
  const existing = await db.execute({
    sql: `SELECT id, pattern, match_type, category, scope, priority
          FROM category_rules
          WHERE user_id = ? AND source = 'system'
          ORDER BY id ASC`,
    args: [userId],
  });

  const currentByPattern = new Map<string, (typeof SYSTEM_RULES)[number]>();
  for (const rule of SYSTEM_RULES) {
    currentByPattern.set(rule.pattern.source, rule);
  }

  const keep: Array<{ row: any; rule: (typeof SYSTEM_RULES)[number] }> = [];
  const staleIds: number[] = [];
  const seen = new Set<string>();
  for (const row of existing.rows as any[]) {
    const pattern = String(row.pattern);
    const rule = currentByPattern.get(pattern);
    if (!rule || seen.has(pattern)) {
      staleIds.push(Number(row.id));
      continue;
    }
    seen.add(pattern);
    keep.push({ row, rule });
  }

  // Delete obsolete/duplicate system rows first so scope changes cannot hit
  // the (user_id, pattern, match_type, scope, source) unique index.
  for (const id of staleIds) {
    await db.execute({
      sql: "DELETE FROM category_rules WHERE id = ? AND user_id = ? AND source = 'system'",
      args: [id, userId],
    });
  }

  for (const { row, rule } of keep) {
    const changed =
      String(row.match_type) !== 'regex' ||
      String(row.category) !== rule.category ||
      String(row.scope) !== rule.scope ||
      Number(row.priority) !== Number(rule.priority);
    if (!changed) continue;
    await db.execute({
      sql: `UPDATE category_rules
            SET match_type = 'regex', category = ?, scope = ?, priority = ?
            WHERE id = ? AND user_id = ? AND source = 'system'`,
      args: [rule.category, rule.scope, rule.priority, Number(row.id), userId],
    });
  }

  for (const rule of SYSTEM_RULES) {
    const pattern = rule.pattern.source;
    if (seen.has(pattern)) continue;
    await db.execute({
      sql: `INSERT OR IGNORE INTO category_rules (user_id, pattern, match_type, category, scope, priority, source)
            VALUES (?, ?, 'regex', ?, ?, ?, 'system')`,
      args: [userId, pattern, rule.category, rule.scope, rule.priority],
    });
  }
}
