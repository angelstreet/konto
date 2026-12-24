// Amortization and borrowing capacity for a loan.
//
// Pure functions, no I/O. The loans routes and the sandbox both call these so
// the demo and the API cannot drift.
//
// A loan's instalment counts (installments_paid, installments_left,
// duration_months) are not inputs. Powens and the PDF parser disagree with
// each other and with the balance — one loan reports 53 instalments paid on a
// term that started 18 months ago. The three figures that do agree are the
// outstanding balance, the nominal rate and the instalment (insurance
// included). Project forward from those, one month at a time:
//
//   interest = balance × rate / 12 / 100
//   capital  = (monthly_payment − insurance) − interest
//   balance  = balance − capital
//
// A loan Konto only estimated (source = 'estimated', or an instalment that is
// just balance / duration with the interest left out) is not projected. That
// instalment runs about 14% under the real one and a schedule built from it
// pays the loan off years late.

export const MAX_SCHEDULE_MONTHS = 600;
export const DEBT_SERVICE_RATIO = 0.35;
export const CAPACITY_TERM_YEARS = 25;
export const CAPACITY_TERM_MONTHS = CAPACITY_TERM_YEARS * 12;
/** Used only when market_rates has no long-term quote. The response says so. */
export const CAPACITY_RATE_ASSUMPTION = 3.3;

export const LOAN_LEARN_TOPICS = [
  'outstanding',
  'schedule',
  'insurance',
  'capacity',
  'nominal_rate',
  'early_repayment',
] as const;

export type ScheduleStatus =
  | 'projected'
  | 'estimated'
  | 'missing_terms'
  | 'non_amortizing'
  | 'too_long'
  | 'paid_off';

export interface ScheduleInput {
  /** Capital still owed, in euros, positive. */
  balance: number;
  /** Nominal annual rate in percent. 2.6 means 2.6%. Null when unknown. */
  annualRatePct: number | null;
  /** Monthly instalment, insurance included. Null when unknown. */
  payment: number | null;
  insurance?: number | null;
  source?: string | null;
  /**
   * Stored duration. Used only to recognise an instalment Konto invented as
   * balance / duration. Never walked as a term.
   */
  durationMonths?: number | null;
  /** Original principal, when someone recorded it. Not inferred from the balance. */
  principal?: number | null;
  /**
   * Term the user typed, in months. Consulted only for a manual loan that has
   * no instalment yet, to derive the level payment. Never a provider count.
   */
  termMonths?: number | null;
  /** ISO date (YYYY-MM-DD). Used to count elapsed months, and only kept when that walk lands on the live balance. */
  startDate?: string | null;
  fees?: number | null;
  asOf?: Date;
}

export interface ScheduleRow {
  date: string;
  capital: number;
  interest: number;
  insurance: number;
  payment: number;
  remaining: number;
}

export interface LoanSchedule {
  status: ScheduleStatus;
  /** Instalment used, insurance included. Null when the loan is not projected. */
  payment: number | null;
  paymentDerived: boolean;
  monthsLeft: number | null;
  payoffDate: string | null;
  /** Null when the start date does not reproduce the live balance. */
  monthsPaid: number | null;
  interestRemaining: number | null;
  insuranceRemaining: number | null;
  interestPaid: number | null;
  insurancePaid: number | null;
  /** Capital still owed plus the interest and insurance still to come. */
  remainingToRepay: number | null;
  /** Full cost of the loan. Null when the past interest cannot be reconstructed. */
  loanCost: number | null;
  interestTotal: number | null;
  insuranceTotal: number | null;
  next: { capital: number; interest: number; insurance: number } | null;
  yearly: { year: number; remaining: number }[];
  rows: ScheduleRow[];
}

export interface ScheduleSummary {
  status: ScheduleStatus;
  months_left: number | null;
  months_paid: number | null;
  payoff_date: string | null;
  payment_derived: boolean;
  interest_remaining: number | null;
  insurance_remaining: number | null;
  interest_paid: number | null;
  insurance_paid: number | null;
  remaining_to_repay: number | null;
  loan_cost: number | null;
  interest_total: number | null;
  insurance_total: number | null;
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function toCents(amount: number): number {
  return Math.round(amount * 100);
}

function fromCents(cents: number): number {
  return cents / 100;
}

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function addMonthsUTC(date: Date, months: number): Date {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + months;
  const day = date.getUTCDate();
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(day, last)));
}

