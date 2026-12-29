/**
 * Builds the financial calendar from data already loaded. Pure (no database, no
 * network): the API and the browser demo both run it.
 *
 * The order of the sources matters. Each one claims the bank movements it
 * explains, so a payment is never shown twice.
 */
import { addDays } from './dates.js';
import { createContext } from './context.js';
import { payoutEvents } from './sources/payouts.js';
import { loanEvents } from './sources/loans.js';
import { deadlineEvents, resolveTemplates } from './sources/deadlines.js';
import { subscriptionEvents } from './sources/subscriptions.js';
import { costEvents, rentEvents } from './sources/property.js';
import { customEvents, dividendEvents } from './sources/other.js';
import type { CalendarEvent, CalendarInput } from './types.js';

/** How far around the requested period events are built, so matching does not depend on it. */
const LOOK_BACK_DAYS = 400;
const LOOK_AHEAD_DAYS = 40;

export function buildCalendar(input: CalendarInput): CalendarEvent[] {
  const ctx = createContext(input);
  const from = addDays(input.from < input.today ? input.from : input.today, -LOOK_BACK_DAYS);
  const to = addDays(input.to, LOOK_AHEAD_DAYS);
  const templates = resolveTemplates(input);
  return [
    ...payoutEvents(ctx),
    ...loanEvents(ctx, from, to),
    ...deadlineEvents(ctx, templates, from, to),
    ...subscriptionEvents(ctx, templates, from, to),
    ...rentEvents(ctx, from, to),
    ...costEvents(ctx, templates, from, to),
    ...dividendEvents(ctx),
    ...customEvents(ctx),
  ]
    .filter(e => e.date >= input.from && e.date <= input.to)
    .sort((a, b) => a.date.localeCompare(b.date) || a.key.localeCompare(b.key));
}
