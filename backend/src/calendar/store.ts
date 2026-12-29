/** The calendar's own tables: template edits, custom events, done-marks. Always scoped to one user. */
import db from '../db.js';
import type { CalendarMark, CustomEvent, DeadlineTemplate } from './types.js';

export async function listStoredTemplates(userId: number): Promise<DeadlineTemplate[]> {
  const res = await db.execute({
    sql: 'SELECT template_key, company_id, label, months, day, amount, enabled FROM calendar_templates WHERE user_id = ?',
    args: [userId],
  });
  return (res.rows as any[]).map(r => ({
    key: String(r.template_key), company_id: Number(r.company_id), label: String(r.label || ''),
    months: String(r.months).split(',').filter(Boolean).map(Number), day: Number(r.day),
    amount: r.amount == null ? null : Number(r.amount), enabled: !!r.enabled,
  }));
}

export async function saveTemplate(userId: number, t: DeadlineTemplate): Promise<void> {
  await db.execute({
    sql: `INSERT INTO calendar_templates (user_id, template_key, company_id, label, months, day, amount, enabled)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(user_id, template_key, company_id) DO UPDATE SET
            label = excluded.label, months = excluded.months, day = excluded.day,
            amount = excluded.amount, enabled = excluded.enabled`,
    args: [userId, t.key, t.company_id, t.label, t.months.join(','), t.day, t.amount, t.enabled ? 1 : 0],
  });
}

export async function ownsCompany(userId: number, companyId: number): Promise<boolean> {
  const res = await db.execute({ sql: 'SELECT 1 FROM companies WHERE id = ? AND user_id = ?', args: [companyId, userId] });
  return res.rows.length > 0;
}

export async function listCustomEvents(userId: number): Promise<CustomEvent[]> {
  const res = await db.execute({
    sql: 'SELECT id, company_id, title, date, amount FROM calendar_events WHERE user_id = ?',
    args: [userId],
  });
  return (res.rows as any[]).map(r => ({
    id: Number(r.id), company_id: r.company_id == null ? null : Number(r.company_id),
    title: String(r.title), date: String(r.date), amount: r.amount == null ? null : Number(r.amount),
  }));
}

export async function createCustomEvent(userId: number, e: Omit<CustomEvent, 'id'>): Promise<number> {
  const res = await db.execute({
    sql: 'INSERT INTO calendar_events (user_id, company_id, title, date, amount) VALUES (?, ?, ?, ?, ?)',
    args: [userId, e.company_id, e.title, e.date, e.amount],
  });
  return Number(res.lastInsertRowid);
}

/** False when the event is not this user's. */
export async function updateCustomEvent(userId: number, e: CustomEvent): Promise<boolean> {
  const res = await db.execute({
    sql: 'UPDATE calendar_events SET company_id = ?, title = ?, date = ?, amount = ? WHERE id = ? AND user_id = ?',
    args: [e.company_id, e.title, e.date, e.amount, e.id, userId],
  });
  return res.rowsAffected > 0;
}

export async function deleteCustomEvent(userId: number, id: number): Promise<boolean> {
  const res = await db.execute({ sql: 'DELETE FROM calendar_events WHERE id = ? AND user_id = ?', args: [id, userId] });
  if (res.rowsAffected === 0) return false;
  await db.execute({ sql: 'DELETE FROM calendar_marks WHERE user_id = ? AND event_key = ?', args: [userId, `custom:${id}`] });
  return true;
}

export async function listMarks(userId: number): Promise<CalendarMark[]> {
  const res = await db.execute({ sql: 'SELECT event_key, done, date, amount FROM calendar_marks WHERE user_id = ?', args: [userId] });
  return (res.rows as any[]).map(r => ({
    event_key: String(r.event_key), done: r.done == null ? null : !!r.done,
    date: r.date ? String(r.date) : null, amount: r.amount == null ? null : Number(r.amount),
  }));
}

/** Writes only the fields given; null clears one. */
export async function saveMark(userId: number, key: string, fields: Partial<Omit<CalendarMark, 'event_key'>>): Promise<void> {
  const columns = (['done', 'date', 'amount'] as const).filter(c => fields[c] !== undefined);
  if (columns.length === 0) return;
  const values = columns.map(c => (c === 'done' && fields.done != null ? Number(fields.done) : (fields[c] as string | number | null)));
  await db.execute({
    sql: `INSERT INTO calendar_marks (user_id, event_key, ${columns.join(', ')})
          VALUES (?, ?, ${columns.map(() => '?').join(', ')})
          ON CONFLICT(user_id, event_key) DO UPDATE SET ${columns.map(c => `${c} = excluded.${c}`).join(', ')}`,
    args: [userId, key, ...values],
  });
}
