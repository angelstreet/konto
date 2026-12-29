/** Turns request bodies into stored values, or null when they are not valid. Pure: the demo uses it too. */
import { DEADLINE_TEMPLATES } from './constants.js';
import { amountOrNull, isDay, isEventKey } from './validate.js';
import type { CalendarMark, CustomEvent, DeadlineTemplate } from './types.js';

export function parseCustomEvent(body: any): Omit<CustomEvent, 'id'> | null {
  const title = String(body?.title ?? '').trim().slice(0, 120);
  const amount = amountOrNull(body?.amount ?? null);
  const company = body?.company_id ? Number(body.company_id) : null;
  if (!title || !isDay(body?.date) || amount === undefined || (company !== null && !Number.isInteger(company))) return null;
  return { title, date: body.date, amount, company_id: company };
}

export function parseMark(body: any): (Partial<CalendarMark> & { event_key: string }) | null {
  if (!isEventKey(body?.key)) return null;
  const mark: Partial<CalendarMark> & { event_key: string } = { event_key: body.key };
  if (body.done !== undefined) mark.done = !!body.done;
  // Only a generated tax deadline can be moved or repriced; the rest comes from its source.
  if (body.date !== undefined || body.amount !== undefined) {
    if (!body.key.startsWith('tax:')) return null;
    if (body.date !== undefined) {
      if (body.date !== null && !isDay(body.date)) return null;
      mark.date = body.date;
    }
    if (body.amount !== undefined) {
      const amount = amountOrNull(body.amount);
      if (amount === undefined) return null;
      mark.amount = amount === null ? null : Math.abs(amount);
    }
  }
  return mark;
}

export function parseTemplate(body: any): DeadlineTemplate | null {
  const companyId = Number(body?.company_id ?? 0);
  const scope = companyId ? 'company' : 'personal';
  const months: number[] = Array.isArray(body?.months) ? [...new Set<number>(body.months.map(Number))].sort((a, b) => a - b) : [];
  const day = Number(body?.day);
  const amount = amountOrNull(body?.amount ?? null);
  if (!DEADLINE_TEMPLATES.some(d => d.key === body?.key && d.scope === scope)) return null;
  if (!Number.isInteger(companyId) || companyId < 0 || amount === undefined) return null;
  if (!months.length || months.some(m => !Number.isInteger(m) || m < 1 || m > 12)) return null;
  if (!Number.isInteger(day) || day < 1 || day > 31) return null;
  return {
    key: body.key, company_id: companyId, label: String(body.label ?? '').trim().slice(0, 120),
    months, day, amount: amount === null ? null : Math.abs(amount), enabled: !!body.enabled,
  };
}
