import { describe, expect, it } from 'vitest';
import { buildPatrimoineRows, sectionRows } from '../../frontend/src/lib/patrimoineRows';

const account = (id: number, name: string, balance: number, bankName = 'CIC') =>
  ({ id, name, balance, type: 'checking', subtype: null, currency: 'EUR', bankName });

const build = (showNet: boolean) => buildPatrimoineRows({
  accountsByType: { checking: [account(1, 'Small', 10), account(2, 'Big', 100, 'Revolut')] },
  assets: [{ id: 1, type: 'real_estate', name: 'House', currentValue: 300, loanBalance: -200 }],
  showNet,
  hideCrypto: false,
});

describe('sectionRows', () => {
  it('puts assets before accounts, largest first, with subtotals', () => {
    const sections = sectionRows(build(true));
    expect(sections.map(s => [s.kind, s.rows.map(r => r.name), s.total])).toEqual([
      ['asset', ['House'], 100],
      ['account', ['Big', 'Small'], 110],
    ]);
  });

  it('matches the search on name or bank and drops empty sections', () => {
    const sections = sectionRows(build(true), ' revolut ');
    expect(sections.map(s => [s.kind, s.rows.map(r => r.name)])).toEqual([['account', ['Big']]]);
  });

  it('keeps a linked loan as a liability in gross mode', () => {
    expect(build(false).filter(r => r.side === 'passif').map(r => r.value)).toEqual([200]);
  });
});
