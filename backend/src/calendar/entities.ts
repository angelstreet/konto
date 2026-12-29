import type { CalendarCompany, CalendarEntity } from './types.js';

export const isHolding = (c: CalendarCompany) =>
  /holding/i.test(`${c.name} ${c.legal_form ?? ''}`) || String(c.naf_code ?? '').startsWith('64.20');

export const isSci = (c: CalendarCompany) => /\bSCI\b|soci[eé]t[eé] civile/i.test(`${c.name} ${c.legal_form ?? ''}`);

export function calendarEntities(companies: CalendarCompany[]): CalendarEntity[] {
  return [
    { id: 'personal', name: null, kind: 'personal' },
    ...companies.map((c): CalendarEntity => ({
      id: `company:${c.id}`, name: c.name, kind: isHolding(c) ? 'holding' : isSci(c) ? 'sci' : 'company',
    })),
  ];
}
