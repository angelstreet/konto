import { describe, expect, test } from 'vitest';
import { generateDemoData } from '../../frontend/src/demo/data';
import { routeDemoRequest } from '../../frontend/src/demo/routes';
import { normalizeArbitrageResponse, normalizeCashflowResponse } from '../../frontend/src/lib/responseGuards';

// Invented demo household only — figures below come from generateDemoData.
const NOW = new Date(2026, 11, 29, 12, 0, 0);

function makeApi() {
  const data = generateDemoData(NOW);
  const call = (path: string, method = 'GET', input: any = {}, body?: any) => {
    const [route, query = ''] = path.split('?');
    return routeDemoRequest(route, query, method, input, body, data, NOW);
  };
  return { data, call };
}

describe('demo analytics scoping', () => {
  test('Budget Perso and Budget Pro return different figures, categories and recurring bills', () => {
    const { call } = makeApi();
    const perso = call('/analytics?period=2026-12&usage=personal');
    const pro = call('/analytics?period=2026-12&usage=professional');

    expect(perso.totalIncome).toBe(7415.77);
    expect(pro.totalIncome).not.toBe(perso.totalIncome);
    expect(pro.totalExpenses).not.toBe(perso.totalExpenses);
    expect(perso.topCategories.map((c: any) => c.category)).toContain('alimentation');
    expect(perso.topCategories.map((c: any) => c.category)).toContain('prêt');
    expect(pro.topCategories.map((c: any) => c.category)).toContain('services');
    expect(pro.topCategories.map((c: any) => c.category)).toContain('hébergement');
    expect(pro.topCategories.map((c: any) => c.category)).not.toContain('alimentation');
    expect(pro.recurring.map((r: any) => r.label)).toContain('URSSAF');
    expect(pro.recurring.map((r: any) => r.label)).toContain('AWS');
    expect(pro.recurring.map((r: any) => r.label)).not.toContain('Netflix');
    expect(pro.recurring.map((r: any) => r.label)).not.toContain('EDF');
    expect(perso.recurring.map((r: any) => r.label)).toContain('Netflix');
    expect(perso.recurring.map((r: any) => r.label)).not.toContain('URSSAF');
    expect(pro.savingsRate).toBeGreaterThan(0);
  });

  test('company_id filters professional analytics per company', () => {
    const { call } = makeApi();
    const c1 = call('/analytics?period=2026-12&usage=professional&company_id=1');
    const c2 = call('/analytics?period=2026-12&usage=professional&company_id=2');
    const all = call('/analytics?period=2026-12&usage=professional');

    expect(c1.totalIncome).toBe(1800);
    expect(c2.totalIncome).toBe(10238.4);
    expect(c1.totalIncome).not.toBe(c2.totalIncome);
    expect(c1.topCategories.map((c: any) => c.category)).toEqual(
      expect.arrayContaining(['prêt', 'charges/syndic', 'services', 'assurance', 'frais bancaires']),
    );
    expect(c1.topCategories.map((c: any) => c.category)).not.toContain('logiciels pro');
    expect(c2.topCategories.map((c: any) => c.category)).toEqual(
      expect.arrayContaining(['salaire', 'impôts', 'loyer', 'hébergement', 'logiciels pro']),
    );
    expect(c2.topCategories.map((c: any) => c.category)).not.toContain('prêt');
    expect(all.totalIncome).toBeCloseTo(c1.totalIncome + c2.totalIncome, 2);
    expect(all.totalExpenses).toBeCloseTo(c1.totalExpenses + c2.totalExpenses, 2);
    expect(c1.recurring.map((r: any) => r.label)).toContain('Prêt bureau Montreuil');
    expect(c1.recurring.map((r: any) => r.label)).not.toContain('URSSAF');
    expect(c2.recurring.map((r: any) => r.label)).toContain('URSSAF');
    expect(c2.recurring.map((r: any) => r.label)).not.toContain('Prêt bureau Montreuil');
  });

  test('trends, categories, budget and recurring respect usage and company_id', () => {
    const { call } = makeApi();
    const persoTrends = call('/trends?months=6&usage=personal');
    const proTrends = call('/trends?months=6&usage=professional');
    const c2Trends = call('/trends?months=6&usage=professional&company_id=2');
    expect(persoTrends.scope).toBe('personal');
    expect(proTrends.scope).toBe('professional');
    expect(persoTrends.categories.map((c: any) => c.category)).toContain('alimentation');
    expect(proTrends.categories.map((c: any) => c.category)).toContain('salaire');
    expect(c2Trends.categories.map((c: any) => c.category)).toContain('salaire');
    expect(c2Trends.categories).not.toEqual(proTrends.categories);
    expect(persoTrends.categories).not.toEqual(proTrends.categories);

    const persoBudget = call('/budget/cashflow?from=2026-01-01&to=2026-12-31&usage=personal');
    const proBudget = call('/budget/cashflow?from=2026-01-01&to=2026-12-31&usage=professional');
    const c1Budget = call('/budget/cashflow?from=2026-01-01&to=2026-12-31&usage=professional&company_id=1');
    const c2Budget = call('/budget/cashflow?from=2026-01-01&to=2026-12-31&usage=professional&company_id=2');
    expect(proBudget.totalIncome).not.toBe(persoBudget.totalIncome);
    expect(c1Budget.totalIncome).not.toBe(c2Budget.totalIncome);
    expect(proBudget.totalIncome).toBeCloseTo(c1Budget.totalIncome + c2Budget.totalIncome, 2);

    const persoCats = call('/analysis/categories?months=6&usage=personal');
    const proCats = call('/analysis/categories?months=6&usage=professional&company_id=2');
    expect(persoCats.categories.map((c: any) => c.name)).toContain('alimentation');
    expect(proCats.categories.map((c: any) => c.name)).toContain('logiciels pro');
    expect(proCats.categories.map((c: any) => c.name)).not.toContain('alimentation');

    const persoRec = call('/recurring?usage=personal');
    const proRec = call('/recurring?usage=professional&company_id=2');
    const c1Rec = call('/recurring?usage=professional&company_id=1');
    expect(persoRec.series.map((s: any) => s.display_name)).toContain('Netflix');
    expect(persoRec.series.map((s: any) => s.display_name)).not.toContain('URSSAF');
    expect(proRec.series.map((s: any) => s.display_name)).toEqual(
      expect.arrayContaining(['URSSAF', 'AWS', 'Notion', 'Figma', 'GitHub']),
    );
    expect(proRec.series.map((s: any) => s.display_name)).not.toContain('Netflix');
    expect(proRec.series.map((s: any) => s.display_name)).not.toContain('Prêt bureau Montreuil');
    expect(c1Rec.series.map((s: any) => s.display_name)).toContain('Prêt bureau Montreuil');
    expect(c1Rec.series.map((s: any) => s.display_name)).not.toContain('URSSAF');
  });
});