/** Whole months from an ISO date to `asOf`. The start month itself does not count. */
export function elapsedMonths(startDate: string | null | undefined, asOf: Date): number | null {
  if (!startDate) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(startDate.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  let months = (asOf.getUTCFullYear() - year) * 12 + (asOf.getUTCMonth() + 1 - month);
  if (asOf.getUTCDate() < day) months -= 1;
  if (!Number.isFinite(months)) return null;
  return Math.max(0, months);
}

/**
 * True when the instalment is one Konto made up, not one a bank or the user
 * stated. `source = 'estimated'` is the flag. The same invention also hides
 * in rows whose instalment equals balance / duration (interest simply left
 * out). A manual loan is exempt: the user typed the number, even at 0%.
 */
export function isInventedInstalment(input: {
  source?: string | null;
  balance: number;
  payment: number | null;
  durationMonths?: number | null;
}): boolean {
  const source = (input.source || '').toLowerCase();
  if (source === 'estimated') return true;
  if (source === 'manual') return false;
  const duration = Number(input.durationMonths || 0);
  const payment = Number(input.payment || 0);
  if (!(duration > 0 && payment > 0 && input.balance > 0)) return false;
  return Math.abs(payment - input.balance / duration) < 0.5;
}

/** Level capital-and-interest payment of a fixed-rate loan, rounded to the cent. */
export function annuityPayment(principal: number, annualRatePct: number, months: number): number | null {
  if (!(principal > 0) || !(months > 0) || months > MAX_SCHEDULE_MONTHS) return null;
  if (!Number.isFinite(annualRatePct) || annualRatePct < 0) return null;
  const r = annualRatePct / 100 / 12;
  const raw = r === 0 ? principal / months : (principal * r) / (1 - Math.pow(1 + r, -months));
  if (!Number.isFinite(raw) || raw <= 0) return null;
  return round2(raw);
}

/** Capital a level payment buys over `months` at a nominal annual rate. */
export function annuityPrincipal(payment: number, annualRatePct: number, months: number): number | null {
  if (!(payment > 0) || !(months > 0) || months > MAX_SCHEDULE_MONTHS) return null;
  if (!Number.isFinite(annualRatePct) || annualRatePct < 0) return null;
  const r = annualRatePct / 100 / 12;
  const raw = r === 0 ? payment * months : payment * (1 - Math.pow(1 + r, -months)) / r;
  if (!Number.isFinite(raw) || raw < 0) return null;
  return round2(raw);
}

function interestCents(balanceCents: number, annualRatePct: number): number {
  return Math.round(balanceCents * annualRatePct / 100 / 12);
}

/** One month of the schedule. Null when the instalment does not cover the interest. */
function stepMonth(
  balanceCents: number,
  annualRatePct: number,
  amortisingCents: number,
): { interest: number; capital: number } | null {
  if (balanceCents <= 0) return { interest: 0, capital: 0 };
  const interest = interestCents(balanceCents, annualRatePct);
  const room = amortisingCents - interest;
  if (room <= 0) return null;
  return { interest, capital: Math.min(room, balanceCents) };
}

function emptySchedule(status: ScheduleStatus, asOf: Date): LoanSchedule {
  const paidOff = status === 'paid_off';
  return {
    status,
    payment: null,
    paymentDerived: false,
    monthsLeft: paidOff ? 0 : null,
    payoffDate: paidOff ? isoDate(asOf) : null,
    monthsPaid: null,
    interestRemaining: null,
    insuranceRemaining: null,
    interestPaid: null,
    insurancePaid: null,
    remainingToRepay: paidOff ? 0 : null,
    loanCost: null,
    interestTotal: null,
    insuranceTotal: null,
    next: null,
    yearly: paidOff ? [{ year: asOf.getUTCFullYear(), remaining: 0 }] : [],
    rows: [],
  };
}

function yearlyRemaining(asOf: Date, openingCents: number, rows: ScheduleRow[]): { year: number; remaining: number }[] {
  const startYear = asOf.getUTCFullYear();
  const points = [{ year: startYear, remaining: fromCents(openingCents) }];
  if (rows.length === 0) return points;
  const lastYear = Number(rows[rows.length - 1].date.slice(0, 4));
  for (let year = startYear + 1; year <= lastYear + 1; year++) {
    const cutoff = `${year}-01-01`;
    let remaining = fromCents(openingCents);
    for (const row of rows) {
      if (row.date < cutoff) remaining = row.remaining;
      else break;
    }
    points.push({ year, remaining });
  }
  return points;
}

export function buildLoanSchedule(input: ScheduleInput): LoanSchedule {
  const asOf = input.asOf ?? new Date();
  const balance = Number(input.balance);
  if (!Number.isFinite(balance) || balance <= 0) return emptySchedule('paid_off', asOf);

  const balanceCents = toCents(balance);
  const insuranceCents = Math.max(0, toCents(Number(input.insurance) || 0));
  const rate = input.annualRatePct == null ? null : Number(input.annualRatePct);

  if (isInventedInstalment({
    source: input.source,
    balance,
    payment: input.payment,
    durationMonths: input.durationMonths,
  })) {
    return emptySchedule('estimated', asOf);
  }

  const source = (input.source || '').toLowerCase();
  let paymentCents = input.payment != null && Number(input.payment) > 0 ? toCents(Number(input.payment)) : null;
  let paymentDerived = false;
  const term = input.termMonths == null ? null : Number(input.termMonths);
  if (paymentCents == null && source === 'manual' && rate != null && term != null && term > 0) {
    const base = input.principal != null && Number(input.principal) > 0 ? Number(input.principal) : balance;
    const annuity = annuityPayment(base, rate, term);
    if (annuity != null) {
      paymentCents = toCents(annuity) + insuranceCents;
      paymentDerived = true;
    }
  }

  if (paymentCents == null || rate == null || !Number.isFinite(rate) || rate < 0) {
    return emptySchedule('missing_terms', asOf);
  }

  const amortisingCents = paymentCents - insuranceCents;
  if (amortisingCents <= 0 || stepMonth(balanceCents, rate, amortisingCents) == null) {
    return emptySchedule('non_amortizing', asOf);
  }

  const rows: ScheduleRow[] = [];
  let cursor = asOf;
  let owed = balanceCents;
  let interestSum = 0;
  let insuranceSum = 0;
  for (let m = 0; m < MAX_SCHEDULE_MONTHS && owed > 0; m++) {
    const step = stepMonth(owed, rate, amortisingCents);
    if (!step || step.capital <= 0) break;
    owed -= step.capital;
    interestSum += step.interest;
    insuranceSum += insuranceCents;
    cursor = addMonthsUTC(cursor, 1);
    rows.push({
      date: isoDate(cursor),
      capital: fromCents(step.capital),
      interest: fromCents(step.interest),
      insurance: fromCents(insuranceCents),
      payment: fromCents(step.capital + step.interest + insuranceCents),
      remaining: fromCents(owed),
    });
  }

  if (owed > 0) return emptySchedule('too_long', asOf);

  const history = reconstructPaid({
    principal: input.principal ?? null,
    rate,
    amortisingCents,
    insuranceCents,
    balanceCents,
    startDate: input.startDate ?? null,
    asOf,
  });

  const feesCents = Math.max(0, toCents(Number(input.fees) || 0));
  const interestRemaining = fromCents(interestSum);
  const insuranceRemaining = fromCents(insuranceSum);
  const interestPaid = history ? fromCents(history.interest) : null;
  const insurancePaid = history ? fromCents(history.insurance) : null;
  const principalCents = input.principal != null && Number(input.principal) > 0 ? toCents(Number(input.principal)) : null;
  const interestTotal = interestPaid != null ? round2(interestPaid + interestRemaining) : null;
  const insuranceTotal = insurancePaid != null ? round2(insurancePaid + insuranceRemaining) : null;
  const loanCost = principalCents != null && interestPaid != null && insurancePaid != null
    ? fromCents(principalCents + history!.interest + interestSum + history!.insurance + insuranceSum + feesCents)
    : null;

  return {
    status: 'projected',
    payment: fromCents(paymentCents),
    paymentDerived,
    monthsLeft: rows.length,
    payoffDate: rows.length ? rows[rows.length - 1].date : isoDate(asOf),
    monthsPaid: history ? history.months : null,
    interestRemaining,
    insuranceRemaining,
    interestPaid,
    insurancePaid,
    remainingToRepay: fromCents(balanceCents + interestSum + insuranceSum),
    loanCost,
    interestTotal,
    insuranceTotal,
    next: rows.length
      ? { capital: rows[0].capital, interest: rows[0].interest, insurance: rows[0].insurance }
      : null,
    yearly: yearlyRemaining(asOf, balanceCents, rows),
    rows,
  };
}

function reconstructPaid(args: {
  principal: number | null;
  rate: number;
  amortisingCents: number;
  insuranceCents: number;
  balanceCents: number;
  startDate: string | null;
  asOf: Date;
}): { months: number; interest: number; insurance: number } | null {
  if (args.principal == null || !(Number(args.principal) > 0)) return null;
  const principalCents = toCents(Number(args.principal));
  const elapsed = elapsedMonths(args.startDate, args.asOf);
  if (elapsed == null || elapsed > MAX_SCHEDULE_MONTHS) return null;

  let owed = principalCents;
  let interest = 0;
  let insurance = 0;
  for (let m = 0; m < elapsed && owed > 0; m++) {
    const step = stepMonth(owed, args.rate, args.amortisingCents);
    if (!step || step.capital <= 0) return null;
    owed -= step.capital;
    interest += step.interest;
    insurance += args.insuranceCents;
  }
  // One instalment of slack: the day-of-month boundary can move the count by one.
  const tolerance = Math.max(100, args.amortisingCents);
  if (Math.abs(owed - args.balanceCents) > tolerance) return null;
  return { months: elapsed, interest, insurance };
}

export function scheduleSummary(schedule: LoanSchedule): ScheduleSummary {
  return {
    status: schedule.status,
    months_left: schedule.monthsLeft,
    months_paid: schedule.monthsPaid,
    payoff_date: schedule.payoffDate,
    payment_derived: schedule.paymentDerived,
    interest_remaining: schedule.interestRemaining,
    insurance_remaining: schedule.insuranceRemaining,
    interest_paid: schedule.interestPaid,
    insurance_paid: schedule.insurancePaid,
    remaining_to_repay: schedule.remainingToRepay,
    loan_cost: schedule.loanCost,
    interest_total: schedule.interestTotal,
    insurance_total: schedule.insuranceTotal,
  };
}

export interface LoanTotals {
  loan_cost: number | null;
  capital_total: number | null;
  interest_insurance_total: number | null;
  interest_total: number | null;
  insurance_total: number | null;
  fees_total: number;
  repaid_total: number | null;
  repaid_capital: number | null;
  repaid_interest: number | null;
  repaid_insurance: number | null;
  remaining_total: number;
  remaining_to_repay: number | null;
  remaining_pct: number | null;
}

/** Portfolio and detail totals. Past interest stays null when the start date does not fit the balance. */
export function loanTotals(
  schedule: LoanSchedule,
  principal: number | null,
  remaining: number,
  repaidPct: number | null,
  fees: number,
): LoanTotals {
  const repaidCapital = principal != null && Number.isFinite(principal)
    ? round2(Math.max(0, principal - remaining))
    : null;
  const repaidInterest = schedule.interestPaid;
  const repaidInsurance = schedule.insurancePaid;
  const repaidTotal = repaidCapital != null && repaidInterest != null && repaidInsurance != null
    ? round2(repaidCapital + repaidInterest + repaidInsurance)
    : null;
  return {
    loan_cost: schedule.loanCost,
    capital_total: principal != null && Number.isFinite(principal) ? round2(principal) : null,
    interest_insurance_total: schedule.interestTotal != null && schedule.insuranceTotal != null
      ? round2(schedule.interestTotal + schedule.insuranceTotal)
      : null,
    interest_total: schedule.interestTotal,
    insurance_total: schedule.insuranceTotal,
    fees_total: round2(Number(fees) || 0),
    repaid_total: repaidTotal,
    repaid_capital: repaidCapital,
    repaid_interest: repaidInterest,
    repaid_insurance: repaidInsurance,
    remaining_total: round2(remaining),
    remaining_to_repay: schedule.remainingToRepay,
    remaining_pct: repaidPct != null ? round2(100 - repaidPct) : null,
  };
}

/** Balance of each series at `year`, carrying the latest point at or before it. */
export function sumYearlyRemaining(series: { year: number; remaining: number }[][]): { year: number; remaining: number }[] {
  const years = new Set<number>();
  const sorted = series.map((points) => [...points].sort((a, b) => a.year - b.year));
  for (const points of sorted) for (const point of points) years.add(point.year);
  return [...years].sort((a, b) => a - b).map((year) => ({
    year,
    remaining: round2(sorted.reduce((sum, points) => sum + remainingAtYear(points, year), 0)),
  }));
}

function remainingAtYear(points: { year: number; remaining: number }[], year: number): number {
  if (points.length === 0) return 0;
  if (year < points[0].year) return points[0].remaining;
  let value = points[0].remaining;
  for (const point of points) {
    if (point.year <= year) value = point.remaining;
    else break;
  }
  return value;
}

export interface IncomeYear {
  year: number;
  annual: number;
  basis: 'net' | 'gross';
}

/** Latest year of income entries. Net when every row has it, otherwise gross, otherwise nothing. */
export function incomeFromRows(rows: { year?: unknown; net_annual?: unknown; gross_annual?: unknown }[]): IncomeYear | null {
  const parsed = rows
    .map((row) => ({
      year: Number(row.year),
      net: row.net_annual == null || row.net_annual === '' ? null : Number(row.net_annual),
      gross: row.gross_annual == null || row.gross_annual === '' ? null : Number(row.gross_annual),
    }))
    .filter((row) => Number.isFinite(row.year));
  if (parsed.length === 0) return null;
  const year = Math.max(...parsed.map((row) => row.year));
  const latest = parsed.filter((row) => row.year === year);
  const nets = latest.map((row) => row.net).filter((n): n is number => n != null && Number.isFinite(n));
  if (nets.length === latest.length && latest.length > 0) {
    const annual = round2(nets.reduce((sum, n) => sum + n, 0));
    if (annual > 0) return { year, annual, basis: 'net' };
  }
  const grosses = latest.map((row) => row.gross).filter((n): n is number => n != null && Number.isFinite(n));
  if (grosses.length === latest.length && latest.length > 0) {
    const annual = round2(grosses.reduce((sum, n) => sum + n, 0));
    if (annual > 0) return { year, annual, basis: 'gross' };
  }
  return null;
}

export interface BorrowingCapacity {
  /** Capital a new loan could still raise, in euros. 0 when the cap is already used up. */
  capacity: number;
  availableMonthly: number;
  maxMonthly: number;
  usedMonthly: number;
  annualIncome: number;
  incomeBasis: 'net' | 'gross';
  debtRatio: number;
  termMonths: number;
  referenceRatePct: number;
  overLimit: boolean;
}

/**
 * Capital still borrowable under the French 35% debt-service cap (HCSF).
 * The available monthly room is priced as a level payment over 25 years at
 * `referenceRatePct`, before the insurance of that new loan. Null when there
 * is no income to measure the cap against — a missing income is not zero.
 */
export function borrowingCapacity(input: {
  annualIncome: number | null;
  incomeBasis: 'net' | 'gross';
  usedMonthly: number;
  referenceRatePct: number;
  termMonths?: number;
}): BorrowingCapacity | null {
  if (input.annualIncome == null || !(input.annualIncome > 0)) return null;
  if (!Number.isFinite(input.referenceRatePct) || input.referenceRatePct < 0) return null;
  const termMonths = input.termMonths ?? CAPACITY_TERM_MONTHS;
  const maxMonthly = input.annualIncome / 12 * DEBT_SERVICE_RATIO;
  const used = Math.max(0, Number(input.usedMonthly) || 0);
  const availableMonthly = Math.max(0, maxMonthly - used);
  const capacity = availableMonthly <= 0.005
    ? 0
    : (annuityPrincipal(availableMonthly, input.referenceRatePct, termMonths) ?? 0);
  return {
    capacity,
    availableMonthly: round2(availableMonthly),
    maxMonthly: round2(maxMonthly),
    usedMonthly: round2(used),
    annualIncome: round2(input.annualIncome),
    incomeBasis: input.incomeBasis,
    debtRatio: DEBT_SERVICE_RATIO,
    termMonths,
    referenceRatePct: input.referenceRatePct,
    overLimit: used > maxMonthly + 0.005,
  };
}
