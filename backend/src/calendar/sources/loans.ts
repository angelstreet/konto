import { WINDOWS } from '../constants.js';
import { dayInMonth, monthsBetween, toDay } from '../dates.js';
import { closeTo, entityOf, type CalendarContext } from '../context.js';
import { eventStatus } from '../status.js';
import type { CalendarEvent, CalendarLoan } from '../types.js';

export function loanEvents(ctx: CalendarContext, from: string, to: string): CalendarEvent[] {
  const events: CalendarEvent[] = [];
  for (const loan of ctx.input.loans) {
    if (!(loan.monthly_payment > 0)) continue;
    const entity = entityOf(loan.company_id);
    const isPayment = (tx: { bank_account_id: number; amount: number }) =>
      ctx.accounts.get(tx.bank_account_id)?.type !== 'loan'
      && tx.amount < 0 && closeTo(-tx.amount, loan.monthly_payment, 0.01);
    const day = debitDay(ctx, loan, isPayment);
    for (const month of monthsBetween(from, to)) {
      const date = dayInMonth(Number(month.slice(0, 4)), Number(month.slice(5)), day.day);
      if (loan.start_date && date <= toDay(loan.start_date)) continue;
      if (loan.end_date && month > loan.end_date.slice(0, 7)) continue;
      const tx = ctx.claim({
        date, window: WINDOWS.loan,
        match: t => isPayment(t) && ctx.entityOfTx(t) === entity,
      });
      const key = `loan:${loan.account_id}:${month}`;
      const done = ctx.marks.get(key)?.done === true;
      const amount = -(tx ? -tx.amount : loan.monthly_payment);
      events.push({
        key, date: tx ? toDay(tx.date) : date, title: loan.name, amount, category: 'loan', entity, done,
        detail: loan.name, link: `/loans/${loan.account_id}`,
        status: eventStatus({
          date, today: ctx.input.today, amount, settled: !!tx || done, estimated: day.guessed,
          canBeLate: ctx.covered(entity, date),
        }),
      });
    }
  }
  return events;
}

/** The stored debit day, else the one seen in the bank history. */
function debitDay(ctx: CalendarContext, loan: CalendarLoan, isPayment: (tx: any) => boolean) {
  const stored = loan.start_date || loan.end_date;
  if (stored) return { day: Number(toDay(stored).slice(8)), guessed: false };
  const seen = [...ctx.transactions].reverse().find(isPayment);
  return { day: seen ? Number(toDay(seen.date).slice(8)) : 1, guessed: true };
}
