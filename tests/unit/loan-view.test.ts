import { describe, expect, test } from 'vitest';
import {
  buildChartTimeline,
  computeLoanView,
  draftFromData,
  lastPaidDate,
  monthsBetween,
  splitLoanShares,
  validateDateField,
  validateNumericField,
} from '../../frontend/src/lib/loanView';
import type { LoanDetailResponse } from '../../frontend/src/lib/loanView';

// Invented figures only — assertions check relationships, not amounts.
function makeLoanData(
  loanOverrides: Partial<LoanDetailResponse['loan']> = {},
): LoanDetailResponse {
  const loan: LoanDetailResponse['loan'] = {
    loan_id: 1,
    name: 'Prêt de test',
    type_label: 'Prêt amortissable',
    remaining: 150_000,
    monthly_payment: 1_000,
    interest_rate: 2,
    repaid_pct: 25,
    installments_paid: 50,
    installments_left: 150,
    start_date: '2020-01-01',
    end_date: '2036-01-01',
    duration_months: 200,
    installments_paid_stored: 50,
    ...loanOverrides,
  };
  return {
    loan,
    monthly_breakdown: { capital: 750, interest: 250, insurance: 25 },
    totals: {
      loan_cost: 230_000,
      capital_total: 200_000,
      interest_insurance_total: 30_000,
      interest_total: 25_000,
      insurance_total: 5_000,
      fees_total: 0,
      repaid_total: 62_000,
      repaid_capital: 50_000,
      repaid_interest: 12_000,
      repaid_insurance: 1_250,
      remaining_total: 150_000,
      remaining_to_repay: 150_000,
      remaining_pct: 75,
    },
    timeline: [
      { year: 2026, remaining: 150_000 },
      { year: 2030, remaining: 90_000 },
      { year: 2036, remaining: 0 },
    ],
    linked_assets: [],
  };
}

describe('loan date arithmetic', () => {
  test('Jan 31 to Feb 28 counts as one month, like the backend', () => {
    expect(monthsBetween('2026-01-31', '2026-02-28')).toBe(1);
    const draft = { ...draftFromData(makeLoanData()), start: '2026-01-31', end: '2026-02-28' };
    expect(validateDateField('end', '2026-02-28', draft)).toEqual({ ok: true, value: '2026-02-28' });
  });

  test('Jan 1 to Feb 28 stays one month in the preview and the saved duration', () => {
    const data = makeLoanData();
    const draft = { ...draftFromData(data), start: '2026-01-01', end: '2026-02-28' };
    expect(monthsBetween('2026-01-01', '2026-02-28')).toBe(1);
    const view = computeLoanView(data, draft);
    expect(view.durationMonths).toBe(1);
  });

  test('an end date before the start date is rejected', () => {
    const draft = { ...draftFromData(makeLoanData()), start: '2026-06-01', end: '2026-01-01' };
    expect(validateDateField('start', '2026-06-01', draft).ok).toBe(false);
  });

  test('same-month chronological dates are accepted even though monthsBetween is null', () => {
    const draft = { ...draftFromData(makeLoanData()), start: '2026-01-01', end: '2026-01-31' };
    expect(validateDateField('end', '2026-01-31', draft).ok).toBe(true);
    // The backend stores null duration for a same-month span.
    const view = computeLoanView(makeLoanData(), draft);
    expect(view.durationMonths).toBeNull();
  });

  test('a zero monthly payment is valid for a deferred or fully repaid loan', () => {
    expect(validateNumericField('payment', '0')).toEqual({ ok: true, value: 0 });
    expect(validateNumericField('payment', '-1').ok).toBe(false);
  });
});

describe('loan preview inference', () => {
  test('editing the principal re-infers paid instalments when none are stored', () => {
    const data = makeLoanData({
      installments_paid: 50,
      installments_left: 150,
      installments_paid_stored: null,
    });
    const draft = { ...draftFromData(data), principal: 250_000 };
    const view = computeLoanView(data, draft);
    // repaid capital 100k of 250k over 200 months -> 80 months paid
    expect(view.paid).toBe(80);
    expect(view.left).toBe(120);
  });

  test('stored paid instalments stay fixed when the principal changes', () => {
    const data = makeLoanData({ installments_paid_stored: 48, installments_paid: 48, installments_left: 152 });
    const draft = { ...draftFromData(data), principal: 250_000 };
    const view = computeLoanView(data, draft);
    expect(view.paid).toBe(48);
    expect(view.left).toBe(152);
  });
});

