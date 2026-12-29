// Demo mode's financial calendar: the real engine of the API, run in the browser on the demo data.
import { buildCalendar } from '../../../backend/src/calendar/aggregate';
import { calendarEntities } from '../../../backend/src/calendar/entities';
import { parseCustomEvent, parseMark, parseTemplate } from '../../../backend/src/calendar/requests';
import { resolveTemplates } from '../../../backend/src/calendar/sources/deadlines';
import type { CalendarInput } from '../../../backend/src/calendar/types';
import { demoStays, seedDemoCalendar } from './calendarData';
import { isoDate } from './data';

const failure = (status: number, error: string) => ({ __sandboxResponse: true, status, body: { error } });

export function demoCalendarInput(data: any, from: string, to: string, now: Date): CalendarInput {
  data.calendar ??= seedDemoCalendar(now);
  const assets: any[] = data.assets || [];
  const loans = (data.loan_details || []).flatMap((d: any) => {
    const account = data.accounts.find((a: any) => a.id === d.bank_account_id && a.balance !== 0);
    return account ? [{ ...d, account_id: account.id, name: account.name, company_id: account.company_id }] : [];
  });
  return {
    today: isoDate(now), from, to,
    companies: data.companies,
    accounts: data.accounts,
    transactions: data.transactions.map((t: any) => ({ ...t, series_id: t.recurring_id ?? null })),
    loans,
    series: (data.recurring || []).map((r: any) => ({ ...r, name: r.display_name })),
    assets,
    costs: assets.flatMap(a => (a.costs || []).map((c: any) => ({ ...c, asset_id: a.id }))),
    revenues: assets.flatMap(a => (a.revenues || []).map((r: any) => ({ ...r, asset_id: a.id }))),
    ...demoStays(data.transactions, now),
    ...data.calendar,
  };
}

export function demoCalendarRoute(route: string, params: URLSearchParams, method: string, body: any, data: any, now: Date) {
  data.calendar ??= seedDemoCalendar(now);
  const calendar = data.calendar;
  const companyKnown = (id: number | null) => !id || data.companies.some((c: any) => c.id === id);

  if (route === '/calendar' && method === 'GET') {
    const input = demoCalendarInput(data, String(params.get('from')), String(params.get('to')), now);
    return { today: input.today, events: buildCalendar(input), entities: calendarEntities(input.companies) };
  }
  if (route === '/calendar/marks' && method === 'PUT') {
    const mark = parseMark(body);
    if (!mark) return failure(400, 'Invalid mark');
    const old = calendar.marks.find((m: any) => m.event_key === mark.event_key);
    if (old) Object.assign(old, mark);
    else calendar.marks.push({ done: null, date: null, amount: null, ...mark });
    return { ok: true };
  }
  if (route === '/calendar/templates') {
    if (method === 'GET') {
      const input = demoCalendarInput(data, isoDate(now), isoDate(now), now);
      return {
        templates: resolveTemplates(input).map(({ definition: _, ...t }) => t),
        entities: calendarEntities(input.companies),
      };
    }
    const template = parseTemplate(body);
    if (!template || !companyKnown(template.company_id)) return failure(400, 'Invalid template');
    calendar.templates = [
      ...calendar.templates.filter((t: any) => t.key !== template.key || t.company_id !== template.company_id), template,
    ];
    return { ok: true };
  }

  const id = Number(route.split('/')[3] || 0);
  const index = calendar.custom.findIndex((e: any) => e.id === id);
  if (id && index < 0) return failure(404, 'Not found');
  if (method === 'DELETE') {
    calendar.custom.splice(index, 1);
    return { ok: true };
  }
  const event = parseCustomEvent(body);
  if (!event || !companyKnown(event.company_id)) return failure(400, 'Invalid event');
  if (id) calendar.custom[index] = { ...event, id };
  else calendar.custom.push({ ...event, id: Math.max(0, ...calendar.custom.map((e: any) => e.id)) + 1 });
  return { ok: true };
}
