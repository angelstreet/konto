import { describe, expect, test } from 'vitest';
import { changeRules, makeTagResolver, summarizeTags, tagChanges, tagMatcher, tagMatchKey } from '../../backend/src/transactions/tags';
import type { TagRule } from '../../backend/src/transactions/tags.types';
import { dedupeTransactions } from '../../backend/src/dedupe';
import { generateDemoData } from '../../frontend/src/demo/data';
import { routeDemoRequest } from '../../frontend/src/demo/routes';

const tags = [{ id: 1, name: 'Maison 1' }, { id: 2, name: 'Maison 2' }];
const loan = (number: string, amount = -500) => ({ label: `PRLV SEPA ECHEANCE PRET ${number}`, amount });
const names = (rules: TagRule[], row: any) => makeTagResolver(tags, rules)(row).map((tag) => tag.name);

describe('tag rules', () => {
  test('reach similar payments, not another loan of the same bank nor the other direction', () => {
    const rules = changeRules([], 1, true, 'similar', loan('00123456789'));
    expect(names(rules, loan('00123456789', -480))).toEqual(['Maison 1']);
    expect(names(rules, loan('00999999999'))).toEqual([]);
    expect(names(rules, loan('00123456789', 500))).toEqual([]);
  });

  test('a reference that changes with each transfer does not separate payments', () => {
    const rules = changeRules([], 1, true, 'similar', { label: 'VIR SEPA LOYER DUPONT REF 2026001', amount: 800 });
    expect(names(rules, { label: 'VIR SEPA LOYER DUPONT REF 2026002', amount: 800 })).toEqual(['Maison 1']);
  });

  test('a month or an invoice number does not separate payments, and a cheque is like no other', () => {
    expect(tagMatchKey('VIR SEPA M DUPONT LOYER JANVIER')).toBe(tagMatchKey('VIR SEPA M DUPONT LOYER FÉVRIER'));
    expect(tagMatchKey('ORANGE FACTURE NUM 20260112')).toBe(tagMatchKey('ORANGE FACTURE NUM 20260212'));
    expect(['CHQ 1234567', 'REMISE DE CHEQUES', '', null, 'VIREMENT SEPA'].map(tagMatchKey)).toEqual(['', '', '', '', '']);
    expect(tagMatchKey('CB MARS')).toBe('MARS');
    expect(names(changeRules([], 1, true, 'similar', { label: '', amount: -5 }), { label: '', amount: -5 })).toEqual([]);
  });

  test('a wider scope carries only what changed, or everything when nothing did', () => {
    expect(tagChanges([tags[0]], tags, 'similar')).toEqual({ on: [tags[1]], off: [] });
    expect(tagChanges([tags[0]], [tags[0]], 'similar')).toEqual({ on: [tags[0]], off: [] });
    expect(tagChanges([tags[0]], [tags[0]], 'one')).toEqual({ on: [], off: [] });
  });

  test('the same amount only, and an exception to a wider rule', () => {
    const row = (amount: number) => ({ label: 'PRLV SEPA EDF', amount });
    let rules = changeRules([], 1, true, 'same_amount', row(-60));
    expect([names(rules, row(-60)), names(rules, row(-70))]).toEqual([['Maison 1'], []]);
    rules = changeRules(rules, 1, true, 'similar', row(-60));
    rules = changeRules(rules, 1, false, 'same_amount', row(-70));
    expect([names(rules, row(-60)), names(rules, row(-70))]).toEqual([['Maison 1'], []]);
    expect(changeRules(rules, 1, false, 'similar', row(-60))).toEqual([]);
  });

  test('a choice made on one payment wins over a rule', () => {
    const rules = changeRules([], 1, true, 'similar', loan('00123456789'));
    expect(names(rules, { ...loan('00123456789'), tag_links: '1:0,2:1' })).toEqual(['Maison 2']);
  });
});

test('tags of a collapsed duplicate move to the row that stays', () => {
  const row = { bank_account_id: 1, date: '2026-08-15', amount: -45.5, label: 'PRLV SEPA SPOTIFY' };
  const kept = dedupeTransactions([{ ...row, id: 1, tx_hash: 'h1', tag_links: '2:0' }, { ...row, id: 2, tx_hash: null, tag_links: '1:1,2:1' }] as any[]);
  expect(kept).toHaveLength(1);
  const shown = makeTagResolver(tags, [])(kept[0] as any).map((tag) => tag.id);
  expect(shown).toContain(1);
});

test('totals: in, out and net in euros, own transfers left out, two tags count twice', () => {
  const row = (id: number, amount: number, on: typeof tags, account_currency = 'EUR') =>
    ({ id, bank_account_id: 1, date: '2026-12-01', category: null, amount, tags: on, account_currency });
  const result = summarizeTags(
    [row(1, 900, [tags[0]]), row(2, -400, [tags[0]]), row(3, -100, tags, 'CHF'), row(4, -50, []), row(5, -999, [tags[0]])],
    tags, new Set([5]), (amount, currency) => (currency === 'CHF' ? amount / 0.5 : amount),
  );
  expect(result.tags).toEqual([
    { id: 1, name: 'Maison 1', income: 900, expenses: 600, net: 300, count: 3 },
    { id: 2, name: 'Maison 2', income: 0, expenses: 200, net: -200, count: 1 },
  ]);
  expect(result.untagged).toMatchObject({ id: null, expenses: 50, count: 1 });
});

test('filter values', () => {
  expect(tagMatcher('abc')).toBeNull();
  expect(tagMatcher('none')!({ tags: [] })).toBe(true);
  expect(tagMatcher('2')!({ tags: [tags[0]] })).toBe(false);
});

test('demo: tagging similar payments, filtering, renaming and deleting', () => {
  const now = new Date(2026, 11, 29, 12);
  const data = generateDemoData(now);
  const call = (path: string, method = 'GET', input: any = {}) => {
    const [route, query = ''] = path.split('?');
    return routeDemoRequest(route, query, method, input, undefined, data, now);
  };
  const before = call('/transactions/tags?year=2026');
  expect(before.tags.map((t: any) => t.name)).toEqual(['Maison 1', 'Maison 2']);
  expect(before.tags[1].income).toBeGreaterThan(0);
  for (const entry of [...before.tags, before.untagged]) {
    expect(call(`/transactions?year=2026&tag=${entry.id ?? 'none'}&direction=all`).total).toBe(entry.count);
  }

  const shop = call('/transactions?search=CARREFOUR&limit=500');
  const { tags: saved } = call(`/transactions/${shop.transactions[0].id}/tags`, 'PATCH', { tags: ['Courses'], scope: 'similar' });
  const tagged = call(`/transactions?tag=${saved[0].id}&limit=500`);
  expect(tagged.total).toBe(call('/transactions?search=CARREFOUR NOISY&limit=500').total);

  expect(call(`/tags/${saved[0].id}`, 'PATCH', { name: 'maison 1' }).status).toBe(409);
  call(`/tags/${saved[0].id}`, 'DELETE');
  expect(call(`/transactions?tag=${saved[0].id}`).total).toBe(0);
});
