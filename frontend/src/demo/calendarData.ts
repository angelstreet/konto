// Demo data of the financial calendar: the short-term stays behind the studio's payouts,
// a few amounts on the deadline templates and two events of the household. All invented.
import { isoDate, type DemoTx } from './data';

const STUDIO = 2;

const shift = (day: string | Date, days: number) => {
  const d = typeof day === 'string' ? new Date(`${day}T12:00:00`) : day;
  return isoDate(new Date(d.getFullYear(), d.getMonth(), d.getDate() + days));
};

/** One stay behind each rental credit (matched), then the ones still to be paid. */
export function demoStays(transactions: DemoTx[], now: Date) {
  const booking = (id: string, channel: string, arrival: string, nights: number, payout: number) =>
    ({ id, asset_id: STUDIO, channel, arrival, departure: shift(arrival, nights), expected_payout: payout });
  const credits = transactions.filter(t => t.asset_id === STUDIO && t.amount > 0 && /AIRBNB|BOOKING/.test(t.label));
  const matched = credits.map(t => (t.label.includes('AIRBNB')
    ? booking(`demo-${t.id}`, 'AIRBNB', shift(t.date, -2), 4, t.amount)
    : booking(`demo-${t.id}`, 'BOOKING', shift(t.date, -11), 3, t.amount)));
  const open = ([
    ['AIRBNB', -12, 3, 286], ['BOOKING', -6, 3, 342.5], ['AIRBNB', 3, 4, 410], ['BOOKING', 11, 3, 318],
    ['AIRBNB', 22, 5, 512], ['DIRECT', 34, 2, 196], ['AIRBNB', 47, 4, 398],
  ] as const).map(([channel, offset, nights, payout], i) => booking(`demo-next-${i}`, channel, shift(now, offset), nights, payout));
  return {
    bookings: [...matched, ...open],
    links: credits.map(t => ({ booking_id: `demo-${t.id}`, transaction_id: t.id, asset_id: STUDIO, amount: t.amount })),
  };
}

/** What the visitor can edit, as first shown. */
export function seedDemoCalendar(now: Date) {
  const template = (key: string, company_id: number, months: number[], day: number, amount: number) =>
    ({ key, company_id, label: '', months, day, amount, enabled: true });
  const templates = [
    template('ir_solde', 0, [9], 25, 640),
    template('is_acompte', 2, [3, 6, 9, 12], 15, 1800),
    template('is_solde', 2, [5], 15, 2400),
    template('tva', 2, [1, 4, 7, 10], 19, 3350),
    template('cfe', 2, [12], 15, 430),
  ];
  // Deadlines older than a month were dealt with; recent ones are left to the visitor.
  const limit = shift(now, -30);
  const marks = Array.from({ length: 26 }, (_, i) => isoDate(new Date(now.getFullYear(), now.getMonth() - i, 1)).slice(0, 7))
    .flatMap(month => templates.concat(template('ir_declaration', 0, [5], 25, 0))
      .filter(t => t.key !== 'tva' && t.months.includes(Number(month.slice(5))) && `${month}-${t.day}` < limit)
      .map(t => ({ event_key: `tax:${t.key}:${t.company_id}:${month}`, done: true, date: null, amount: null })));
  return {
    templates,
    custom: [
      { id: 1, company_id: 1, title: 'Assemblée générale de la SCI', date: shift(now, 9), amount: null },
      { id: 2, company_id: null, title: 'Ravalement : appel de fonds', date: shift(now, 18), amount: -350 },
    ],
    marks,
  };
}
