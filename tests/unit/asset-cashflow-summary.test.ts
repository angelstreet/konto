import { describe, it, expect } from 'vitest';
import { resolveCashflowPeriod } from '../../backend/src/services/assetCashflow.js';
import {
  assetUsageScope,
  buildAssetCashflowSummary,
  type SummaryAsset,
  type SummaryTransaction,
} from '../../backend/src/services/assetCashflowSummary.js';

const now = new Date('2026-12-24T10:00:00Z');

describe('assetUsageScope (Personal/Pro partition)', () => {
  it('matches the GET /api/assets rule', () => {
    expect(assetUsageScope({ usage: 'personal', company_id: null })).toBe('personal');
    expect(assetUsageScope({ usage: null, company_id: null })).toBe('personal');
    expect(assetUsageScope({ usage: undefined, company_id: null })).toBe('personal');
    expect(assetUsageScope({ usage: 'professional', company_id: null })).toBe('professional');
    expect(assetUsageScope({ usage: 'personal', company_id: 7 })).toBe('professional');
    expect(assetUsageScope({ usage: null, company_id: 7 })).toBe('professional');
  });
});

describe('buildAssetCashflowSummary', () => {
  const assets: SummaryAsset[] = [
    { id: 1, type: 'real_estate', name: 'Perso Home', usage: 'personal', company_id: null,
      current_value: 200000, purchase_price: 150000, linked_loan_account_id: 10 },
    { id: 2, type: 'real_estate', name: 'Usage Null', usage: null, company_id: null,
      current_value: null, purchase_price: 100000, notary_fees: 8000, travaux: 2000 },
    { id: 3, type: 'real_estate', name: 'Pro Office', usage: 'professional', company_id: 5,
      current_value: 300000, purchase_price: 250000, linked_loan_account_id: 11 },
    { id: 4, type: 'real_estate', name: 'Company Owned', usage: 'personal', company_id: 5,
      current_value: 50000, purchase_price: 40000 },
  ];

  const transactions: SummaryTransaction[] = [
    // Asset 1: rent inflow, mortgage on linked loan account, prêt category, label regex, other spending
    { asset_id: 1, amount: 1200, date: '2026-11-01', label: 'LOYER', category: 'loyer', bank_account_id: 99 },
    { asset_id: 1, amount: -700, date: '2026-11-05', label: 'PRLV ECHEANCE PRET', category: 'autre', bank_account_id: 99 },
    { asset_id: 1, amount: -100, date: '2026-11-06', label: 'ASSURANCE', category: 'assurance emprunteur', bank_account_id: 99 },
    { asset_id: 1, amount: -150, date: '2026-11-07', label: 'PRLV SEPA ECHEANCE PRET 123', category: 'autre', bank_account_id: 99 },
    { asset_id: 1, amount: -80, date: '2026-11-08', label: 'EDF', category: 'électricité', bank_account_id: 99 },
    { asset_id: 1, amount: -70, date: '2026-11-09', label: 'MORTGAGE', category: 'prêt', bank_account_id: 99 },
    { asset_id: 1, amount: -50, date: '2026-11-10', label: 'TRANSFER', category: 'autre', bank_account_id: 10 },
    // Asset 2: inflow only (no loan)
    { asset_id: 2, amount: 800, date: '2026-11-02', label: 'LOYER STUDIO', category: 'loyer', bank_account_id: 99 },
    { asset_id: 2, amount: -200, date: '2026-11-12', label: 'EDF STUDIO', category: 'électricité', bank_account_id: 99 },
    // Asset 3: pro
    { asset_id: 3, amount: 3000, date: '2026-11-03', label: 'LOYER PRO', category: 'loyer', bank_account_id: 98 },
    { asset_id: 3, amount: -1000, date: '2026-11-13', label: 'PRLV ECHEANCE PRET PRO', category: 'autre', bank_account_id: 98 },
    // Asset 4: company owned
    { asset_id: 4, amount: -400, date: '2026-11-14', label: 'CHARGES', category: 'autre', bank_account_id: 98 },
    // Unrelated / out of asset scope
    { asset_id: 999, amount: -9999, date: '2026-11-15', label: 'NOISE', category: 'autre' },
    { asset_id: null, amount: -8888, date: '2026-11-16', label: 'NO ASSET', category: 'autre' },
  ];

  const loans = { 10: 850, 11: 1200 };

  it('splits personal and professional and keeps personal + professional == all', () => {
    const res = buildAssetCashflowSummary({
      assets,
      transactions,
      loansByAccount: loans,
      period: resolveCashflowPeriod('2026-11', now)!,
      now,
    });

    expect(res.personal.asset_count).toBe(2);
    expect(res.personal.assets.map((a) => a.id)).toEqual([1, 2]);
    expect(res.professional.asset_count).toBe(2);
    expect(res.professional.assets.map((a) => a.id)).toEqual([3, 4]);
    expect(res.all.asset_count).toBe(4);
    expect(res.all.assets.map((a) => a.id)).toEqual([1, 2, 3, 4]);
    expect(res.personal.assets.every((a) => a.usage_scope === 'personal')).toBe(true);
    expect(res.professional.assets.every((a) => a.usage_scope === 'professional')).toBe(true);

    expect(res.personal.asset_count + res.professional.asset_count).toBe(res.all.asset_count);
    expect(res.personal.actual_inflows + res.professional.actual_inflows).toBeCloseTo(res.all.actual_inflows, 2);
    expect(res.personal.loan_outflows + res.professional.loan_outflows).toBeCloseTo(res.all.loan_outflows, 2);
    expect(res.personal.other_outflows + res.professional.other_outflows).toBeCloseTo(res.all.other_outflows, 2);
    expect(res.personal.total_outflows + res.professional.total_outflows).toBeCloseTo(res.all.total_outflows, 2);
    expect(res.personal.net_cashflow + res.professional.net_cashflow).toBeCloseTo(res.all.net_cashflow, 2);
    expect(res.personal.total_valuation + res.professional.total_valuation).toBeCloseTo(res.all.total_valuation, 2);
  });

  it('splits loan outflows from other outflows with the invariant sum', () => {
    const res = buildAssetCashflowSummary({
      assets,
      transactions,
      loansByAccount: loans,
      period: resolveCashflowPeriod('2026-11', now)!,
      now,
    });

    const home = res.personal.assets.find((a) => a.id === 1)!;
    // Inflows: 1200. Mortgage: linked account 50 + label regex 700 + prêt category 70
    // + assurance emprunteur 100 + label regex 150 = 1070
    // Other: 80 (EDF)
    expect(home.actual_inflows).toBe(1200);
    expect(home.loan_outflows).toBe(1070);
    expect(home.other_outflows).toBe(80);
    expect(home.net_cashflow).toBe(50);

    // Personal totals: inflows 2000, loan 1070, other 280 (80 + 200), total 1350, net 650
    expect(res.personal.actual_inflows).toBe(2000);
    expect(res.personal.loan_outflows).toBe(1070);
    expect(res.personal.other_outflows).toBe(280);
    expect(res.personal.total_outflows).toBe(1350);
    expect(res.personal.net_cashflow).toBe(650);

    // Professional: inflows 3000, loan 1000, other 400, net 1600
    expect(res.professional.actual_inflows).toBe(3000);
    expect(res.professional.loan_outflows).toBe(1000);
    expect(res.professional.other_outflows).toBe(400);
    expect(res.professional.net_cashflow).toBe(1600);

    // All: 4 assets, noise excluded
    expect(res.all.actual_inflows).toBe(5000);
    expect(res.all.loan_outflows).toBe(2070);
    expect(res.all.other_outflows).toBe(680);
    expect(res.all.total_outflows).toBe(2750);
    expect(res.all.net_cashflow).toBe(2250);

    for (const bucket of [res.personal, res.professional, res.all]) {
      expect(bucket.loan_outflows + bucket.other_outflows).toBeCloseTo(bucket.total_outflows, 2);
      expect(bucket.actual_inflows - bucket.total_outflows).toBeCloseTo(bucket.net_cashflow, 2);
    }
  });

  it('reports linked mortgage payments separately and never adds them to outflows or ROI', () => {
    const res = buildAssetCashflowSummary({
      assets,
      transactions,
      loansByAccount: loans,
      period: resolveCashflowPeriod('2026-11', now)!,
      now,
    });

    expect(res.personal.linked_mortgage_payments).toEqual({
      monthly_total: 850, period_estimate: 850, annualized_total: 10200, loan_count: 1,
    });
    expect(res.professional.linked_mortgage_payments).toEqual({
      monthly_total: 1200, period_estimate: 1200, annualized_total: 14400, loan_count: 1,
    });
    expect(res.all.linked_mortgage_payments).toEqual({
      monthly_total: 2050, period_estimate: 2050, annualized_total: 24600, loan_count: 2,
    });
    // Actual outflows contain only bank-linked transactions, not the 850 schedule
    expect(res.personal.total_outflows).toBe(1350);
  });

  it('computes portfolio ROI over real estate with valuation then acquisition cost fallback', () => {
    const res = buildAssetCashflowSummary({
      assets,
      transactions,
      loansByAccount: loans,
      period: resolveCashflowPeriod('2026-11', now)!,
      now,
    });

    // Personal real estate basis: asset 1 current_value 200000 + asset 2 acquisition fallback 110000 = 310000
    const personalNet = res.personal.net_cashflow;
    const expectedPersonal = (personalNet * 12) / 310000;
    expect(res.personal.actual_roi).toBeCloseTo(expectedPersonal, 4);
    expect(res.personal.actual_roi_pct).toBeCloseTo(expectedPersonal * 100, 2);

    // Professional basis: 300000 + 50000
    const expectedPro = (res.professional.net_cashflow * 12) / 350000;
    expect(res.professional.actual_roi).toBeCloseTo(expectedPro, 4);

    // All basis: 200000 + 110000 + 300000 + 50000
    const expectedAll = (res.all.net_cashflow * 12) / 660000;
    expect(res.all.actual_roi).toBeCloseTo(expectedAll, 4);
  });

  it('excludes non-real-estate assets from portfolio ROI when asset_type is all', () => {
    const mixed: SummaryAsset[] = [
      { id: 1, type: 'real_estate', name: 'Home', usage: 'personal', current_value: 100000 },
      { id: 2, type: 'vehicle', name: 'Car', usage: 'personal', current_value: 20000 },
    ];
    const txs: SummaryTransaction[] = [
      { asset_id: 1, amount: 1200, date: '2026-11-01' },
      { asset_id: 2, amount: -500, date: '2026-11-02' },
    ];
    const res = buildAssetCashflowSummary({
      assets: mixed,
      transactions: txs,
      loansByAccount: {},
      period: resolveCashflowPeriod('2026-11', now)!,
      now,
    });
    // Cashflow totals include the car, ROI numerator/basis include only the home.
    expect(res.all.net_cashflow).toBe(700);
    expect(res.all.asset_count).toBe(2);
    expect(res.all.total_valuation).toBe(120000);
    expect(res.all.actual_roi).toBeCloseTo((1200 * 12) / 100000, 4);
  });

  it('derives months for 12m, ytd and all periods', () => {
    const oldTx: SummaryTransaction[] = [
      ...transactions,
      { asset_id: 1, amount: 1000, date: '2025-01-15', label: 'OLD RENT', category: 'loyer' },
    ];

    const m12 = buildAssetCashflowSummary({
      assets, transactions: oldTx, loansByAccount: loans,
      period: resolveCashflowPeriod('12m', now)!, now,
    });
    expect(m12.months).toBe(12);
    expect(m12.all.annualized_net_cashflow).toBe(round2Local(2250 * 12 / 12));

    const ytd = buildAssetCashflowSummary({
      assets, transactions: oldTx, loansByAccount: loans,
      period: resolveCashflowPeriod('ytd', now)!, now,
    });
    expect(ytd.months).toBe(12);

    const all = buildAssetCashflowSummary({
      assets, transactions: oldTx, loansByAccount: loans,
      period: resolveCashflowPeriod('all', now)!, now,
    });
    // Earliest linked tx is 2025-01, current month 2026-12 -> 24 months
    expect(all.months).toBe(24);
    expect(all.all.annualized_net_cashflow).toBe(round2Local((2250 + 1000) * 12 / 24));
    expect(all.all.linked_mortgage_payments.period_estimate).toBe(2050 * 24);
  });

  it('handles empty assets and empty buckets with zeroed values and null ROI', () => {
    const period = resolveCashflowPeriod('12m', now)!;

    const none = buildAssetCashflowSummary({ assets: [], transactions, loansByAccount: loans, period, now });
    for (const b of [none.personal, none.professional, none.all]) {
      expect(b.asset_count).toBe(0);
      expect(b.total_valuation).toBe(0);
      expect(b.actual_inflows).toBe(0);
      expect(b.total_outflows).toBe(0);
      expect(b.net_cashflow).toBe(0);
      expect(b.actual_roi).toBeNull();
      expect(b.actual_roi_pct).toBeNull();
      expect(b.linked_mortgage_payments.loan_count).toBe(0);
      expect(b.assets).toEqual([]);
    }

    // Only personal assets -> professional bucket is empty; all == personal
    const personalOnly = buildAssetCashflowSummary({
      assets: [assets[0], assets[1]], transactions, loansByAccount: loans, period, now,
    });
    expect(personalOnly.professional.asset_count).toBe(0);
    expect(personalOnly.professional.actual_roi).toBeNull();
    expect(personalOnly.professional.net_cashflow).toBe(0);
    expect(personalOnly.all.net_cashflow).toBe(personalOnly.personal.net_cashflow);
    expect(personalOnly.all.asset_count).toBe(personalOnly.personal.asset_count);
  });

  it('returns null ROI when no asset has a basis', () => {
    const noBasis: SummaryAsset[] = [
      { id: 1, type: 'real_estate', name: 'Unknown', usage: 'personal' },
    ];
    const res = buildAssetCashflowSummary({
      assets: noBasis,
      transactions: [{ asset_id: 1, amount: 500, date: '2026-11-01' }],
      loansByAccount: {},
      period: resolveCashflowPeriod('12m', now)!,
      now,
    });
    expect(res.personal.net_cashflow).toBe(500);
    expect(res.personal.actual_roi).toBeNull();
    expect(res.personal.actual_roi_pct).toBeNull();
  });
});

