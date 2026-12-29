import { describe, expect, test } from 'vitest';
import { buildCalendar } from '../../backend/src/calendar/aggregate';
import { eventStatus } from '../../backend/src/calendar/status';
import { parseMark, parseTemplate } from '../../backend/src/calendar/requests';
import type { CalendarInput, CalendarTx } from '../../backend/src/calendar/types';
import { filterEvents, monthTotals } from '../../frontend/src/calendar/totals';
import { generateDemoData } from '../../frontend/src/demo/data';
import { routeDemoRequest } from '../../frontend/src/demo/routes';

// Invented figures only.
const TODAY = '2026-06-20';
let nextId = 1;
const tx = (date: string, amount: number, label: string, extra: Partial<CalendarTx> = {}): CalendarTx =>
  ({ id: nextId++, bank_account_id: 1, date, amount, label, ...extra });

function input(extra: Partial<CalendarInput> = {}): CalendarInput {
  return {
    today: TODAY, from: '2026-06-01', to: '2026-06-30',
    companies: [], accounts: [{ id: 1, name: 'Courant', type: 'checking', company_id: null }],
    transactions: [tx('2025-01-02', -1, 'CB OLD')],
    loans: [], series: [], assets: [], costs: [], revenues: [], bookings: [], links: [], templates: [], custom: [], marks: [],
    ...extra,
  };
}

const studio = { id: 1, type: 'real_estate', name: 'Studio', company_id: null, property_usage: 'rented_short', monthly_rent: 900 };
const stay = { id: 'b1', asset_id: 1, channel: 'AIRBNB', arrival: '2026-06-02', departure: '2026-06-05', expected_payout: 300 };
const loan = { account_id: 9, name: 'Prêt', company_id: null, monthly_payment: 500, start_date: '2024-01-05', end_date: '2040-01-05' };
const series = (id: number, extra: object = {}) => ({
  id, name: `Série ${id}`, bank_account_id: 1, cadence: 'monthly' as const, expected_amount: 500, amount_varies: false,
  next_expected: '2026-07-05', status: 'active', ...extra,
});
const of = (events: ReturnType<typeof buildCalendar>, category: string) => events.filter(e => e.category === category);

describe('status', () => {
  const base = { date: '2026-06-10', today: TODAY, amount: -10, settled: false };
  test('settled events are paid or received by sign', () => {
    expect(eventStatus({ ...base, settled: true })).toBe('paid');
    expect(eventStatus({ ...base, settled: true, amount: 10 })).toBe('received');
  });
  test('overdue is late, unless nothing could have shown the payment', () => {
    expect(eventStatus(base)).toBe('late');
    expect(eventStatus({ ...base, canBeLate: false })).toBe('planned');
    expect(eventStatus({ ...base, date: '2026-06-19' })).toBe('planned');
    expect(eventStatus({ ...base, date: '2026-07-01', estimated: true })).toBe('estimated');
  });
});

