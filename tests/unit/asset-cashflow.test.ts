import { describe, it, expect } from 'vitest';
import {
  resolveCashflowPeriod,
  monthsForAllPeriod,
  summarizeTransactions,
  annualize,
  monthlyAverage,
  computeRoi,
  computeCostOfOwnership,
  acquisitionCost,
  isMortgageTransaction,
  manualMonthlyAmount,
} from '../../backend/src/services/assetCashflow.js';

describe('resolveCashflowPeriod', () => {
  const now = new Date('2026-12-24T10:00:00Z');

  it('parses 12m as 12 calendar months ending today', () => {
    const p = resolveCashflowPeriod('12m', now);
    expect(p).toEqual({ key: '12m', from: '2026-01-01', to: '2026-12-24', months: 12 });
  });

  it('parses ytd', () => {
    const p = resolveCashflowPeriod('ytd', now);
    expect(p).toEqual({ key: 'ytd', from: '2026-01-01', to: '2026-12-24', months: 12 });
  });

  it('parses YYYY-MM with the right month length', () => {
    expect(resolveCashflowPeriod('2026-02', now)).toEqual({
      key: '2026-02', from: '2026-02-01', to: '2026-02-28', months: 1,
    });
    expect(resolveCashflowPeriod('2024-02', now)?.to).toBe('2024-02-29');
  });

  it('parses all and defaults to 12m', () => {
    expect(resolveCashflowPeriod('all', now)).toEqual({ key: 'all', from: null, to: null, months: null });
    expect(resolveCashflowPeriod(undefined, now)?.key).toBe('12m');
  });

  it('rejects invalid periods', () => {
    expect(resolveCashflowPeriod('13m', now)).toBeNull();
    expect(resolveCashflowPeriod('2026-13', now)).toBeNull();
    expect(resolveCashflowPeriod('nope', now)).toBeNull();
  });
});

describe('monthsForAllPeriod', () => {
  const now = new Date('2026-12-24T00:00:00Z');
  it('spans earliest transaction month to current month', () => {
    expect(monthsForAllPeriod([{ date: '2026-10-12' }, { date: '2026-01-02' }], now)).toBe(12);
    expect(monthsForAllPeriod([{ date: '2026-12-01' }], now)).toBe(1);
    expect(monthsForAllPeriod([], now)).toBe(12);
  });
});

describe('summarizeTransactions and period scaling', () => {
  it('separates positive income from negative outcome', () => {
    const totals = summarizeTransactions([
      { amount: 1000 }, { amount: -200 }, { amount: -50.5 }, { amount: '15' },
    ]);
    expect(totals).toEqual({ income: 1015, outcome: 250.5, net_cashflow: 764.5, count: 4 });
  });

  it('annualizes and averages over months', () => {
    expect(annualize(100, 1)).toBe(1200);
    expect(annualize(100, 6)).toBe(200);
    expect(monthlyAverage(1200, 12)).toBe(100);
    expect(monthlyAverage(100, 1)).toBe(100);
  });
});

describe('ROI and cost of ownership', () => {
  it('uses current value first for real estate', () => {
    const roi = computeRoi({
      type: 'real_estate', current_value: 240000, purchase_price: 150000,
      notary_fees: 10000, travaux: 5000, annualizedNetCashflow: 12000,
    });
    expect(roi.applicable).toBe(true);
    expect(roi.basis).toBe(240000);
    expect(roi.basis_source).toBe('current_value');
    expect(roi.ratio).toBe(0.05);
    expect(roi.percent).toBe(5);
  });

  it('falls back to acquisition cost for real estate', () => {
    const roi = computeRoi({
      type: 'real_estate', current_value: null, purchase_price: 100000,
      notary_fees: 8000, travaux: 2000, annualizedNetCashflow: 11000,
    });
    expect(roi.basis).toBe(110000);
    expect(roi.basis_source).toBe('acquisition_cost');
    expect(roi.ratio).toBe(0.1);
    expect(roi.percent).toBe(10);
  });

  it('does not report ROI for vehicles but reports cost of ownership', () => {
    const roi = computeRoi({
      type: 'vehicle', current_value: 18000, purchase_price: 20000,
      annualizedNetCashflow: -4800,
    });
    expect(roi.applicable).toBe(false);
    expect(roi.ratio).toBeNull();
    expect(acquisitionCost({ purchase_price: 20000, notary_fees: 1000, travaux: 500 })).toBe(21500);
    const totals = summarizeTransactions([{ amount: 100 }, { amount: -500 }]);
    const annual = summarizeTransactions([{ amount: 1200 }, { amount: -6000 }]);
    const cost = computeCostOfOwnership(totals, annual);
    expect(cost.total_outcome).toBe(500);
    expect(cost.net_cost_of_ownership).toBe(400);
    expect(cost.annualized_net_cost_of_ownership).toBe(4800);
  });

  it('returns no basis when neither value nor acquisition cost is known', () => {
    const roi = computeRoi({ type: 'real_estate', annualizedNetCashflow: 1000 });
    expect(roi.applicable).toBe(false);
    expect(roi.basis).toBeNull();
    expect(roi.ratio).toBeNull();
  });

  it('detects mortgage transactions and converts manual frequencies', () => {
    expect(isMortgageTransaction({ category: 'prêt' }, null)).toBe(true);
    expect(isMortgageTransaction({ label: 'PRLV SEPA ECHEANCE PRET 123' }, null)).toBe(true);
    expect(isMortgageTransaction({ label: 'ECH PRET CAP+IN 33854 212160 02' }, null)).toBe(true);
    expect(isMortgageTransaction({ label: 'ECH. PRET CAP+IN 33854 212160 02' }, null)).toBe(true);
    expect(isMortgageTransaction({ label: 'ÉCHÉANCE PRÊT IMMO' }, null)).toBe(true);
    expect(isMortgageTransaction({ label: 'REMBOURSEMENT DE PRÊT' }, null)).toBe(true);
    expect(isMortgageTransaction({ label: 'PAIEMENT CB BOULANGERIE PAUL' }, null)).toBe(false);
    expect(isMortgageTransaction({ label: 'ECHANGE PRET A PORTER' }, null)).toBe(false);
    expect(isMortgageTransaction({ label: 'PRET IMMOBILIER' }, null)).toBe(false);
    expect(isMortgageTransaction({ bank_account_id: 9 }, 9)).toBe(true);
    expect(isMortgageTransaction({ bank_account_id: 3, label: 'EDF', category: 'électricité' }, 9)).toBe(false);
    expect(manualMonthlyAmount(1200, 'yearly')).toBe(100);
    expect(manualMonthlyAmount(100, 'monthly')).toBe(100);
    expect(manualMonthlyAmount(100, 'one_time')).toBe(0);
  });
});
