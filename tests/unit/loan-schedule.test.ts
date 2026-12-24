import { describe, expect, it } from 'vitest';
import {
  annuityPayment,
  annuityPrincipal,
  borrowingCapacity,
  buildLoanSchedule,
  elapsedMonths,
  incomeFromRows,
  isInventedInstalment,
  sumYearlyRemaining,
  CAPACITY_TERM_MONTHS,
  DEBT_SERVICE_RATIO,
} from '../../backend/src/loanSchedule.ts';

// Invented figures. The assertions are about relationships (the capital column
// sums back to the balance, an estimated instalment is refused), not about a
// real loan.

const AS_OF = new Date('2026-06-15T00:00:00Z');

function cents(amount: number): number {
  return Math.round(amount * 100);
}

describe('buildLoanSchedule', () => {
  it('pays a fixed-rate loan off and the capital column sums to the balance', () => {
    const principal = 100_000;
    const rate = 3;
    const months = 240;
    const payment = annuityPayment(principal, rate, months);
    expect(payment).not.toBeNull();

    const schedule = buildLoanSchedule({
      balance: principal,
      annualRatePct: rate,
      payment,
      insurance: 0,
      source: 'manual',
      principal,
      startDate: '2026-06-15',
      asOf: AS_OF,
    });

    expect(schedule.status).toBe('projected');
    expect(schedule.monthsLeft).toBeGreaterThanOrEqual(months - 1);
    expect(schedule.monthsLeft).toBeLessThanOrEqual(months + 1);
    expect(schedule.rows[schedule.rows.length - 1].remaining).toBe(0);
    const capital = schedule.rows.reduce((sum, row) => sum + cents(row.capital), 0);
    expect(capital).toBe(cents(principal));
    expect(schedule.rows[0].interest).toBeGreaterThan(schedule.rows[schedule.rows.length - 1].interest);
    expect(schedule.yearly[0]).toEqual({ year: 2026, remaining: principal });
    expect(schedule.yearly[schedule.yearly.length - 1].remaining).toBe(0);
    // Just originated: nothing has been paid, so the full cost is known.
    expect(schedule.monthsPaid).toBe(0);
    expect(schedule.interestPaid).toBe(0);
    expect(schedule.loanCost).toBeCloseTo(principal + schedule.interestRemaining!, 2);
  });

  it('rounds the first month of interest to the cent and keeps insurance out of the capital', () => {
    const schedule = buildLoanSchedule({
      balance: 50_000,
      annualRatePct: 2,
      payment: 1_000,
      insurance: 100,
      source: 'provider',
      asOf: AS_OF,
    });
    expect(schedule.status).toBe('projected');
    // 50_000 × 2 / 100 / 12 = 83.333… → 83.33
    expect(schedule.next).toEqual({ capital: 816.67, interest: 83.33, insurance: 100 });
    const capital = schedule.rows.reduce((sum, row) => sum + cents(row.capital), 0);
    expect(capital).toBe(cents(50_000));
    const insurance = schedule.rows.reduce((sum, row) => sum + cents(row.insurance), 0);
    expect(insurance).toBe(cents(100) * schedule.rows.length);
  });

  it('ignores instalment counts and walks the balance instead', () => {
    // duration_months of 12 would be a one-year loan. The balance and the
    // instalment say otherwise, and that is what the schedule follows.
    const schedule = buildLoanSchedule({
      balance: 10_000,
      annualRatePct: 0,
      payment: 100,
      insurance: 0,
      source: 'provider',
      durationMonths: 12,
      asOf: AS_OF,
    });
    expect(schedule.status).toBe('projected');
    expect(schedule.monthsLeft).toBe(100);
  });

  it('does not project a loan whose instalment is balance divided by a term', () => {
    const balance = 96_587.45;
    const months = 120;
    const payment = Math.round((balance / months) * 100) / 100;
    expect(isInventedInstalment({ source: 'powens', balance, payment, durationMonths: months })).toBe(true);

    const schedule = buildLoanSchedule({
      balance,
      annualRatePct: 3.1,
      payment,
      insurance: 0,
      source: 'powens',
      durationMonths: months,
      asOf: AS_OF,
    });
    expect(schedule.status).toBe('estimated');
    expect(schedule.rows).toEqual([]);
    expect(schedule.monthsLeft).toBeNull();
    expect(schedule.yearly).toEqual([]);
  });

  it('does not project a loan flagged estimated, even when the instalment looks real', () => {
    const schedule = buildLoanSchedule({
      balance: 80_000,
      annualRatePct: 2,
      payment: 500,
      insurance: 0,
      source: 'estimated',
      asOf: AS_OF,
    });
    expect(schedule.status).toBe('estimated');
    expect(schedule.rows).toEqual([]);
  });

  it('still projects a manual interest-free loan whose payment equals balance / term', () => {
    const schedule = buildLoanSchedule({
      balance: 12_000,
      annualRatePct: 0,
      payment: 100,
      insurance: 0,
      source: 'manual',
      durationMonths: 120,
      termMonths: 120,
      asOf: AS_OF,
    });
    expect(schedule.status).toBe('projected');
    expect(schedule.monthsLeft).toBe(120);
  });

  it('stops when the instalment does not cover the interest, instead of looping', () => {
    const schedule = buildLoanSchedule({
      balance: 100_000,
      annualRatePct: 12,
      payment: 500,
      insurance: 0,
      source: 'provider',
      asOf: AS_OF,
    });
    expect(schedule.status).toBe('non_amortizing');
    expect(schedule.rows).toEqual([]);
    expect(schedule.monthsLeft).toBeNull();
  });

  it('derives the instalment of a manual loan from principal, rate and term', () => {
    const principal = 80_000;
    const rate = 2.4;
    const term = 180;
    const schedule = buildLoanSchedule({
      balance: principal,
      annualRatePct: rate,
      payment: null,
      insurance: 25,
      source: 'manual',
      principal,
      termMonths: term,
      startDate: '2026-06-15',
      asOf: AS_OF,
    });
    const annuity = annuityPayment(principal, rate, term)!;
    expect(schedule.status).toBe('projected');
    expect(schedule.paymentDerived).toBe(true);
    expect(schedule.payment).toBeCloseTo(annuity + 25, 2);
    expect(schedule.monthsLeft).toBeGreaterThanOrEqual(term - 1);
    expect(schedule.monthsLeft).toBeLessThanOrEqual(term + 1);
    const capital = schedule.rows.reduce((sum, row) => sum + cents(row.capital), 0);
    expect(capital).toBe(cents(principal));
  });

  it('reconstructs interest already paid only when the start date lands on the balance', () => {
    const principal = 20_000;
    const rate = 4;
    const payment = annuityPayment(principal, rate, 60)!;
    const originated = buildLoanSchedule({
      balance: principal,
      annualRatePct: rate,
      payment,
      insurance: 10,
      source: 'manual',
      principal,
      startDate: '2025-06-15',
      asOf: new Date('2025-06-15T00:00:00Z'),
    });
    const afterTwelve = originated.rows[11].remaining;
    const interestTwelve = originated.rows.slice(0, 12).reduce((sum, row) => sum + row.interest, 0);

    const later = buildLoanSchedule({
      balance: afterTwelve,
      annualRatePct: rate,
      payment,
      insurance: 10,
      source: 'manual',
      principal,
      startDate: '2025-06-15',
      asOf: new Date('2026-06-15T00:00:00Z'),
    });
    expect(later.monthsPaid).toBe(12);
    expect(later.interestPaid).toBeCloseTo(interestTwelve, 2);
    expect(later.insurancePaid).toBeCloseTo(120, 2);
    expect(later.loanCost).not.toBeNull();

    const drifted = buildLoanSchedule({
      balance: afterTwelve - 5_000,
      annualRatePct: rate,
      payment,
      insurance: 10,
      source: 'manual',
      principal,
      startDate: '2025-06-15',
      asOf: new Date('2026-06-15T00:00:00Z'),
    });
    expect(drifted.status).toBe('projected');
    expect(drifted.monthsPaid).toBeNull();
    expect(drifted.interestPaid).toBeNull();
    expect(drifted.loanCost).toBeNull();
    expect(drifted.remainingToRepay).not.toBeNull();
  });

  it('leaves a loan with no rate and no manual term unprojected', () => {
    const schedule = buildLoanSchedule({
      balance: 40_000,
      annualRatePct: null,
      payment: 400,
      source: 'provider',
      asOf: AS_OF,
    });
    expect(schedule.status).toBe('missing_terms');
    expect(schedule.rows).toEqual([]);
  });
});