describe('no double counting', () => {
  test('a matched payout counts once: neither the stay nor the typed rent adds to it', () => {
    const credit = tx('2026-06-03', 300, 'VIR AIRBNB', { asset_id: 1 });
    const events = buildCalendar(input({
      assets: [studio], bookings: [stay], transactions: [credit],
      revenues: [{ id: 1, asset_id: 1, label: 'Loyers', amount: 300, frequency: 'monthly' }],
      links: [{ booking_id: 'b1', transaction_id: credit.id, asset_id: 1, amount: 300 }],
    }));
    expect(of(events, 'stay')).toMatchObject([{ amount: null, status: 'info' }]);
    expect(of(events, 'payout')).toMatchObject([{ amount: 300, status: 'received' }]);
    expect(of(events, 'rent')).toEqual([]);
    expect(monthTotals(events, TODAY).income).toBe(300);
  });

  test('an unpaid booking is expected, then late after the channel window', () => {
    const [due] = of(buildCalendar(input({ assets: [studio], bookings: [stay] })), 'payout');
    expect(due).toMatchObject({ amount: 300, date: '2026-06-03', status: 'late' });
    const soon = { ...stay, arrival: '2026-06-19', departure: '2026-06-22' };
    expect(of(buildCalendar(input({ assets: [studio], bookings: [soon] })), 'payout')[0].status).toBe('estimated');
  });

  test('a payout credit cannot also settle a rent of another property', () => {
    const credit = tx('2026-06-05', 900, 'VIR AIRBNB');
    const flat = { ...studio, id: 2, name: 'T2', property_usage: 'rented_long' };
    const events = buildCalendar(input({
      assets: [studio, flat], bookings: [stay], transactions: [tx('2025-01-02', -1, 'CB'), credit],
      links: [{ booking_id: 'b1', transaction_id: credit.id, asset_id: 1, amount: 900 }],
    }));
    expect(of(events, 'rent')).toMatchObject([{ status: 'late' }]);
  });

  test('a loan payment is not also a subscription', () => {
    const debit = tx('2026-06-05', -500, 'PRLV BANQUE MENSUALITE', { series_id: 1 });
    const events = buildCalendar(input({ loans: [loan], series: [series(1)], transactions: [debit] }));
    expect(of(events, 'loan')).toMatchObject([{ amount: -500, status: 'paid' }]);
    expect(of(events, 'subscription')).toEqual([]);
    expect(monthTotals(events, TODAY).expenses).toBe(-500);
  });

  test('a typed property cost already seen as a recurring debit or the loan is not repeated', () => {
    const flat = { ...studio, property_usage: 'principal', monthly_rent: null };
    const events = buildCalendar(input({
      assets: [flat], loans: [loan],
      series: [series(2, { expected_amount: 80, asset_id: 1 })],
      transactions: [tx('2026-06-05', -80, 'PRLV SYNDIC', { series_id: 2 })],
      costs: [
        { id: 1, asset_id: 1, label: 'Copropriété', amount: 80, frequency: 'monthly' },
        { id: 2, asset_id: 1, label: 'Mensualité prêt', amount: 500, frequency: 'monthly' },
        { id: 3, asset_id: 1, label: 'Ménage', amount: 40, frequency: 'monthly' },
      ],
    }));
    expect(of(events, 'charge').map(e => e.title)).toEqual(['Ménage']);
  });

  test('a tax debit shows as the deadline, not also as a subscription', () => {
    const company = { id: 3, name: 'Acme SAS' };
    const events = buildCalendar(input({
      from: '2026-07-01', to: '2026-07-31', companies: [company],
      accounts: [{ id: 2, name: 'Pro', type: 'checking', company_id: 3 }],
      series: [series(3, { bank_account_id: 2, sample_label: 'PRLV DGFIP TVA', cadence: 'quarterly', expected_amount: 700 })],
    }));
    expect(of(events, 'tax')).toMatchObject([{ templateKey: 'tva', entity: 'company:3' }]);
    expect(of(events, 'subscription')).toEqual([]);
  });
});

describe('sources', () => {
  test('dividends only come from real transactions', () => {
    expect(of(buildCalendar(input()), 'dividend')).toEqual([]);
    const events = buildCalendar(input({ transactions: [tx('2026-06-12', 42, 'DIVIDENDE ACME')] }));
    expect(of(events, 'dividend')).toMatchObject([{ amount: 42, status: 'received' }]);
  });

  test('a stopped subscription shows the missed payment once', () => {
    const events = buildCalendar(input({ from: '2026-04-01', to: '2026-08-31', series: [series(4, { next_expected: '2026-04-05' })] }));
    expect(of(events, 'subscription').map(e => [e.date, e.status])).toEqual([['2026-04-05', 'late']]);
  });

  test('a deadline is editable and can be done; a disabled template generates nothing', () => {
    const template = { key: 'ir_solde', company_id: 0, label: '', months: [6], day: 10, amount: 250, enabled: true };
    const marks = [{ event_key: 'tax:ir_solde:0:2026-06', done: true, date: '2026-06-25', amount: 260 }];
    expect(of(buildCalendar(input({ templates: [template] })), 'tax')).toMatchObject([{ date: '2026-06-10', amount: -250, status: 'late' }]);
    expect(of(buildCalendar(input({ templates: [template], marks })), 'tax'))
      .toMatchObject([{ date: '2026-06-25', amount: -260, status: 'paid', done: true }]);
    expect(of(buildCalendar(input({ templates: [{ ...template, enabled: false }] })), 'tax')).toEqual([]);
  });

  test('filters and totals', () => {
    const events = buildCalendar(input({
      custom: [
        { id: 1, company_id: null, title: 'A', date: '2026-06-25', amount: -100 },
        { id: 2, company_id: 3, title: 'B', date: '2026-06-26', amount: 400 },
      ],
    }));
    expect(monthTotals(events, TODAY)).toEqual({ income: 400, expenses: -100, net: 300, upcoming: 2 });
    expect(filterEvents(events, { entities: ['company:3'], categories: [] }).map(e => e.title)).toEqual(['A']);
    expect(filterEvents(events, { entities: [], categories: ['custom'] })).toEqual([]);
  });

  test('only tax deadlines can be moved, and templates are checked', () => {
    expect(parseMark({ key: 'loan:1:2026-06', date: '2026-06-01' })).toBeNull();
    expect(parseMark({ key: 'stay:b1', done: true })).toBeNull();
    expect(parseMark({ key: 'loan:1:2026-06', done: true })).toEqual({ event_key: 'loan:1:2026-06', done: true });
    expect(parseTemplate({ key: 'tva', company_id: 0, months: [1], day: 1 })).toBeNull();
    expect(parseTemplate({ key: 'ir_solde', company_id: 0, months: [13], day: 1 })).toBeNull();
  });
});