describe('demo asset cashflow', () => {
  test('per-asset cashflow is deterministic and matches the backend contract', () => {
    const one = makeApi();
    const a = one.call('/assets/1/cashflow?period=12m');
    const b = one.call('/assets/1/cashflow?period=12m');
    expect(a).toEqual(b);

    expect(a.asset.id).toBe(1);
    expect(a.asset.acquisition_cost).toBe(275400);
    expect(a.period).toEqual({ key: '12m', from: '2026-01-01', to: '2026-12-29', months: 12 });
    expect(a.actual.income).toBe(0);
    expect(a.actual.outcome).toBeGreaterThan(0);
    expect(a.actual.net_cashflow).toBe(-15100.07);
    expect(a.actual.transaction_count).toBe(53);
    expect(a.monthly.net_cashflow).toBeCloseTo(-15100.07 / 12, 2);
    expect(a.annualized.net_cashflow).toBe(-15100.07);
    expect(a.roi).toMatchObject({
      applicable: true, basis: 280000, basis_source: 'current_value', ratio: -0.0539, percent: -5.39,
    });
    expect(a.cost_of_ownership.net_cost_of_ownership).toBe(15100.07);
    expect(a.cost_of_ownership.annualized_net_cost_of_ownership).toBe(15100.07);
    expect(a.actual.by_category.map((c: any) => c.category)).toContain('prêt');
    expect(a.breakdown.by_category).toEqual(a.actual.by_category);
    expect(a.breakdown.by_recurring).toEqual(a.actual.by_recurring);
    expect(a.actual.by_recurring.find((r: any) => r.recurring_id === 1)).toMatchObject({
      display_name: 'Prêt appartement', income: 0, outcome: 10235.28, net: -10235.28, count: 12,
    });
    expect(a.transactions.length).toBe(53);
    expect(a.transactions.filter((t: any) => t.is_mortgage)).toHaveLength(12);
    expect(a.loan).toMatchObject({
      linked: true,
      account_id: 8,
      name: 'Prêt appartement',
      balance: 168204.87,
      interest_rate: 1.45,
      monthly_total: 852.94,
      annualized_total: 10235.28,
      mortgage_transaction_count: 12,
      mortgage_transactions_total: 10235.28,
    });
    expect(a.manual).toMatchObject({
      included_in_actual_totals: false,
      monthly_rent: 0,
      monthly_costs: 308,
      monthly_revenues: 0,
      monthly_net: -308,
    });
    expect(a.recurring.map((r: any) => r.display_name)).toContain('Prêt appartement');
    expect(normalizeCashflowResponse(a)).not.toBeNull();
  });

  test('rented asset reports income, ROI and linked recurring without mixing manual estimates', () => {
    const { call } = makeApi();
    const studio = call('/assets/2/cashflow?period=12m');
    expect(studio.actual.income).toBe(17531.17);
    expect(studio.actual.outcome).toBe(13709.47);
    expect(studio.actual.net_cashflow).toBe(3821.7);
    expect(studio.actual.actual_roi).toBe(0.0169);
    expect(studio.roi.applicable).toBe(true);
    expect(studio.roi.percent).toBe(1.69);
    expect(studio.loan.linked).toBe(true);
    expect(studio.loan.monthly_total).toBe(854.02);
    expect(studio.manual.monthly_rent).toBe(0);
    expect(studio.manual.monthly_revenues).toBe(1450);
    expect(studio.manual.monthly_costs).toBe(182);
    expect(studio.manual.included_in_actual_totals).toBe(false);

    const vehicle = call('/assets/3/cashflow?period=12m');
    expect(vehicle.asset.type).toBe('vehicle');
    expect(vehicle.roi.applicable).toBe(false);
    expect(vehicle.roi.ratio).toBeNull();
    expect(vehicle.roi.basis).toBe(28900);
    expect(vehicle.cost_of_ownership.net_cost_of_ownership).toBeGreaterThan(0);
    expect(vehicle.loan.linked).toBe(false);
  });

  test('supports periods and rejects unknown assets or invalid periods', () => {
    const { call } = makeApi();
    const month = call('/assets/1/cashflow?period=2026-11');
    expect(month.period).toEqual({ key: '2026-11', from: '2026-11-01', to: '2026-11-30', months: 1 });
    const all = call('/assets/1/cashflow?period=all');
    expect(all.period).toMatchObject({ key: 'all', from: null, to: null });
    expect(all.period.months).toBeGreaterThan(12);
    expect(call('/assets/999/cashflow')).toMatchObject({
      __sandboxResponse: true, status: 404, body: { error: 'Asset not found' },
    });
    expect(call('/assets/1/cashflow?period=bogus')).toMatchObject({
      __sandboxResponse: true, status: 400, body: { error: 'invalid period' },
    });
  });
});