describe('elapsedMonths', () => {
  it('does not count the start month itself', () => {
    expect(elapsedMonths('2026-06-15', new Date('2026-06-15T00:00:00Z'))).toBe(0);
    expect(elapsedMonths('2026-06-15', new Date('2026-07-14T00:00:00Z'))).toBe(0);
    expect(elapsedMonths('2026-06-15', new Date('2026-07-15T00:00:00Z'))).toBe(1);
    expect(elapsedMonths('2024-01-15', new Date('2026-06-15T00:00:00Z'))).toBe(29);
    expect(elapsedMonths(null, AS_OF)).toBeNull();
  });
});

describe('sumYearlyRemaining', () => {
  it('adds the loans that can be projected and carries a loan that has already ended', () => {
    const early = buildLoanSchedule({
      balance: 1_200,
      annualRatePct: 0,
      payment: 100,
      insurance: 0,
      source: 'manual',
      asOf: AS_OF,
    });
    const late = buildLoanSchedule({
      balance: 2_400,
      annualRatePct: 0,
      payment: 100,
      insurance: 0,
      source: 'manual',
      asOf: AS_OF,
    });
    const combined = sumYearlyRemaining([early.yearly, late.yearly]);
    expect(combined[0]).toEqual({ year: 2026, remaining: 3_600 });
    const atEnd = combined[combined.length - 1];
    expect(atEnd.remaining).toBe(0);
    // The shorter loan must not keep its opening balance in later years.
    const year2028 = combined.find((point) => point.year === 2028);
    expect(year2028).toBeDefined();
    expect(year2028!.remaining).toBeLessThan(3_600);
  });
});

