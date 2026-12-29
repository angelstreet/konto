/** Rents and running costs typed on a property, unless another source already shows them. */
import { LOAN_LABEL_RE, PROPERTY_TAX_COST_RE, WINDOWS } from '../constants.js';
import { dayInMonth, monthsBetween, toDay } from '../dates.js';
import { closeTo, entityOf, type CalendarContext } from '../context.js';
import { eventStatus } from '../status.js';
import type { ActiveTemplate } from './deadlines.js';
import type { CalendarAsset, CalendarAssetLine, CalendarEvent, CalendarSeries } from '../types.js';

/** Short-term lets with Smoobu bookings earn through their payouts, never through a typed rent. */
function rentLines(ctx: CalendarContext, asset: CalendarAsset): CalendarAssetLine[] {
  if (ctx.input.bookings.some(b => b.asset_id === asset.id) || ctx.input.links.some(l => l.asset_id === asset.id)) return [];
  const typed = ctx.input.revenues.filter(r => r.asset_id === asset.id);
  if (typed.length > 0) return typed;
  if (asset.property_usage !== 'rented_long' || !asset.monthly_rent) return [];
  return [{ id: 0, asset_id: asset.id, label: '', amount: asset.monthly_rent, frequency: 'monthly' }];
}

function lineEvents(
  ctx: CalendarContext, asset: CalendarAsset, line: CalendarAssetLine, kind: 'rent' | 'charge', from: string, to: string,
): CalendarEvent[] {
  const entity = entityOf(asset.company_id);
  const sign = kind === 'rent' ? 1 : -1;
  const created = toDay(line.created_at);
  const months = monthsBetween(from, to).filter(m =>
    line.frequency === 'monthly' ? true
      : line.frequency === 'yearly' ? !!created && m.slice(5) === created.slice(5, 7)
        : !!created && m === created.slice(0, 7));
  const events: CalendarEvent[] = [];
  for (const month of months) {
    const day = line.frequency === 'monthly' ? 5 : Number(created.slice(8));
    let date = dayInMonth(Number(month.slice(0, 4)), Number(month.slice(5)), day);
    const tx = ctx.claim({
      date,
      window: line.frequency === 'monthly' ? WINDOWS[kind] : WINDOWS.deadline,
      match: t => t.amount * sign > 0 && ctx.entityOfTx(t) === entity
        && (t.asset_id == null || t.asset_id === asset.id) && closeTo(Math.abs(t.amount), line.amount, 0.02),
    });
    if (tx) date = toDay(tx.date);
    const key = `${kind}:${asset.id}:${line.id}:${month}`;
    const done = ctx.marks.get(key)?.done === true;
    const amount = sign * (tx ? Math.abs(tx.amount) : line.amount);
    events.push({
      key, date, title: line.label || asset.name, amount, category: kind, entity, done, detail: asset.name, link: '/assets',
      status: eventStatus({
        date, today: ctx.input.today, amount, settled: !!tx || done,
        estimated: line.frequency !== 'monthly', canBeLate: ctx.covered(entity, date),
      }),
    });
  }
  return events;
}

export function rentEvents(ctx: CalendarContext, from: string, to: string): CalendarEvent[] {
  return ctx.input.assets.flatMap(asset =>
    rentLines(ctx, asset).flatMap(line => lineEvents(ctx, asset, line, 'rent', from, to)));
}

export function costEvents(
  ctx: CalendarContext, templates: ActiveTemplate[], from: string, to: string,
): CalendarEvent[] {
  // Each recurring series or loan can stand for one typed cost only.
  const usedSeries = new Set<number>();
  const usedLoans = new Set<number>();
  const represented = (asset: CalendarAsset, line: CalendarAssetLine) => {
    const companyId = asset.company_id ?? 0;
    if (PROPERTY_TAX_COST_RE.test(line.label)
      && templates.some(t => t.enabled && t.key === 'taxe_fonciere' && t.company_id === companyId)) return true;
    const loan = ctx.input.loans.find(l => !usedLoans.has(l.account_id)
      && (l.company_id ?? 0) === companyId && closeTo(line.amount, l.monthly_payment, LOAN_LABEL_RE.test(line.label) ? 0.05 : 0.005));
    if (loan) { usedLoans.add(loan.account_id); return true; }
    const sameSeries = (s: CalendarSeries) => {
      if (usedSeries.has(s.id) || s.status !== 'active') return false;
      if ((ctx.accounts.get(s.bank_account_id)?.company_id ?? 0) !== companyId) return false;
      const perMonth = line.frequency === 'yearly' ? s.expected_amount * (s.cadence === 'annual' ? 1 : 12) : s.expected_amount;
      return s.asset_id === asset.id ? closeTo(perMonth, line.amount, 0.1)
        : s.asset_id == null && Math.abs(perMonth - line.amount) <= 0.5;
    };
    const series = ctx.input.series.find(sameSeries);
    if (series) usedSeries.add(series.id);
    return !!series;
  };
  return ctx.input.assets.flatMap(asset => ctx.input.costs
    .filter(c => c.asset_id === asset.id && c.amount > 0 && !represented(asset, c))
    .flatMap(line => lineEvents(ctx, asset, line, 'charge', from, to)));
}