describe('last paid instalment date', () => {
  test('does not report a future month as already paid', () => {
    const now = new Date(2026, 5, 15);
    expect(lastPaidDate('2025-01-01', 53, now)).toBeNull();
    const past = lastPaidDate('2025-01-01', 17, now);
    expect(past?.getFullYear()).toBe(2026);
    expect(past?.getMonth()).toBe(5);
  });
});

describe('linked asset loan split', () => {
  test('splits proportionally when every asset value is known, and sums to the balance', () => {
    const shares = splitLoanShares(90_000, [60_000, 180_000]);
    expect(shares.map((s) => Math.round(s))).toEqual([22_500, 67_500]);
    expect(shares.reduce((sum, share) => sum + share, 0)).toBeCloseTo(90_000);
  });

  test('falls back to an equal split when one asset has no known value, never exceeding the loan', () => {
    const shares = splitLoanShares(90_000, [100_000, null]);
    expect(shares).toEqual([45_000, 45_000]);
    expect(shares.reduce((sum, share) => sum + share, 0)).toBeLessThanOrEqual(90_000);
  });

  test('assigns the whole balance to a single linked asset', () => {
    expect(splitLoanShares(90_000, [120_000])).toEqual([90_000]);
    expect(splitLoanShares(90_000, [])).toEqual([]);
  });
});

describe('chart timeline', () => {
  const now = new Date(2026, 11, 28);

  test('follows an edited maturity date instead of the old server timeline', () => {
    const data = makeLoanData({ monthly_payment: null, interest_rate: null });
    const draft = { ...draftFromData(data), end: '2050-01-01' };
    const view = computeLoanView(data, draft);
    const points = buildChartTimeline(view, data.timeline, now);
    expect(points[points.length - 1]).toEqual({ year: 2050, value: 0 });
    expect(points[0].year).toBe(2027);
  });

  test('does not extend a loan ending this year by two extra years', () => {
    const data = makeLoanData({ monthly_payment: null, interest_rate: null, end_date: '2026-06-01' });
    const draft = { ...draftFromData(data), start: null, end: '2026-06-01' };
    const view = computeLoanView(data, draft);
    const points = buildChartTimeline(view, data.timeline, now);
    expect(points[points.length - 1].year).toBe(2026);
    expect(points.some((point) => point.year > 2026)).toBe(false);
  });

  test('projects an overdue loan with a balance forward from now instead of a past maturity', () => {
    const data = makeLoanData({
      monthly_payment: null,
      interest_rate: null,
      start_date: '2020-01-01',
      end_date: '2024-12-01',
      duration_months: 60,
      installments_paid: 30,
      installments_left: 30,
      installments_paid_stored: 30,
    });
    const view = computeLoanView(data, draftFromData(data));
    const points = buildChartTimeline(view, data.timeline, now);
    expect(points[0]).toEqual({ year: 2026, value: 150_000 });
    expect(points[points.length - 1].year).toBeGreaterThan(2026);
    expect(points[points.length - 1].value).toBe(0);
    expect(points.some((point) => point.year < 2026)).toBe(false);
  });

  test('uses the payment schedule even when installments_left is far off', () => {
    const base = makeLoanData({
      remaining: 100_000,
      monthly_payment: 1_200,
      interest_rate: 2,
      installments_left: 200,
      installments_paid: 10,
      installments_paid_stored: 10,
      end_date: '2046-01-01',
    });
    const view = computeLoanView(base, draftFromData(base));
    const points = buildChartTimeline(view, base.timeline, now);
    // The balance/rate/payment clear the loan in about 90 months (2034),
    // not at the stale 200-month maturity.
    expect(points[points.length - 1].year).toBeLessThanOrEqual(2035);
    expect(points[points.length - 1].value).toBe(0);
  });

  test('does not fabricate a linear payoff when installments_left is too small', () => {
    const base = makeLoanData({
      remaining: 100_000,
      monthly_payment: 1_200,
      interest_rate: 2,
      installments_left: 50,
      installments_paid: 10,
      installments_paid_stored: 10,
      end_date: '2036-01-01',
    });
    const view = computeLoanView(base, draftFromData(base));
    const points = buildChartTimeline(view, base.timeline, now);
    expect(points[points.length - 1].year).toBeLessThanOrEqual(2035);
    expect(points[points.length - 1].value).toBe(0);
  });
});
