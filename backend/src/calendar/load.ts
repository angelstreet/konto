/** Reads one user's data for the calendar engine. Every query is scoped to that user. */
import db from '../db.js';
import { dedupeTransactions } from '../dedupe.js';
import { isPending } from '../transactions/pending.js';
import { loadInsertPasses } from '../transactions/insertPasses.js';
import { normalizeLabel } from '../normalizer.js';
import { getFiatEurRates, FIAT_CURRENCIES } from '../shared.js';
import { getRecurringResponse } from '../classificationService.js';
import { addDays } from './dates.js';
import { listCustomEvents, listMarks, listStoredTemplates } from './store.js';
import type { CalendarInput, CalendarTx } from './types.js';

const rows = async <T = any>(sql: string, args: (string | number)[]) => (await db.execute({ sql, args })).rows as unknown as T[];
const num = (v: unknown) => (v == null ? null : Number(v));

export async function loadCalendarInput(userId: number, from: string, to: string, today: string): Promise<CalendarInput> {
  // History reaches far enough back to settle the earliest events the engine builds.
  const since = addDays(from < today ? from : today, -430);
  const [companies, accountRows, txRows, loans, assets, costs, revenues, bookings, links, recurring, templates, custom, marks] =
    await Promise.all([
      rows('SELECT id, name, legal_form, naf_code, ceased_at FROM companies WHERE user_id = ? ORDER BY name', [userId]),
      rows('SELECT id, name, custom_name, type, company_id, currency, hidden FROM bank_accounts WHERE user_id = ?', [userId]),
      rows(`SELECT t.*
            FROM transactions t JOIN bank_accounts ba ON ba.id = t.bank_account_id
            WHERE ba.user_id = ? AND ba.hidden = 0 AND substr(t.date, 1, 10) >= ?`, [userId, since]),
      rows(`SELECT ba.id, ba.name, ba.custom_name, ba.company_id, ba.currency, ld.monthly_payment, ld.start_date, ld.end_date
            FROM bank_accounts ba JOIN loan_details ld ON ld.bank_account_id = ba.id AND ld.user_id = ba.user_id
            WHERE ba.user_id = ? AND ba.type = 'loan' AND ba.hidden = 0 AND ba.balance != 0`, [userId]),
      rows('SELECT id, type, name, company_id, property_usage, monthly_rent FROM assets WHERE user_id = ?', [userId]),
      rows(`SELECT c.id, c.asset_id, c.label, c.amount, c.frequency, c.created_at FROM asset_costs c
            JOIN assets a ON a.id = c.asset_id WHERE a.user_id = ?`, [userId]),
      rows(`SELECT r.id, r.asset_id, r.label, r.amount, r.frequency, r.created_at FROM asset_revenues r
            JOIN assets a ON a.id = r.asset_id WHERE a.user_id = ?`, [userId]),
      // The snapshot and the links written by the booking matcher.
      rows(`SELECT smoobu_booking_id AS id, asset_id, channel, arrival, departure, expected_payout
            FROM smoobu_bookings WHERE user_id = ? AND departure >= ?`, [userId, since]),
      rows(`SELECT l.smoobu_booking_id AS booking_id, l.transaction_id, l.asset_id, l.allocated_amount AS amount
            FROM booking_transaction_links l
            JOIN transactions t ON t.id = l.transaction_id
            JOIN bank_accounts ba ON ba.id = t.bank_account_id
            WHERE l.user_id = ? AND ba.user_id = ?`, [userId, userId]),
      getRecurringResponse(userId),
      listStoredTemplates(userId),
      listCustomEvents(userId),
      listMarks(userId),
    ]);

  const accounts = accountRows.map(a => ({
    id: Number(a.id), name: String(a.custom_name || a.name), type: String(a.type),
    company_id: num(a.company_id), currency: String(a.currency || 'EUR'),
  }));
  const byId = new Map(accounts.map(a => [a.id, a]));
  const rates = accounts.some(a => a.currency !== 'EUR') ? await getFiatEurRates() : {};
  /** Null for an account that is not in money (crypto). */
  const eur = (amount: number, currency: string) =>
    currency === 'EUR' ? amount : FIAT_CURRENCIES.has(currency) && rates[currency] ? amount / rates[currency] : null;

  const seriesByKey = new Map(recurring.series.map(s => [`${s.bank_account_id}|${s.counterparty_key}`, s.id]));
  const passes = await loadInsertPasses(db, userId);
  const transactions: CalendarTx[] = dedupeTransactions(txRows as any[], passes).filter((t: any) => !isPending(t)).flatMap((t: any) => {
    const amount = eur(Number(t.amount), byId.get(Number(t.bank_account_id))?.currency ?? 'EUR');
    if (amount == null) return [];
    const counterparty = t.counterparty_key || normalizeLabel(t.label || '').counterpartyKey;
    return [{
      id: Number(t.id), bank_account_id: Number(t.bank_account_id), date: String(t.date).slice(0, 10),
      amount: Math.round(amount * 100) / 100, label: String(t.label || ''),
      category: t.category_override || t.category || null, asset_id: num(t.asset_id),
      series_id: seriesByKey.get(`${t.bank_account_id}|${counterparty}`) ?? null,
    }];
  });

  return {
    today, from, to,
    companies: companies.map(c => ({ ...c, id: Number(c.id), name: String(c.name) })),
    accounts,
    transactions,
    loans: loans.map(l => ({
      account_id: Number(l.id), name: String(l.custom_name || l.name), company_id: num(l.company_id),
      monthly_payment: eur(Number(l.monthly_payment || 0), String(l.currency || 'EUR')) ?? 0,
      start_date: l.start_date ? String(l.start_date) : null, end_date: l.end_date ? String(l.end_date) : null,
    })),
    series: recurring.series.map(s => ({
      id: s.id, name: s.display_name, bank_account_id: Number(s.bank_account_id), cadence: s.cadence,
      expected_amount: eur(s.expected_amount, byId.get(Number(s.bank_account_id))?.currency ?? 'EUR') ?? 0,
      amount_varies: s.amount_varies, next_expected: s.next_expected, category: s.category,
      sample_label: s.sample_label, asset_id: s.asset_id, status: s.status,
    })),
    assets: assets.map(a => ({ ...a, id: Number(a.id), company_id: num(a.company_id), monthly_rent: num(a.monthly_rent) })),
    costs: costs as any,
    revenues: revenues as any,
    bookings: bookings.map(b => ({ ...b, id: String(b.id), asset_id: Number(b.asset_id), expected_payout: Number(b.expected_payout) })),
    links: links.map(l => ({ booking_id: String(l.booking_id), transaction_id: Number(l.transaction_id), asset_id: Number(l.asset_id), amount: Number(l.amount) })),
    templates, custom, marks,
  };
}
