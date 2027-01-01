import { describe, expect, test } from 'vitest';
import { ownTransferIds, previousMonth, summarizeCategories } from '../../backend/src/transactions/categorySummary';
import { generateDemoData } from '../../frontend/src/demo/data';
import { routeDemoRequest } from '../../frontend/src/demo/routes';

let id = 0;
const tx = (bank_account_id: number, date: string, amount: number, category: string | null, account_currency = 'EUR') =>
  ({ id: ++id, bank_account_id, date, amount, category, account_currency });
const eur = (n: number, currency: string) => (currency === 'CHF' ? n / 0.5 : n);

describe('own transfers', () => {
  test('matches both sides once, and leaves payments to others alone', () => {
    const sent = tx(1, '2026-05-31', -100, 'virement');
    const received = tx(2, '2026-06-02', 100, 'autre');
    const second = tx(3, '2026-06-02', 100, 'virement');
    const friend = tx(1, '2026-06-02', -40, 'virement');
    expect([...ownTransferIds([sent, received, second, friend])].sort()).toEqual([sent.id, received.id].sort());
  });

  test.each([
    ['same account', tx(1, '2026-06-01', -100, 'virement'), tx(1, '2026-06-01', 100, 'virement')],
    ['too far apart', tx(1, '2026-06-01', -100, 'virement'), tx(2, '2026-06-05', 100, 'virement')],
    ['another currency', tx(1, '2026-06-01', -100, 'virement'), tx(2, '2026-06-01', 100, 'virement', 'CHF')],
    ['no side is a transfer', tx(1, '2026-06-01', -100, 'autre'), tx(2, '2026-06-01', 100, 'autre')],
    ['another category', tx(1, '2026-06-01', -100, 'virement'), tx(2, '2026-06-01', 100, 'loyer')],
  ])('%s is not a match', (_, a, b) => {
    expect(ownTransferIds([a, b]).size).toBe(0);
  });
});

test('totals are in euros, sorted, and compared with the month before', () => {
  const rows = [
    tx(1, '2026-06-01', -10, 'eau'), tx(1, '2026-06-02', -30, 'loyer', 'CHF'), tx(1, '2026-06-03', 5, null),
    tx(1, '2026-05-01', -4, 'eau'), tx(1, '2026-05-31', -100, 'virement'), tx(2, '2026-06-01', 100, 'virement'),
  ];
  const s = summarizeCategories(rows, eur, r => r.date.startsWith('2026-06'), r => r.date.startsWith('2026-05'));
  expect(s.expenses.map(e => [e.category, e.total, e.previous])).toEqual([['loyer', 60, 0], ['eau', 10, 4]]);
  expect(s.income.map(e => [e.category, e.total])).toEqual([['autre', 5]]);
  // The other side of this transfer falls in May.
  expect([s.expenses_total, s.income_total, s.own_transfers]).toEqual([70, 5, 100]);
});

test('the month before January is December of the year before', () => {
  expect(previousMonth('2027', '1')).toEqual({ year: '2026', month: '12' });
  expect(previousMonth('2026', '12')).toEqual({ year: '2026', month: '11' });
});

test('demo: a category total is the sum of the rows the list shows for it', () => {
  const now = new Date(2026, 11, 29, 12);
  const data = generateDemoData(now);
  const call = (path: string) => {
    const [route, query = ''] = path.split('?');
    return routeDemoRequest(route, query, 'GET', {}, undefined, data, now);
  };
  const filter = 'year=2026&month=12&usage=personal';
  const { expenses } = call(`/transactions/categories?${filter}`);
  expect(expenses.length).toBeGreaterThan(3);
  for (const entry of expenses) {
    const list = call(`/transactions?${filter}&limit=500&direction=debit&category=${encodeURIComponent(entry.category)}`);
    expect(list.transactions).toHaveLength(entry.count);
    expect(list.transactions.reduce((a: number, t: any) => a - t.amount, 0)).toBeCloseTo(entry.total, 2);
  }
});