describe('demo calendar', () => {
  const now = new Date(2026, 11, 29, 12);
  const data: any = generateDemoData(now);
  const call = (path: string, method = 'GET', body: any = {}) => {
    const [route, query = ''] = path.split('?');
    return routeDemoRequest(route, query, method, body, undefined, data, now);
  };
  const december = () => call('/calendar?from=2026-12-01&to=2026-12-31').events as ReturnType<typeof buildCalendar>;

  test('is full: every kind of event, matched and late ones', () => {
    const events = december();
    const categories = new Set(events.map(e => e.category));
    for (const c of ['loan', 'subscription', 'rent', 'stay', 'payout', 'tax', 'dividend']) expect(categories).toContain(c);
    expect(new Set(events.map(e => e.status))).toContain('late');
    expect(of(events, 'payout').some(e => e.status === 'received')).toBe(true);
    expect(of(events, 'loan')).toHaveLength(3);
    expect(new Set(events.map(e => e.key)).size).toBe(events.length);
    expect(call('/calendar?from=2027-01-01&to=2027-01-31').events.some((e: any) => e.category === 'custom')).toBe(true);
  });

  test('keeps a done-mark and an added event', () => {
    const late = december().find(e => e.category === 'tax' && e.status === 'late')!;
    call('/calendar/marks', 'PUT', { key: late.key, done: true });
    expect(december().find(e => e.key === late.key)!.status).toBe('paid');
    call('/calendar/events', 'POST', { title: 'Visite', date: '2026-12-30', amount: -20 });
    expect(december().some(e => e.title === 'Visite')).toBe(true);
  });
});

describe.each([new Date(2026, 11, 29, 12), new Date(2027, 2, 10, 12), new Date(2028, 1, 29, 12)])('demo calendar on %s', now => {
  const data: any = generateDemoData(now);
  const day = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  test.each([-2, -1, 0])('month %i: each settled amount has its own bank movement', offset => {
    const from = new Date(now.getFullYear(), now.getMonth() + offset, 1);
    const to = new Date(now.getFullYear(), now.getMonth() + offset + 1, 0);
    const query = `from=${day(from)}&to=${day(to)}`;
    const events: any[] = routeDemoRequest('/calendar', query, 'GET', {}, undefined, data, now).events;
    const free = [...data.transactions];
    for (const e of events.filter(e => (e.status === 'paid' || e.status === 'received') && !e.done)) {
      const i = free.findIndex(t => t.date === e.date && Math.abs(t.amount - e.amount) < 0.01);
      expect(i, e.key).toBeGreaterThanOrEqual(0);
      free.splice(i, 1);
    }
    const categories = events.map(e => e.category);
    for (const c of ['loan', 'subscription', 'rent', 'stay', 'payout']) expect(categories).toContain(c);
  });
});