describe('demo portfolio cashflow summary', () => {
  test('splits personal, professional and all buckets with usage scopes and loan payments', () => {
    const { call } = makeApi();
    const summary = call('/assets/cashflow/summary?period=12m');
    expect(summary.period).toEqual({ key: '12m', from: '2026-01-01', to: '2026-12-29', months: 12 });
    expect(summary.asset_type).toBe('real_estate');

    expect(summary.personal).toMatchObject({
      asset_count: 2,
      total_valuation: 506000,
      actual_inflows: 17531.17,
      loan_outflows: 20483.52,
      other_outflows: 8326.02,
      total_outflows: 28809.54,
      net_cashflow: -11278.37,
      annualized_net_cashflow: -11278.37,
      actual_roi: -0.0223,
      actual_roi_pct: -2.23,
    });
    expect(summary.personal.linked_mortgage_payments).toEqual({
      monthly_total: 1706.96, period_estimate: 20483.52, annualized_total: 20483.52, loan_count: 2,
    });
    expect(summary.personal.assets.map((a: any) => [a.id, a.usage_scope])).toEqual([[1, 'personal'], [2, 'personal']]);

    expect(summary.professional).toMatchObject({
      asset_count: 1,
      total_valuation: 195000,
      actual_inflows: 21600,
      loan_outflows: 12342.72,
      other_outflows: 3922,
      total_outflows: 16264.72,
      net_cashflow: 5335.28,
      actual_roi: 0.0274,
      actual_roi_pct: 2.74,
    });
    expect(summary.professional.linked_mortgage_payments).toEqual({
      monthly_total: 1028.56, period_estimate: 12342.72, annualized_total: 12342.72, loan_count: 1,
    });
    expect(summary.professional.assets).toEqual([
      {
        id: 4, name: 'Bureau Montreuil', usage_scope: 'professional',
        actual_inflows: 21600, loan_outflows: 12342.72, other_outflows: 3922, net_cashflow: 5335.28,
      },
    ]);

    expect(summary.all.asset_count).toBe(3);
    expect(summary.all.total_valuation).toBe(701000);
    expect(summary.all.actual_inflows).toBeCloseTo(summary.personal.actual_inflows + summary.professional.actual_inflows, 2);
    expect(summary.all.loan_outflows).toBeCloseTo(summary.personal.loan_outflows + summary.professional.loan_outflows, 2);
    expect(summary.all.other_outflows).toBeCloseTo(summary.personal.other_outflows + summary.professional.other_outflows, 2);
    expect(summary.all.net_cashflow).toBeCloseTo(summary.personal.net_cashflow + summary.professional.net_cashflow, 2);
    expect(summary.all.net_cashflow).toBe(-5943.09);
    expect(summary.all.linked_mortgage_payments.loan_count).toBe(3);
  });

  test('supports asset_type=all, periods, company filtering and rejects invalid parameters', () => {
    const { call } = makeApi();
    const allAssets = call('/assets/cashflow/summary?period=12m&asset_type=all');
    expect(allAssets.asset_type).toBe('all');
    expect(allAssets.personal.asset_count).toBe(4);
    expect(allAssets.professional.asset_count).toBe(1);
    expect(allAssets.all.asset_count).toBe(5);
    expect(allAssets.all.total_valuation).toBe(734800);
    expect(allAssets.all.assets.map((a: any) => a.usage_scope)).toContain('professional');
    expect(allAssets.personal.actual_roi).toBe(-0.0223);

    const ytd = call('/assets/cashflow/summary?period=ytd');
    expect(ytd.period).toEqual({ key: 'ytd', from: '2026-01-01', to: '2026-12-29', months: 12 });
    const all = call('/assets/cashflow/summary?period=all');
    expect(all.period).toMatchObject({ key: 'all', from: null, to: null });
    expect(all.period.months).toBeGreaterThanOrEqual(12);
    expect(all.professional.actual_inflows).toBeGreaterThan(ytd.professional.actual_inflows);
    expect(all.personal.actual_inflows).toBeGreaterThan(ytd.personal.actual_inflows);

    const company1 = call('/assets/cashflow/summary?usage=professional&company_id=1');
    expect(company1.professional.asset_count).toBe(1);
    expect(company1.personal.asset_count).toBe(0);
    const company2 = call('/assets/cashflow/summary?usage=professional&company_id=2');
    expect(company2.professional.asset_count).toBe(0);

    expect(call('/assets/cashflow/summary?period=2026-11')).toMatchObject({
      __sandboxResponse: true, status: 400, body: { error: 'invalid period' },
    });
    expect(call('/assets/cashflow/summary?asset_type=vehicle')).toMatchObject({
      __sandboxResponse: true, status: 400, body: { error: 'invalid asset_type' },
    });
  });
});

