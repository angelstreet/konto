/** Recurring debits: what was really paid, then what the detector expects next. */
import { LOAN_LABEL_RE, WINDOWS } from '../constants.js';
import { addDays, dayInMonth, toDay } from '../dates.js';
import { LOAN_REPAYMENT_RE } from '../../services/assetCashflow.js';
import { closeTo, entityOf, type CalendarContext } from '../context.js';
import { eventStatus } from '../status.js';
import type { ActiveTemplate } from './deadlines.js';
import type { CalendarEvent, CalendarSeries } from '../types.js';

const CADENCE_MONTHS = { monthly: 1, quarterly: 3, semiannual: 6, annual: 12 };

/** A series already shown as a loan payment or a tax deadline. */
function shownElsewhere(ctx: CalendarContext, series: CalendarSeries, templates: ActiveTemplate[], companyId: number) {
  const label = series.sample_label || series.name;
  const own = ctx.transactions.filter(t => t.series_id === series.id);
  if (own.some(t => ctx.claimed.has(t.id))) return true;
  if (LOAN_REPAYMENT_RE.test(label) || series.category === 'prêt') return true;
  if (LOAN_LABEL_RE.test(label) && ctx.input.loans.some(l => closeTo(series.expected_amount, l.monthly_payment, 0.02))) return true;
  return templates.some(t => t.enabled && t.company_id === companyId && t.definition.pattern.test(label));
}

export function subscriptionEvents(ctx: CalendarContext, templates: ActiveTemplate[], from: string, to: string): CalendarEvent[] {
  const events: CalendarEvent[] = [];
  const { today } = ctx.input;
  for (const series of ctx.input.series) {
    if (series.status !== 'active') continue;
    const account = ctx.accounts.get(series.bank_account_id);
    if (!account) continue;
    const companyId = account.company_id ?? 0;
    if (shownElsewhere(ctx, series, templates, companyId)) continue;
    const entity = entityOf(companyId);
    const push = (date: string, amount: number, settledTx: boolean) => {
      const key = `sub:${series.id}:${date.slice(0, 7)}`;
      if (events.some(e => e.key === key)) return;
      const done = ctx.marks.get(key)?.done === true;
      events.push({
        key, date, title: series.name, amount, category: 'subscription', entity, done,
        detail: account.name, link: '/subscriptions',
        status: eventStatus({ date, today, amount, settled: settledTx || done, estimated: series.amount_varies }),
      });
    };

    let last = '';
    for (const tx of ctx.transactions) {
      if (tx.series_id !== series.id || tx.amount >= 0) continue;
      ctx.claimed.add(tx.id);
      last = toDay(tx.date);
      push(last, tx.amount, true);
    }

    const next = series.next_expected ? toDay(series.next_expected) : null;
    if (!next) continue;
    const step = CADENCE_MONTHS[series.cadence] ?? 1;
    // Silent for a whole period: probably cancelled, so only the missed payment is shown.
    const stopped = addDays(next, step * 31) < today;
    const [year, month, day] = next.split('-').map(Number);
    for (let k = 0; ; k++) {
      const date = dayInMonth(year, month + k * step, day);
      if (date > to || (stopped && k > 0)) break;
      // Already paid around that day.
      if (date < from || (last && date <= addDays(last, WINDOWS.subscription.before))) continue;
      push(date, -series.expected_amount, false);
    }
  }
  return events;
}
