/** Stored generations and dismissed flags. */
import db from '../db.js';
import { HISTORY_LIMIT } from './constants.js';
import { parseScope } from './scope.js';
import type { Generation, InsightScope } from './types.js';

export async function dismissedIds(userId: number): Promise<Set<number>> {
  const res = await db.execute({ sql: 'SELECT transaction_id FROM ai_insight_dismissals WHERE user_id = ?', args: [userId] });
  return new Set(res.rows.map((r: any) => Number(r.transaction_id)));
}

/** Marks an expense as normal. False when the transaction is not this user's. */
export async function dismissExpense(userId: number, transactionId: number): Promise<boolean> {
  const owned = await db.execute({
    sql: 'SELECT 1 FROM transactions t JOIN bank_accounts ba ON ba.id = t.bank_account_id WHERE t.id = ? AND ba.user_id = ?',
    args: [transactionId, userId],
  });
  if (!owned.rows.length) return false;
  await db.execute({ sql: 'INSERT OR IGNORE INTO ai_insight_dismissals (user_id, transaction_id) VALUES (?, ?)', args: [userId, transactionId] });
  return true;
}

export async function saveGeneration(userId: number, g: Omit<Generation, 'id' | 'created_at'>): Promise<Generation> {
  const created_at = new Date().toISOString();
  const res = await db.execute({
    sql: `INSERT INTO ai_insights (user_id, scope, month, created_at, source, fallback_reason, provider, model,
            duration_ms, input_tokens, output_tokens, total_tokens, payload)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [userId, String(g.scope), g.month, created_at, g.source, g.fallback_reason, g.provider, g.model,
      g.duration_ms, g.usage.input, g.usage.output, g.usage.total,
      JSON.stringify({ lines: g.lines, figures: g.figures, periods: g.periods })],
  });
  return { ...g, id: Number(res.lastInsertRowid), created_at };
}

const count = (v: unknown) => (v === null || v === undefined ? null : Number(v));

/** Newest first, without the expenses dismissed since. */
export async function listGenerations(userId: number, scope: InsightScope, month: string): Promise<Generation[]> {
  const [res, dismissed] = await Promise.all([
    db.execute({
      sql: 'SELECT * FROM ai_insights WHERE user_id = ? AND scope = ? AND month = ? ORDER BY id DESC LIMIT ?',
      args: [userId, String(scope), month, HISTORY_LIMIT],
    }),
    dismissedIds(userId),
  ]);
  return res.rows.map((r: any) => {
    const payload = JSON.parse(String(r.payload));
    return {
      id: Number(r.id),
      scope: parseScope(r.scope) ?? scope,
      month: r.month,
      created_at: r.created_at,
      source: r.source,
      fallback_reason: r.fallback_reason,
      provider: r.provider,
      model: r.model,
      duration_ms: count(r.duration_ms),
      usage: { input: count(r.input_tokens), output: count(r.output_tokens), total: count(r.total_tokens) },
      lines: payload.lines,
      periods: payload.periods,
      figures: { ...payload.figures, unusual: payload.figures.unusual.filter((u: any) => !dismissed.has(u.transaction_id)) },
    };
  });
}
