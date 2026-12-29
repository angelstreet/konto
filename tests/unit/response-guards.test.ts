import { describe, expect, test } from 'vitest';
import { normalizeArbitrageResponse, normalizeCashflowResponse } from '../../frontend/src/lib/responseGuards';

describe('normalizeCashflowResponse', () => {
  test('rejects arrays and non-objects (the old sandbox bug)', () => {
    expect(normalizeCashflowResponse(null)).toBeNull();
    expect(normalizeCashflowResponse([])).toBeNull();
    expect(normalizeCashflowResponse([{ id: 1 }])).toBeNull();
    expect(normalizeCashflowResponse('oops')).toBeNull();
  });

  test('fills missing actual/monthly/annualized/breakdown/manual/loan without crashing', () => {
    const out = normalizeCashflowResponse({ asset: { id: 1 } });
    expect(out.actual.income).toBe(0);
    expect(out.actual.outcome).toBe(0);
    expect(out.actual.net_cashflow).toBe(0);
    expect(out.monthly.net_cashflow).toBe(0);
    expect(out.annualized.net_cashflow).toBe(0);
    expect(out.roi.applicable).toBe(false);
    expect(out.breakdown.by_category).toEqual([]);
    expect(out.breakdown.by_recurring).toEqual([]);
    expect(out.recurring).toEqual([]);
    expect(out.transactions).toEqual([]);
    expect(out.manual.monthly_revenues).toBe(0);
    expect(out.manual.monthly_costs).toBe(0);
    expect(out.manual.monthly_net).toBe(0);
    expect(out.loan.linked).toBe(false);
    expect(out.booking_match.total_bookings).toBe(0);
  });

  test('keeps valid partial data and derives top-level totals', () => {
    const out = normalizeCashflowResponse({
      actual: { income: 1200, outcome: 300 },
      actual_income: 1200,
      actual_outcome: 300,
      monthly: { income: 100, net_cashflow: 75 },
      roi: { applicable: true, basis: 100000, basis_source: 'current_value', percent: 9.5 },
      breakdown: { by_category: [{ category: 'loyer', income: 1200, outcome: 0 }] },
      loan: { linked: true, name: 'Home loan', monthly_total: 900, annualized_total: 10800 },
      transactions: [{ id: 1, amount: 1200 }],
    });
    expect(out.actual.income).toBe(1200);
    expect(out.actual.outcome).toBe(300);
    expect(out.actual.net_cashflow).toBe(900);
    expect(out.actual.monthly_net_cashflow).toBe(75);
    expect(out.roi.applicable).toBe(true);
    expect(out.roi.percent).toBe(9.5);
    expect(out.breakdown.by_category).toHaveLength(1);
    expect(out.loan.linked).toBe(true);
    expect(out.loan.monthly_total).toBe(900);
    expect(out.actual.transaction_count).toBe(1);
  });
});

describe('normalizeArbitrageResponse', () => {
  test('rejects empty or property-less payloads', () => {
    expect(normalizeArbitrageResponse(null)).toBeNull();
    expect(normalizeArbitrageResponse({})).toBeNull();
    expect(normalizeArbitrageResponse({ error: 'Property not found' })).toBeNull();
  });

  test('guards missing defaults by falling back to recorded values and 0', () => {
    const out = normalizeArbitrageResponse({
      property: { id: 7, name: 'Test flat', value: 200000, purchase_price: 150000 },
      recorded: { annual_charges: 2400, annual_revenues: 9600 },
    });
    expect(out).not.toBeNull();
    expect(out!.defaults.annual_rent).toBe(9600);
    expect(out!.defaults.annual_cost).toBe(2400);
    expect(out!.defaults.selling_costs).toBe(8000);
    expect(out!.defaults.max_value).toBe(195000);
    expect(out!.loan).toBeNull();
    expect(out!.warnings).toEqual([]);
    expect(out!.recorded.annual_charges).toBe(2400);
  });

  test('returns zero defaults when neither defaults nor recorded are present', () => {
    const out = normalizeArbitrageResponse({ property: { id: 7, name: 'Bare' } });
    expect(out!.defaults).toEqual({ annual_rent: 0, annual_cost: 0, selling_costs: 0, max_value: 0 });
    expect(out!.property.is_primary_residence).toBe(true);
  });

  test('keeps a complete payload intact', () => {
    const raw = {
      property: {
        id: 3, name: 'Full', usage: 'rented_long', property_type: 'Appartement', surface: 45,
        value: 250000, value_source: 'declared', estimated_value: 240000,
        purchase_price: 190000, notary_fees: 14000, works: 5000,
        purchase_date: '2019-05-01', is_primary_residence: false,
      },
      loan: { account_id: 2, name: 'Loan', balance: 120000, rate: 1.8, payment: 780, insurance: 20, source: 'manual', estimated: false, incomplete: false },
      defaults: { annual_rent: 10800, annual_cost: 3200, selling_costs: 10000, max_value: 247000 },
      recorded: { annual_charges: 3200, annual_revenues: 10800, costs: [] },
      warnings: ['no_charges_recorded'],
    };
    expect(normalizeArbitrageResponse(raw)).toEqual(raw);
  });
});
