import type { CalendarEvent, CalendarFilters, CalendarTotals } from './types';

export function filterEvents(events: CalendarEvent[], filters: CalendarFilters): CalendarEvent[] {
  return events.filter(e => !filters.entities.includes(e.entity) && !filters.categories.includes(e.category));
}

const cents = (n: number) => Math.round(n * 100) / 100;

/** Stays are information only: their money counts once, through the payout. */
export function monthTotals(events: CalendarEvent[], today: string): CalendarTotals {
  const money = events.filter(e => e.category !== 'stay');
  const income = cents(money.reduce((s, e) => s + Math.max(0, e.amount ?? 0), 0));
  const expenses = cents(money.reduce((s, e) => s + Math.min(0, e.amount ?? 0), 0));
  return {
    income, expenses, net: cents(income + expenses),
    upcoming: money.filter(e => e.date >= today && (e.status === 'planned' || e.status === 'estimated')).length,
  };
}
