import { describe, expect, it } from 'vitest';
import { computeFigures, type FigureInput } from '../../backend/src/insights/figures';
import { equivalentPeriods, isValidPeriod } from '../../backend/src/insights/periods';
import { removeOwnTransfers } from '../../backend/src/insights/transactions';
import { dedupeTransactions } from '../../backend/src/dedupe';
import type { AccountRow, TxRow } from '../../backend/src/insights/types';

// Invented figures only.
const account = (id: number, extra: Partial<AccountRow> = {}): AccountRow => ({
  id, type: 'checking', usage: 'personal', company_id: null, currency: 'EUR', provider: 'manual',
  last_sync: '2026-12-29', sca_required: 0, hidden: 0, ...extra,
});
let nextId = 1;
const tx = (bank_account_id: number, date: string, amount: number, category = 'alimentation', label = 'CARTE BOUTIQUE', extra: Record<string, unknown> = {}) =>
  ({ id: nextId++, bank_account_id, date, amount, category, label, ...extra }) as TxRow;

const accounts = [account(1), account(2), account(3, { usage: 'professional', company_id: 7 }), account(4, { type: 'investment' })];
const periods = equivalentPeriods('2026-12', '2026-12-15');
const input = (over: Partial<FigureInput>): FigureInput => ({
  scope: 'all', periods, today: '2026-12-15', accounts, assets: [], transactions: [], snapshots: [],
  dismissed: new Set(), unmatchedBookingAssets: [], toEur: (amount) => amount, ...over,
});

describe('equivalent periods', () => {
  it('compares a running month with the same number of days before it', () => {
    expect(periods).toEqual({ current: { from: '2026-12-01', to: '2026-12-15' }, previous: { from: '2026-11-01', to: '2026-11-15' } });
  });
  it('compares whole months once over, and stops at the end of a shorter month', () => {
    expect(equivalentPeriods('2026-03', '2026-12-15').previous).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(equivalentPeriods('2026-03', '2026-03-31').previous.to).toBe('2026-02-28');
    expect(equivalentPeriods('2026-01', '2026-12-15').previous.from).toBe('2025-12-01');
  });
  it('compares a running year with the same days of the year before, and a past one whole', () => {
    expect(equivalentPeriods('2026', '2026-12-15')).toEqual({ current: { from: '2026-01-01', to: '2026-12-15' }, previous: { from: '2025-01-01', to: '2025-12-15' } });
    expect(equivalentPeriods('2025', '2026-12-15')).toEqual({ current: { from: '2025-01-01', to: '2025-12-31' }, previous: { from: '2024-01-01', to: '2024-12-31' } });
    expect(equivalentPeriods('2028', '2028-02-29').previous.to).toBe('2027-02-28');
  });
  it('accepts no period to come or malformed', () => {
    for (const good of ['2026-12', '2026', '2024']) expect(isValidPeriod(good, '2026-12-15')).toBe(true);
    for (const bad of ['2027-01', '2027', '2026-13', '2026-1', '2026-', 2026, 12, null]) expect(isValidPeriod(bad, '2026-12-15')).toBe(false);
  });
});

describe('own transfers', () => {
  it('drops both sides of a transfer between two of the user’s accounts', () => {
    const rows = [tx(1, '2026-12-02', -500, 'virement', 'VIR SEPA EPARGNE'), tx(2, '2026-12-03', 500, 'virement', 'VIR RECU')];
    expect(removeOwnTransfers(rows, accounts)).toEqual([]);
  });
  it('keeps payments that only happen to match an amount', () => {
    const rows = [
      tx(1, '2026-12-02', -80, 'alimentation', 'CARTE MARCHE'), tx(2, '2026-12-02', 80, 'virement', 'VIR REMBOURSEMENT'),
      tx(1, '2026-12-02', -90, 'virement', 'VIR ARTISAN'), tx(2, '2026-12-20', 90, 'virement', 'VIR CLIENT'),
      tx(1, '2026-12-05', -70, 'virement', 'VIR PAUL'), tx(1, '2026-12-05', 70, 'virement', 'VIR PAUL RETOUR'),
    ];
    expect(removeOwnTransfers(rows, accounts)).toHaveLength(6);
  });
});

