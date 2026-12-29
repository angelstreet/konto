/** Smoobu stays (information only) and their net payouts (the income). */
import { PAYOUT_DUE } from '../constants.js';
import { addDays, diffDays, toDay } from '../dates.js';
import { entityOf, type CalendarContext } from '../context.js';
import { eventStatus } from '../status.js';
import type { CalendarEvent } from '../types.js';

export function payoutEvents(ctx: CalendarContext): CalendarEvent[] {
  const { input } = ctx;
  const assets = new Map(input.assets.map(a => [a.id, a]));
  const txById = new Map(ctx.transactions.map(t => [t.id, t]));
  const events: CalendarEvent[] = [];
  const paid = new Set<string>();

  // One event per bank credit, whatever number of bookings it pays.
  const byTx = new Map<number, { amount: number; assetId: number }>();
  for (const link of input.links) {
    if (!txById.has(link.transaction_id)) continue;
    paid.add(link.booking_id);
    const row = byTx.get(link.transaction_id) ?? { amount: 0, assetId: link.asset_id };
    row.amount = Math.round((row.amount + link.amount) * 100) / 100;
    byTx.set(link.transaction_id, row);
  }
  for (const [txId, { amount, assetId }] of byTx) {
    const tx = txById.get(txId)!;
    const asset = assets.get(assetId);
    ctx.claimed.add(txId);
    events.push({
      key: `payout:${txId}`, date: toDay(tx.date), title: asset?.name ?? '', amount, category: 'payout',
      entity: entityOf(asset?.company_id), status: 'received', done: false, detail: asset?.name ?? null, link: '/property-roi',
    });
  }

  for (const booking of input.bookings) {
    const asset = assets.get(booking.asset_id);
    const base = { entity: entityOf(asset?.company_id), title: asset?.name ?? '', detail: asset?.name ?? null, link: '/property-roi', done: false };
    events.push({
      ...base, key: `stay:${booking.id}`, date: booking.arrival, amount: null, category: 'stay', status: 'info',
      detail: `${booking.arrival} → ${booking.departure} (${diffDays(booking.arrival, booking.departure)})`,
    });
    if (paid.has(booking.id) || !(booking.expected_payout > 0)) continue;
    const due = PAYOUT_DUE[booking.channel as keyof typeof PAYOUT_DUE];
    const anchor = due ? booking[due.anchor] : booking.arrival;
    const date = addDays(anchor, due?.expected ?? 0);
    const key = `expected:${booking.id}`;
    const done = ctx.marks.get(key)?.done === true;
    events.push({
      ...base, key, date, amount: booking.expected_payout, category: 'payout', done,
      // Direct bookings are not paid through a channel, so no bank credit can confirm them.
      status: eventStatus({
        date, today: input.today, amount: booking.expected_payout, settled: done, estimated: true,
        canBeLate: !!due, graceDays: due ? due.latest - due.expected : 0,
      }),
    });
  }
  return events;
}