describe('demo property arbitrage', () => {
  test('returns full shape with defaults and linked loan for the primary residence', () => {
    const { call } = makeApi();
    const d = call('/properties/1/arbitrage');
    expect(d.property).toMatchObject({
      id: 1, name: 'Appartement Noisy-le-Grand', usage: 'principal', property_type: 'Appartement',
      surface: 65, value: 280000, value_source: 'declared', estimated_value: 267500,
      purchase_price: 245000, notary_fees: 18400, works: 12000, is_primary_residence: true,
    });
    expect(d.loan).toMatchObject({
      account_id: 8, name: 'Prêt appartement', balance: 168204.87, rate: 1.45,
      payment: 852.94, insurance: 18, source: 'provider', estimated: false, incomplete: false,
    });
    expect(d.defaults).toEqual({
      annual_rent: 0, annual_cost: 3696, selling_costs: 11200, max_value: 318500,
    });
    expect(d.recorded).toEqual({
      annual_charges: 3696,
      annual_revenues: 0,
      costs: [
        { label: 'Charges copropriété', amount: 180, frequency: 'monthly' },
        { label: 'Taxe foncière', amount: 1200, frequency: 'yearly' },
        { label: 'Assurance habitation', amount: 28, frequency: 'monthly' },
      ],
    });
    expect(d.warnings).toEqual([]);
    expect(normalizeArbitrageResponse(d)).not.toBeNull();
  });

  test('rented properties expose annual rent and are deterministic', () => {
    const { call } = makeApi();
    const studio = call('/properties/2/arbitrage');
    const again = call('/properties/2/arbitrage');
    expect(studio).toEqual(again);
    expect(studio.property).toMatchObject({ usage: 'rented_short', is_primary_residence: false });
    expect(studio.defaults).toEqual({
      annual_rent: 17400, annual_cost: 2184, selling_costs: 9040, max_value: 257400,
    });
    expect(studio.loan.incomplete).toBe(false);
    expect(studio.warnings).toEqual([]);

    const bureau = call('/properties/4/arbitrage');
    expect(bureau.property).toMatchObject({ usage: 'rented_long', is_primary_residence: false });
    expect(bureau.defaults).toEqual({
      annual_rent: 21600, annual_cost: 3490, selling_costs: 7800, max_value: 240500,
    });
    expect(bureau.loan.account_id).toBe(16);
    expect(bureau.warnings).toEqual([]);
  });

  test('unknown or non-property assets return 404, and warnings follow the backend rules', () => {
    const { call, data } = makeApi();
    expect(call('/properties/3/arbitrage')).toMatchObject({
      __sandboxResponse: true, status: 404, body: { error: 'Property not found' },
    });
    expect(call('/properties/999/arbitrage')).toMatchObject({
      __sandboxResponse: true, status: 404, body: { error: 'Property not found' },
    });

    const mutated = (patch: (copy: any) => void) => {
      const copy = structuredClone(data);
      patch(copy);
      const [route, query = ''] = '/properties/1/arbitrage'.split('?');
      return routeDemoRequest(route, query, 'GET', {}, undefined, copy, NOW);
    };

    expect(mutated(c => { c.assets[0].linked_loan_account_id = null; }).warnings).toContain('no_loan_linked');
    expect(mutated(c => {
      c.assets[0].property_usage = 'rented_short';
      c.assets[0].monthly_rent = null;
      c.assets[0].revenues = [];
    }).warnings).toContain('no_rent_recorded');
    expect(mutated(c => { c.assets[0].costs = []; }).warnings).toContain('no_charges_recorded');
    expect(mutated(c => {
      const details = c.loan_details.find((d: any) => d.bank_account_id === 8);
      details.source = 'estimated';
    }).warnings).toContain('loan_estimated');
    expect(mutated(c => {
      c.loan_details = c.loan_details.filter((d: any) => d.bank_account_id !== 8);
    }).warnings).toContain('loan_details_missing');
    expect(mutated(c => { c.assets[0].estimated_value = 200000; }).warnings).toContain('value_far_from_estimate');
  });
});

