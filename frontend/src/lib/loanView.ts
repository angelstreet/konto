/**
 * View-model for the loan detail page.
 *
 * `computeLoanView` turns the `/api/loans/:id` payload into the numbers the
 * page shows. When the Paramètres form is pristine the backend values are used
 * as-is; while the user edits a field, the derived figures are recomputed here
 * with the same rules as backend/src/routes/loans.ts so the preview updates
 * immediately.
 */

export interface LoanTimelinePoint {
  year: number;
  remaining: number;
}

export interface LinkedAssetCost {
  id: number;
  label: string;
  amount: number;
  frequency: string;
}

export interface LinkedAsset {
  asset_id: number;
  name: string;
  usage: string | null;
  allocation_pct: number;
  allocation_amount: number;
  purchase_price: number | null;
  current_value: number | null;
  notary_fees: number | null;
  travaux: number | null;
  estimated_value: number | null;
  estimated_price_m2: number | null;
  address: string | null;
  surface: number | null;
  property_type: string | null;
  purchase_date: string | null;
  monthly_rent: number | null;
  pnl: number | null;
  pnl_percent: number | null;
  costs: LinkedAssetCost[];
  revenues: LinkedAssetCost[];
  monthly_costs: number;
  monthly_revenues: number;
}

export interface LoanDetailResponse {
  loan: {
    loan_id: number;
    name: string;
    type_label: string;
    remaining: number;
    monthly_payment: number | null;
    interest_rate: number | null;
    repaid_pct: number | null;
    installments_paid: number | null;
    installments_left: number | null;
    start_date: string | null;
    end_date: string | null;
    duration_months: number | null;
    /** Stored installments_paid value before the backend falls back to inference. */
    installments_paid_stored?: number | null;
  };
  monthly_breakdown: {
    capital: number | null;
    interest: number | null;
    insurance: number | null;
  };
  totals: {
    loan_cost: number | null;
    capital_total: number | null;
    interest_insurance_total: number | null;
    interest_total: number | null;
    insurance_total: number | null;
    fees_total: number | null;
    repaid_total: number | null;
    repaid_capital: number | null;
    repaid_interest: number | null;
    repaid_insurance: number | null;
    remaining_total: number;
    remaining_to_repay: number | null;
    remaining_pct: number | null;
  };
  timeline: LoanTimelinePoint[];
  linked_assets: LinkedAsset[];
}

export interface LoanListItem {
  loan_id: number;
  name: string;
  remaining?: number;
}

export interface LoanDraft {
  principal: number | null;
  rate: number | null;
  payment: number | null;
  insurance: number | null;
  start: string | null;
  end: string | null;
}

export interface FormStrings {
  principal: string;
  rate: string;
  payment: string;
  insurance: string;
  start: string;
  end: string;
}