describe('figures', () => {
  it('counts spending once, without duplicates, transfers or investments', () => {
    const duplicate = { tx_hash: null };
    const raw = [
      tx(1, '2026-12-04', -100), tx(1, '2026-12-04', -100, 'alimentation', 'CARTE BOUTIQUE', duplicate),
      tx(1, '2026-12-05', -900, 'virement', 'VIR SEPA LIVRET'), tx(2, '2026-12-05', 900, 'virement', 'VIR SEPA LIVRET'),
      tx(1, '2026-12-06', -300, 'investissement'),
      tx(1, '2026-11-10', -50), tx(1, '2026-11-20', -999),
    ];
    const f = computeFigures(input({ transactions: dedupeTransactions(raw) as TxRow[] }));
    // The 20th of November is past the days compared.
    expect(f.spending).toEqual({ current: 100, previous: 50, change: 50, percent: 100, direction: 'up' });
  });

  it('splits Personal, Pro and each company, and still sees a transfer between them', () => {
    const rows = [
      tx(1, '2026-12-02', -40), tx(3, '2026-12-02', -70),
      tx(3, '2026-12-03', -1000, 'virement', 'VIR DIVIDENDES'), tx(1, '2026-12-03', 1000, 'virement', 'VIR DIVIDENDES'),
    ];
    expect(computeFigures(input({ transactions: rows, scope: 'personal' })).spending?.current).toBe(40);
    expect(computeFigures(input({ transactions: rows, scope: 'pro' })).spending?.current).toBe(70);
    expect(computeFigures(input({ transactions: rows, scope: 7 })).spending?.current).toBe(70);
    expect(computeFigures(input({ transactions: rows, scope: 8 })).spending).toBeNull();
    expect(computeFigures(input({ transactions: rows })).spending?.current).toBe(110);
  });

  it('counts rent from categories and from rented properties', () => {
    const assets = [{ id: 9, type: 'real_estate', usage: 'personal', company_id: null, property_usage: 'rented_long' }];
    const f = computeFigures(input({
      assets,
      transactions: [
        tx(1, '2026-12-05', 800, 'loyer'), tx(1, '2026-12-06', 200, 'autre', 'CAF', { asset_id: 9 }),
        tx(1, '2026-11-05', 800, 'loyer'),
      ],
    }));
    expect(f.rental).toMatchObject({ current: 1000, previous: 800, direction: 'up' });
  });

  it('compares net worth and placements at the end of each period', () => {
    const snap = (date: string, ref_id: number, value: number) => ({ date, ref_id, value, kind: 'account' });
    const snapshots = [
      snap('2026-11-15', 1, 1000), snap('2026-11-15', 4, 5000), snap('2026-11-30', 1, 9999),
      snap('2026-12-15', 1, 1200), snap('2026-12-15', 4, 4500),
    ];
    const f = computeFigures(input({ snapshots }));
    expect(f.net_worth).toMatchObject({ current: 5700, previous: 6000, change: -300, direction: 'down' });
    expect(f.portfolio).toMatchObject({ current: 4500, previous: 5000, percent: -10 });
    // One snapshot cannot show a change.
    expect(computeFigures(input({ snapshots: [snap('2026-11-15', 1, 1000)] })).net_worth).toBeNull();
  });

  it('flags an expense far above its category, unless dismissed or poorly known', () => {
    const past = ['2026-09-03', '2026-10-03', '2026-11-03'].map((d) => tx(1, d, -60));
    const big = tx(1, '2026-12-08', -450);
    const rows = [...past, big, tx(1, '2026-12-09', -130), tx(1, '2026-12-09', -700, 'santé')];
    expect(computeFigures(input({ transactions: rows })).unusual).toEqual([
      { transaction_id: big.id, date: '2026-12-08', amount: 450, category: 'alimentation', label: 'CARTE BOUTIQUE', usual: 60 },
    ]);
    expect(computeFigures(input({ transactions: rows, dismissed: new Set([big.id]) })).unusual).toEqual([]);
  });

  it('warns about stale bank syncs and unmatched bookings of the scope', () => {
    const f = computeFigures(input({
      scope: 'personal',
      accounts: [account(1, { provider: 'powens', last_sync: '2026-12-01' }), account(2, { provider: 'powens' }), account(3, { provider: 'powens', usage: 'professional', last_sync: null })],
      assets: [{ id: 9, type: 'real_estate', usage: 'personal', company_id: null, property_usage: 'rented_short' }],
      unmatchedBookingAssets: [9, 9, 12],
    }));
    expect(f.warnings).toEqual({ stale_accounts: 1, unmatched_bookings: 2 });
  });
});