describe('borrowingCapacity', () => {
  it('prices the room under the 35% cap as a 25-year loan', () => {
    const result = borrowingCapacity({
      annualIncome: 36_000,
      incomeBasis: 'net',
      usedMonthly: 0,
      referenceRatePct: 0,
    });
    expect(result).not.toBeNull();
    // 36_000 / 12 × 0.35 = 1_050 a month, over 25 years at 0%.
    expect(result!.maxMonthly).toBeCloseTo(1_050, 2);
    expect(result!.capacity).toBeCloseTo(1_050 * CAPACITY_TERM_MONTHS, 0);
    expect(result!.debtRatio).toBe(DEBT_SERVICE_RATIO);
    expect(result!.overLimit).toBe(false);
  });

  it('is zero once existing instalments already pass the cap', () => {
    const result = borrowingCapacity({
      annualIncome: 36_000,
      incomeBasis: 'net',
      usedMonthly: 2_000,
      referenceRatePct: 3.3,
    });
    expect(result!.capacity).toBe(0);
    expect(result!.availableMonthly).toBe(0);
    expect(result!.overLimit).toBe(true);
  });

  it('is null when no income was recorded', () => {
    expect(borrowingCapacity({
      annualIncome: null,
      incomeBasis: 'net',
      usedMonthly: 0,
      referenceRatePct: 3.3,
    })).toBeNull();
  });

  it('matches the annuity in both directions', () => {
    const payment = 800;
    const principal = annuityPrincipal(payment, 3, 300);
    expect(principal).not.toBeNull();
    expect(annuityPayment(principal!, 3, 300)).toBeCloseTo(payment, 1);
  });
});

describe('incomeFromRows', () => {
  it('uses the latest year and prefers a complete net', () => {
    const income = incomeFromRows([
      { year: 2024, net_annual: 30_000, gross_annual: 40_000 },
      { year: 2026, net_annual: 20_000, gross_annual: 28_000 },
      { year: 2026, net_annual: 12_000, gross_annual: 16_000 },
    ]);
    expect(income).toEqual({ year: 2026, annual: 32_000, basis: 'net' });
  });

  it('falls back to gross only when every row of the year has it and none has a full net', () => {
    expect(incomeFromRows([
      { year: 2026, net_annual: null, gross_annual: 40_000 },
      { year: 2026, net_annual: null, gross_annual: 10_000 },
    ])).toEqual({ year: 2026, annual: 50_000, basis: 'gross' });
  });

  it('returns null when the latest year is incomplete', () => {
    expect(incomeFromRows([
      { year: 2026, net_annual: 20_000, gross_annual: null },
      { year: 2026, net_annual: null, gross_annual: 10_000 },
    ])).toBeNull();
    expect(incomeFromRows([])).toBeNull();
  });
});