export interface LoanView {
  principal: number | null;
  rate: number | null;
  payment: number | null;
  insurance: number | null;
  fees: number | null;
  start: string | null;
  end: string | null;
  remaining: number;
  repaidPct: number | null;
  remainingPct: number | null;
  durationMonths: number | null;
  paid: number | null;
  left: number | null;
  monthlyCapital: number | null;
  monthlyInterest: number | null;
  monthlyInsurance: number | null;
  monthlyTotal: number | null;
  totalInterest: number | null;
  totalInsurance: number | null;
  totalCost: number | null;
  repaidCapital: number | null;
  repaidInterest: number | null;
  repaidInsurance: number | null;
  repaidTotal: number | null;
  remainingToRepay: number | null;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function clampPct(value: number): number {
  return Math.max(0, Math.min(100, value));
}

export function draftFromData(data: LoanDetailResponse): LoanDraft {
  return {
    principal: data.totals.capital_total,
    rate: data.loan.interest_rate,
    payment: data.loan.monthly_payment,
    insurance: data.monthly_breakdown.insurance,
    start: data.loan.start_date,
    end: data.loan.end_date,
  };
}

export function draftToForm(draft: LoanDraft): FormStrings {
  const num = (value: number | null) => (value == null ? '' : String(value));
  return {
    principal: num(draft.principal),
    rate: num(draft.rate),
    payment: num(draft.payment),
    insurance: num(draft.insurance),
    start: draft.start ?? '',
    end: draft.end ?? '',
  };
}

export function draftsEqual(a: LoanDraft, b: LoanDraft): boolean {
  return (
    a.principal === b.principal &&
    a.rate === b.rate &&
    a.payment === b.payment &&
    a.insurance === b.insurance &&
    a.start === b.start &&
    a.end === b.end
  );
}

export function formsEqual(a: FormStrings, b: FormStrings): boolean {
  return (
    a.principal === b.principal &&
    a.rate === b.rate &&
    a.payment === b.payment &&
    a.insurance === b.insurance &&
    a.start === b.start &&
    a.end === b.end
  );
}

export type NumericField = 'principal' | 'rate' | 'payment' | 'insurance';

/** Parse a numeric form input. An empty input means "unknown" (null). */
export function validateNumericField(
  field: NumericField,
  raw: string,
): { ok: boolean; value: number | null } {
  const trimmed = raw.trim().replace(',', '.');
  if (trimmed === '') return { ok: true, value: null };
  if (!/^-?\d+(\.\d+)?$/.test(trimmed)) return { ok: false, value: null };
  const value = Number(trimmed);
  if (!Number.isFinite(value)) return { ok: false, value: null };
  if (field === 'principal' && value <= 0) return { ok: false, value: null };
  if (field === 'rate' && (value < 0 || value > 100)) return { ok: false, value: null };
  if (field === 'payment' && value < 0) return { ok: false, value: null };
  if (field === 'insurance' && value < 0) return { ok: false, value: null };
  return { ok: true, value };
}

export function validateDateField(
  field: 'start' | 'end',
  raw: string,
  draft: LoanDraft,
): { ok: boolean; value: string | null } {
  if (raw === '') return { ok: true, value: null };
  if (!parseISODate(raw)) return { ok: false, value: null };
  const start = field === 'start' ? raw : draft.start;
  const end = field === 'end' ? raw : draft.end;
  if (start && end) {
    const startDate = parseISODate(start);
    const endDate = parseISODate(end);
    if (!startDate || !endDate || endDate.getTime() < startDate.getTime()) {
      return { ok: false, value: null };
    }
  }
  return { ok: true, value: raw };
}

function viewFromServer(data: LoanDetailResponse): LoanView {
  const { loan, monthly_breakdown: mb, totals } = data;
  const parts = [mb.capital, mb.interest, mb.insurance];
  const hasPart = parts.some((v) => v != null);
  const breakdownSum = hasPart ? (mb.capital ?? 0) + (mb.interest ?? 0) + (mb.insurance ?? 0) : null;
  return {
    principal: totals.capital_total,
    rate: loan.interest_rate,
    payment: loan.monthly_payment,
    insurance: mb.insurance,
    fees: totals.fees_total,
    start: loan.start_date,
    end: loan.end_date,
    remaining: loan.remaining,
    repaidPct: loan.repaid_pct,
    remainingPct: totals.remaining_pct,
    durationMonths: loan.duration_months,
    paid: loan.installments_paid,
    left: loan.installments_left,
    monthlyCapital: mb.capital,
    monthlyInterest: mb.interest,
    monthlyInsurance: mb.insurance,
    monthlyTotal: loan.monthly_payment ?? breakdownSum,
    totalInterest: totals.interest_total,
    totalInsurance: totals.insurance_total,
    totalCost: totals.loan_cost,
    repaidCapital: totals.repaid_capital,
    repaidInterest: totals.repaid_interest,
    repaidInsurance: totals.repaid_insurance,
    repaidTotal: totals.repaid_total,
    remainingToRepay: totals.remaining_to_repay,
  };
}

function viewFromDraft(data: LoanDetailResponse, draft: LoanDraft): LoanView {
  const remaining = data.loan.remaining;
  const principal = draft.principal;
  const rate = draft.rate;
  const payment = draft.payment;
  const insurance = draft.insurance;
  const fees = data.totals.fees_total;

  // The backend stores duration_months when dates are edited, so the draft
  // duration mirrors monthsBetween (the same value PATCH sends). Otherwise it
  // reuses the duration reported for the server loan.
  const datesChanged = draft.start !== data.loan.start_date || draft.end !== data.loan.end_date;
  const durationMonths = datesChanged
    ? monthsBetween(draft.start, draft.end)
    : data.loan.duration_months;
  const repaidCapital = principal != null ? Math.max(0, principal - remaining) : null;

  // Mirror backend buildLoanComputed: a stored installments_paid wins; without
  // one the backend derives it from principal/balance (then from start_date),
  // so editing the principal changes the split after saving.
  const storedField = data.loan.installments_paid_stored;
  const storedPaid = storedField !== undefined ? storedField : data.loan.installments_paid;
  let paid: number | null;
  if (storedPaid != null && storedPaid > 0) {
    paid = storedPaid;
  } else if (durationMonths != null && repaidCapital != null && repaidCapital > 0 && principal != null && principal > 0) {
    paid = Math.round(durationMonths * (repaidCapital / principal));
  } else if (draft.start) {
    const startMs = new Date(draft.start).getTime();
    paid = Number.isFinite(startMs)
      ? Math.max(0, Math.floor((Date.now() - startMs) / (1000 * 60 * 60 * 24 * 30.4375)))
      : null;
  } else {
    paid = null;
  }
  const left = durationMonths != null
    ? Math.max(0, Math.round(durationMonths - (paid ?? 0)))
    : null;

  const repaidPct = principal != null && principal > 0 && repaidCapital != null
    ? round2(clampPct((repaidCapital / principal) * 100))
    : null;

  const interestMonthly = payment != null && rate != null
    ? round2(remaining * (rate / 100) / 12)
    : null;
  const capitalMonthly = payment != null && rate != null && interestMonthly != null
    ? Math.max(0, round2(payment - (insurance ?? 0) - interestMonthly))
    : null;

  const totalMonths = paid != null && left != null ? paid + left : null;
  const totalInterest = interestMonthly != null && totalMonths != null
    ? round2(interestMonthly * totalMonths)
    : null;
  const totalInsurance = insurance != null && totalMonths != null
    ? round2(insurance * totalMonths)
    : null;
  const totalInterestInsurance = totalInterest != null && totalInsurance != null
    ? round2(totalInterest + totalInsurance)
    : null;
  const totalCost = principal != null && totalInterestInsurance != null
    ? round2(principal + totalInterestInsurance + (fees ?? 0))
    : null;

  const repaidInterest = paid != null && interestMonthly != null
    ? round2(paid * interestMonthly)
    : null;
  const repaidInsurance = paid != null && insurance != null
    ? round2(paid * insurance)
    : null;
  const repaidTotal = repaidCapital != null && repaidInterest != null && repaidInsurance != null
    ? round2(repaidCapital + repaidInterest + repaidInsurance)
    : null;

  const monthly = payment ?? (remaining > 0 && left != null && left > 0 ? remaining / left : null);
  const remainingToRepay = monthly != null && left != null ? round2(monthly * left) : null;
  const remainingPct = repaidPct != null ? round2(100 - repaidPct) : null;

  const monthlyTotal = payment ?? (
    capitalMonthly != null && interestMonthly != null && insurance != null
      ? capitalMonthly + interestMonthly + insurance
      : null
  );

  return {
    principal,
    rate,
    payment,
    insurance,
    fees,
    start: draft.start,
    end: draft.end,
    remaining,
    repaidPct,
    remainingPct,
    durationMonths,
    paid,
    left,
    monthlyCapital: capitalMonthly,
    monthlyInterest: interestMonthly,
    monthlyInsurance: insurance,
    monthlyTotal,
    totalInterest,
    totalInsurance,
    totalCost,
    repaidCapital,
    repaidInterest,
    repaidInsurance,
    repaidTotal,
    remainingToRepay,
  };
}

export function computeLoanView(data: LoanDetailResponse, draft: LoanDraft): LoanView {
  if (draftsEqual(draft, draftFromData(data))) return viewFromServer(data);
  return viewFromDraft(data, draft);
}

/* ── Dates & durations ──────────────────────────────────────────────── */

export function parseISODate(iso: string | null | undefined): Date | null {
  if (typeof iso !== 'string') return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (
    date.getFullYear() !== Number(match[1]) ||
    date.getMonth() !== Number(match[2]) - 1 ||
    date.getDate() !== Number(match[3])
  ) {
    return null;
  }
  return date;
}

export function monthsBetween(start: string | null, end: string | null): number | null {
  const a = parseISODate(start);
  const b = parseISODate(end);
  if (!a || !b) return null;
  const months = (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth());
  return months > 0 ? months : null;
}

/**
 * Split a loan's outstanding balance across its linked assets. Proportional to
 * value only when every asset has a known positive value; otherwise split
 * equally so the shares always add up to the outstanding balance and never
 * exceed it.
 */
export function splitLoanShares(remaining: number, values: Array<number | null>): number[] {
  const count = values.length;
  if (count === 0) return [];
  if (count === 1) return [remaining];
  const allKnown = values.every((value) => value != null && value > 0);
  if (!allKnown) return values.map(() => remaining / count);
  const known = values as number[];
  const total = known.reduce((sum, value) => sum + value, 0);
  if (!(total > 0)) return values.map(() => remaining / count);
  return known.map((value) => remaining * (value / total));
}

export function addMonths(date: Date, months: number): Date {
  const next = new Date(date.getFullYear(), date.getMonth() + months, 1);
  const lastDay = new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate();
  next.setDate(Math.min(date.getDate(), lastDay));
  return next;
}

/** Month of the last paid instalment (first instalment counted one month after start). */
export function lastPaidDate(start: string | null, paid: number | null, now: Date = new Date()): Date | null {
  const startDate = parseISODate(start);
  if (!startDate || paid == null || paid <= 0) return null;
  const date = addMonths(startDate, paid);
  // Stored instalment counts can exceed what the start date allows; never
  // present a future month as an instalment that was already paid.
  const dateMonth = date.getFullYear() * 12 + date.getMonth();
  const nowMonth = now.getFullYear() * 12 + now.getMonth();
  return dateMonth > nowMonth ? null : date;
}

export function formatMonthYear(date: Date | null, english = false): string {
  if (!date) return '—';
  return date.toLocaleDateString(english ? 'en-GB' : 'fr-FR', { month: 'long', year: 'numeric' });
}

export function formatISOMonthYear(iso: string | null, english = false): string {
  return formatMonthYear(parseISODate(iso), english);
}

export function formatDuration(months: number | null, english = false): string {
  if (months == null || !Number.isFinite(months)) return '—';
  const total = Math.max(0, Math.round(months));
  const years = Math.floor(total / 12);
  const rest = total % 12;
  const parts: string[] = [];
  if (years > 0) parts.push(english ? `${years} yr${years > 1 ? 's' : ''}` : `${years} an${years > 1 ? 's' : ''}`);
  if (rest > 0) parts.push(english ? `${rest} mo` : `${rest} mois`);
  return parts.length ? parts.join(' ') : english ? '0 mo' : '0 mois';
}

/* ── Chart projection ───────────────────────────────────────────────── */

/**
 * Yearly remaining balance from next year to the end of the loan.
 *
 * Projected with the loan's own amortisation schedule when the payment and
 * rate are known; otherwise falls back to the backend timeline (linear).
 */
export function buildChartTimeline(
  view: LoanView,
  fallback: LoanTimelinePoint[],
  now: Date = new Date(),
): { year: number; value: number }[] {
  const currentYear = now.getFullYear();
  const endDate = parseISODate(view.end);
  const baseEndYear = endDate
    ? endDate.getFullYear()
    : fallback.length > 0
      ? fallback[fallback.length - 1].year
      : currentYear + 10;
  const remaining = Math.max(0, view.remaining);
  const { left, payment, rate } = view;
  const insurance = view.insurance ?? 0;
  // A loan whose maturity year is already past but still has a balance must
  // not plot that past year as if the debt were gone.
  const overdue = remaining > 0 && endDate != null && endDate.getFullYear() < currentYear;
  const monthsAhead = (year: number) =>
    overdue && year === currentYear
      ? 0
      : Math.max(0, calendarMonthsBetween(now, new Date(year, 11, 31)));

  // Project with the loan's own schedule from the mutually consistent fields
  // (balance, rate, payment). Instalment counts can be wrong, so never reject
  // a valid payment schedule just because it disagrees with installments_left.
  if (remaining > 0 && payment != null && rate != null) {
    const monthlyRate = rate / 100 / 12;
    const amortising = payment - insurance;
    const payoffTolerance = Math.max(1, remaining * 0.001);
    if (amortising > 0 && (monthlyRate === 0 || amortising > remaining * monthlyRate)) {
      const balances = [remaining];
      let balance = remaining;
      let payoffMonths: number | null = null;
      for (let t = 1; t <= 600; t++) {
        const interest = balance * monthlyRate;
        const capitalPart = amortising - interest;
        if (!(capitalPart > 0)) break;
        balance = Math.max(0, balance - Math.min(balance, capitalPart));
        if (!Number.isFinite(balance)) break;
        if (balance <= payoffTolerance) {
          balances.push(0);
          payoffMonths = t;
          break;
        }
        balances.push(balance);
      }
      if (payoffMonths != null) {
        const payDate = addMonths(new Date(now.getFullYear(), now.getMonth(), 1), payoffMonths);
        const payYear = payDate.getFullYear();
        const scheduleEndYear = Math.max(payYear, currentYear + 1);
        let firstYear = overdue ? currentYear : currentYear + 1;
        if (firstYear >= scheduleEndYear) firstYear = currentYear;
        const points: { year: number; value: number }[] = [];
        for (let year = firstYear; year <= scheduleEndYear; year++) {
          const valueAtNow = year === currentYear && (overdue || payYear <= currentYear);
          const idx = Math.min(payoffMonths, monthsAhead(year));
          points.push({ year, value: valueAtNow ? remaining : Math.max(0, balances[idx] ?? 0) });
        }
        if (points.length >= 2) return points;
      }
    }
  }

  const fallbackEndYear = overdue
    ? currentYear + Math.max(1, Math.ceil((left != null && left > 0 ? left : 24) / 12))
    : baseEndYear;
  let firstYear = overdue ? currentYear : currentYear + 1;
  if (firstYear >= fallbackEndYear) firstYear = fallbackEndYear <= currentYear ? fallbackEndYear - 1 : currentYear;
  if (firstYear < 0) firstYear = currentYear;

  // Fall back to a straight-line projection that follows the drafted maturity
  // date, instead of the server timeline which may still end at the old date.
  if (endDate) {
    const totalMonths = left != null && left > 0
      ? left
      : Math.max(1, calendarMonthsBetween(now, new Date(fallbackEndYear, 11, 31)));
    const points: { year: number; value: number }[] = [];
    for (let year = firstYear; year <= fallbackEndYear; year++) {
      if (year === fallbackEndYear) {
        points.push({ year, value: 0 });
        continue;
      }
      const ahead = Math.max(0, calendarMonthsBetween(now, new Date(year, 11, 31)));
      const progress = Math.min(1, ahead / totalMonths);
      points.push({ year, value: Math.max(0, remaining * (1 - progress)) });
    }
    if (points.length >= 2) return points;
  }

  const linear = fallback.map((point) => ({ year: point.year, value: Math.max(0, point.remaining) }));
  if (linear.length >= 2) return linear;
  return [
    { year: currentYear, value: remaining },
    { year: currentYear + 1, value: 0 },
  ];
}

function calendarMonthsBetween(a: Date, b: Date): number {
  let months = (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth());
  if (b.getDate() < a.getDate()) months -= 1;
  return months;
}
