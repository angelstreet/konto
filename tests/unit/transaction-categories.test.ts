import { describe, expect, test } from 'vitest';
import { ownTransferIds } from '../../backend/src/transactions/ownTransfers';
import { previousMonth, summarizeCategories } from '../../backend/src/transactions/categorySummary';
import { generateDemoData } from '../../frontend/src/demo/data';
import { routeDemoRequest } from '../../frontend/src/demo/routes';

let id = 0;
const accounts = [{ id: 1, currency: 'EUR' }, { id: 2, currency: 'EUR' }, { id: 3, currency: 'CHF' }];
const tx = (bank_account_id: number, date: string, amount: number, category: string | null, label = 'CARTE') => ({
  id: ++id, bank_account_id, date, amount, category: category as string, label, asset_id: null,
  account_currency: accounts.find((a) => a.id === bank_account_id)!.currency,
});
const eur = (n: number, currency: string) => (currency === 'CHF' ? n * 2 : n);

describe('own transfers', () => {
  test.each([
    ['across a month end', tx(1, '2026-05-31', -100, 'virement'), tx(2, '2026-06-02', 100, 'virement')],
    ['by label, whatever the category', tx(1, '2026-06-01', -100, 'loyer', 'VIR SEPA LOYER'), tx(2, '2026-06-01', 100, 'autre', 'VIR SEPA LOYER')],
  ])('%s: both sides match', (_, a, b) => {
    expect([...ownTransferIds([a, b], accounts)].sort()).toEqual([a.id, b.id].sort());
  });

  test.each([
    ['same account', tx(1, '2026-06-01', -100, 'virement'), tx(1, '2026-06-01', 100, 'virement')],
    ['too far apart', tx(1, '2026-06-01', -100, 'virement'), tx(2, '2026-06-09', 100, 'virement')],
    ['another currency', tx(1, '2026-06-01', -100, 'virement'), tx(3, '2026-06-01', 100, 'virement')],
    ['a card payment and money from a friend', tx(1, '2026-06-01', -50, 'autre', 'CB BOUTIQUE'), tx(2, '2026-06-01', 50, 'virement', 'VIR INST')],
    ['amounts that only look equal in cents', tx(1, '2026-06-01', -0.0012, 'virement'), tx(2, '2026-06-01', 0.0031, 'virement')],
  ])('%s is not a match', (_, a, b) => {
    expect(ownTransferIds([a, b], accounts).size).toBe(0);
  });
});

test('totals are in euros, sorted, and compared with the month before', () => {
  const may = [tx(1, '2026-05-01', -4, 'eau'), tx(1, '2026-05-31', -100, 'virement')];
  const june = [
    tx(1, '2026-06-01', -10, 'eau'), tx(3, '2026-06-02', -30, 'loyer'), tx(1, '2026-06-03', 5, null), tx(2, '2026-06-01', 100, 'virement'),
  ];
  const s = summarizeCategories(june, may, ownTransferIds([...may, ...june], accounts), eur);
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
