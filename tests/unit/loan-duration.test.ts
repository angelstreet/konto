import { describe, expect, test } from 'vitest';
import { loanTermMonths, loanTermYears } from '../../frontend/src/lib/loanDuration';

// Invented figures only — assertions check the relationship between the inputs.
describe('loanTermMonths', () => {
  test('amortises the original principal at the rate and instalment', () => {
    const months = loanTermMonths({
      principal_amount: 200_000,
      remaining: 150_000,
      interest_rate: 2,
      monthly_payment: 1011.77,
      insurance_monthly: 0,
    });
    expect(months).toBeCloseTo(240, 0);
    expect(loanTermYears({
      principal_amount: 200_000,
      remaining: 150_000,
      interest_rate: 2,
      monthly_payment: 1011.77,
    })).toBe(20);
  });

  test('takes insurance out of the instalment', () => {
    expect(loanTermMonths({
      principal_amount: 200_000,
      remaining: 150_000,
      interest_rate: 2,
      monthly_payment: 1050,
      insurance_monthly: 38.23,
    })).toBeCloseTo(240, 0);
  });

  test('ignores start and end dates that only describe what is left', () => {
    // Imported today with ten years to maturity, while the instalment repays
    // over twenty: the total term is the contractual one.
    const years = loanTermYears({
      principal_amount: 150_000,
      remaining: 149_000,
      interest_rate: 3,
      monthly_payment: 832,
      insurance_monthly: 0,
      duration_months: 120,
      start_date: '2030-01-01',
      end_date: '2040-01-01',
    });
    expect(years).toBe(20);
  });

  test('handles a zero-rate loan', () => {
    expect(loanTermMonths({
      principal_amount: 12_000,
      remaining: 6_000,
      interest_rate: 0,
      monthly_payment: 100,
    })).toBeCloseTo(120, 6);
  });

  test('uses the remaining balance when the principal was never recorded', () => {
    expect(loanTermMonths({
      principal_amount: null,
      remaining: 12_000,
      interest_rate: 0,
      monthly_payment: 100,
    })).toBeCloseTo(120, 6);
  });

  test('ignores a principal below the remaining balance', () => {
    expect(loanTermMonths({
      principal_amount: 6_000,
      remaining: 12_000,
      interest_rate: 0,
      monthly_payment: 100,
    })).toBeCloseTo(120, 6);
  });

  test('falls back to the stored term when the instalment cannot amortise', () => {
    expect(loanTermMonths({
      principal_amount: 100_000,
      remaining: 100_000,
      interest_rate: 10,
      monthly_payment: 500,
      insurance_monthly: 0,
      duration_months: 180,
    })).toBe(180);
  });

  test('falls back to the stored term when the rate is unknown', () => {
    expect(loanTermMonths({
      principal_amount: 100_000,
      remaining: 100_000,
      interest_rate: null,
      monthly_payment: 1_000,
      duration_months: 180,
    })).toBe(180);
  });

  test('falls back to the stored term when the implied term is implausible', () => {
    expect(loanTermMonths({
      principal_amount: 100_000,
      remaining: 100_000,
      interest_rate: 0,
      monthly_payment: 100,
      duration_months: 240,
    })).toBe(240);
  });

  test('falls back to dates when there is no stored term', () => {
    expect(loanTermMonths({
      principal_amount: null,
      remaining: 0,
      interest_rate: null,
      monthly_payment: null,
      duration_months: null,
      start_date: '2030-01-01',
      end_date: '2035-01-01',
    })).toBeCloseTo(60, 0);
  });

  test('returns null with nothing to derive a term from', () => {
    expect(loanTermMonths({})).toBeNull();
    expect(loanTermYears({ start_date: '2030-01-01', end_date: '2029-01-01' })).toBeNull();
  });
});