describe('buildAssetCashflowSummary with booking allocations', () => {
  const allocAssets: SummaryAsset[] = [
    { id: 1, type: 'real_estate', name: 'A', usage: 'personal' },
    { id: 2, type: 'real_estate', name: 'B', usage: 'personal' },
    { id: 3, type: 'real_estate', name: 'C', usage: 'professional' },
  ];

  it('splits mixed-property credits across assets without double counting', () => {
    const period = resolveCashflowPeriod('2026-11', now)!;
    const txs: SummaryTransaction[] = [
      // Raw credit carries asset 1 from an older direct link; allocations replace it.
      { id: 900, asset_id: 1, amount: 1000, date: '2026-11-05', label: 'AIRBNB PAYOUT', category: 'loyer' },
      // Manually linked / unlinked transactions without allocations stay raw.
      { id: 901, asset_id: 2, amount: 250, date: '2026-11-06', label: 'BOOKING', category: 'loyer' },
    ];
    const res = buildAssetCashflowSummary({
      assets: allocAssets,
      transactions: txs,
      bookingAllocations: [
        { transaction_id: 900, asset_id: 1, amount: 400, date: '2026-11-05', label: 'AIRBNB PAYOUT', category: 'loyer' },
        { transaction_id: 900, asset_id: 3, amount: 600, date: '2026-11-05', label: 'AIRBNB PAYOUT', category: 'loyer' },
      ],
      loansByAccount: {},
      period,
      now,
    });
    // Personal: asset 1 400 + asset 2 250; Pro: asset 3 600; All: 1250 (not 2250)
    expect(res.personal.actual_inflows).toBe(650);
    expect(res.professional.actual_inflows).toBe(600);
    expect(res.all.actual_inflows).toBe(1250);
  });

  it('ignores allocations for out-of-period credits', () => {
    const period = resolveCashflowPeriod('2026-11', now)!;
    const res = buildAssetCashflowSummary({
      assets: allocAssets,
      transactions: [{ id: 902, asset_id: 1, amount: 300, date: '2026-10-31', category: 'loyer' }],
      bookingAllocations: [
        { transaction_id: 902, asset_id: 1, amount: 300, date: '2026-10-31', category: 'loyer' },
      ],
      loansByAccount: {},
      period,
      now,
    });
    expect(res.all.actual_inflows).toBe(0);
  });
});

function round2Local(n: number): number {
  return Math.round(n * 100) / 100;
}
