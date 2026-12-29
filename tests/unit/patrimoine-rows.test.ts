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

describe('linked loans', () => {
  const linked = (showNet: boolean, currentValue = 300) => buildPatrimoineRows({
    accountsByType: { loan: [{ ...account(9, 'Mortgage', -200), type: 'loan' }] },
    assets: [{ id: 1, type: 'real_estate', name: 'House', currentValue, loanBalance: -200, linkedLoanId: 9 }],
    showNet,
    hideCrypto: false,
  }).map(r => [r.side, r.name, r.value]);

  it('lists the loan once in gross mode', () => {
    expect(linked(false)).toEqual([['passif', 'Mortgage', 200], ['actif', 'House', 300]]);
  });

  it('folds the loan into the asset in net mode', () => {
    expect(linked(true)).toEqual([['actif', 'House', 100]]);
  });

  it('shows an asset worth less than its loan as a liability', () => {
    expect(linked(true, 150)).toEqual([['passif', 'House', 50]]);
  });
});
