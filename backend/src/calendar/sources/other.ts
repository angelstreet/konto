import { DIVIDEND_RE } from '../constants.js';
import { toDay } from '../dates.js';
import { entityOf, type CalendarContext } from '../context.js';
import { eventStatus } from '../status.js';
import type { CalendarEvent } from '../types.js';

/** Dividends only as they were really received: none is ever estimated. */
export function dividendEvents(ctx: CalendarContext): CalendarEvent[] {
  return ctx.transactions
    .filter(t => t.amount > 0 && !ctx.claimed.has(t.id) && DIVIDEND_RE.test(t.label))
    .map(t => ({
      key: `div:${t.id}`, date: toDay(t.date), title: t.label, amount: t.amount, category: 'dividend' as const,
      entity: ctx.entityOfTx(t), status: 'received' as const, done: false,
      detail: ctx.accounts.get(t.bank_account_id)?.name ?? null, link: '/transactions',
    }));
}

export function customEvents(ctx: CalendarContext): CalendarEvent[] {
  return ctx.input.custom.map(c => {
    const key = `custom:${c.id}`;
    const done = ctx.marks.get(key)?.done === true;
    return {
      key, customId: c.id, date: c.date, title: c.title, amount: c.amount, category: 'custom' as const,
      entity: entityOf(c.company_id), done, detail: null, link: null,
      status: eventStatus({ date: c.date, today: ctx.input.today, amount: c.amount, settled: done, graceDays: 0 }),
    };
  });
}