describe('analysis synthesis scoped data', () => {
  test('personal and professional synthesis pages get real scoped figures', () => {
    const { call } = makeApi();
    for (const scope of ['personal', 'professional']) {
      const analytics = call(`/analytics?period=2026-12&usage=${scope}`);
      expect(analytics.totalExpenses).toBeGreaterThan(0);
      expect(analytics.mom).toBeTruthy();
      const recurring = call(`/recurring?scope=${scope}`);
      expect(recurring.count).toBeGreaterThan(0);
      expect(recurring.total_monthly).toBeGreaterThan(0);
      const passive = call(`/analysis/passive-income?usage=${scope}&year=2026`);
      expect(passive.monthly).toBeGreaterThan(0);
    }
    const perso = call('/bilan/2026?usage=personal');
    expect(perso.bilan.capitaux_propres).toBeGreaterThan(0);
    const pro = call('/bilan-pro/2026');
    expect(pro.total.resultat).not.toBe(0);
    expect(pro.companies.length).toBeGreaterThan(0);
    const ranking = call('/ranking?scope=world');
    expect(ranking.available).toBe(true);
    expect(ranking.percentiles.net_worth).toBeGreaterThan(0);
    // Pro synthesis must not show personal recurring bills.
    const proRec = call('/recurring?scope=professional');
    expect(proRec.series.map((s: any) => s.display_name)).not.toContain('Netflix');
  });
});
