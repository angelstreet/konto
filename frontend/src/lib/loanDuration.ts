// Total duration of a loan, independent of provider dates and instalment counts.

export interface LoanDurationFacts {
  principal_amount?: number | null;
  remaining?: number | null;
  interest_rate?: number | null;
  monthly_payment?: number | null;
  insurance_monthly?: number | null;
  duration_months?: number | null;
  start_date?: string | null;
  end_date?: string | null;
}

const MAX_TERM_MONTHS = 600;

function positive(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

function monthsBetweenDates(start?: string | null, end?: string | null): number | null {
  if (!start || !end) return null;
  const from = new Date(start).getTime();
  const to = new Date(end).getTime();
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) return null;
  return (to - from) / (1000 * 60 * 60 * 24 * 30.4375);
}

/**
 * Total term of the loan in months.
 *
 * Derived from the original principal amortised at the nominal rate with the
 * instalment net of insurance — the values that agree with each other and with
 * the stored monthly breakdown (docs/MONEY.md). Provider dates and instalment
 * counts disagree with the balance (a loan "started" when it was imported, a
 * term shorter than the instalment can repay), so they are only a fallback when
 * the instalment cannot be amortised.
 */
export function loanTermMonths(loan: LoanDurationFacts): number | null {
  const remaining = positive(loan.remaining);
  const declaredPrincipal = positive(loan.principal_amount);
  const principal = declaredPrincipal !== null && (remaining === null || declaredPrincipal >= remaining)
    ? declaredPrincipal
    : remaining;
  const payment = positive(loan.monthly_payment);
  const insurance = positive(loan.insurance_monthly) ?? 0;
  const instalment = payment !== null ? payment - insurance : null;
  const rate = loan.interest_rate;

  if (
    principal !== null &&
    instalment !== null && instalment > 0 &&
    typeof rate === 'number' && Number.isFinite(rate) && rate >= 0
  ) {
    let months: number;
    if (rate === 0) {
      months = principal / instalment;
    } else {
      const monthlyRate = rate / 100 / 12;
      const interest = principal * monthlyRate;
      months = instalment > interest
        ? -Math.log(1 - interest / instalment) / Math.log(1 + monthlyRate)
        : Number.NaN;
    }
    if (Number.isFinite(months) && months > 0 && months <= MAX_TERM_MONTHS) return months;
  }

  const stored = positive(loan.duration_months);
  if (stored !== null) return stored;
  return monthsBetweenDates(loan.start_date, loan.end_date);
}

/** Total term of the loan rounded to whole years, for display. */
export function loanTermYears(loan: LoanDurationFacts): number | null {
  const months = loanTermMonths(loan);
  return months !== null ? Math.round(months / 12) : null;
}
