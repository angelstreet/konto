/**
 * Pure helpers behind GET /api/assets/:id/cashflow.
 *
 * They are kept free of database access so the period math, the actual
 * cashflow totals and the ROI / cost-of-ownership formulas can be unit tested
 * on their own.
 */

export function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

export function round4(n: number): number {
  return Math.round((Number(n) || 0) * 10000) / 10000;
}

export interface ResolvedCashflowPeriod {
  key: string;
  from: string | null;
  to: string | null;
  /** Fixed number of months for the period, or null for `all` (derived from data). */
  months: number | null;
}

function isoDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/**
 * Parse a cashflow period selector: `12m`, `ytd`, `all` or `YYYY-MM`.
 * Returns null for an unrecognised value.
 */
export function resolveCashflowPeriod(
  raw: string | null | undefined,
  now: Date = new Date(),
): ResolvedCashflowPeriod | null {
  const p = String(raw || '12m').trim();
  const year = now.getUTCFullYear();
  const monthIndex = now.getUTCMonth();
  const today = isoDay(now);

  if (p === '12m') {
    // 12 calendar months ending with the current one.
    const start = new Date(Date.UTC(year, monthIndex - 11, 1));
    return { key: '12m', from: isoDay(start), to: today, months: 12 };
  }
  if (p === 'ytd') {
    return { key: 'ytd', from: `${year}-01-01`, to: today, months: monthIndex + 1 };
  }
  if (p === 'all') {
    return { key: 'all', from: null, to: null, months: null };
  }
  const ym = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(p);
  if (ym) {
    const y = Number(ym[1]);
    const m = Number(ym[2]);
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const mm = ym[2];
    return {
      key: `${ym[1]}-${mm}`,
      from: `${ym[1]}-${mm}-01`,
      to: `${ym[1]}-${mm}-${String(lastDay).padStart(2, '0')}`,
      months: 1,
    };
  }
  return null;
}

/**
 * Months spanned by an `all` period: from the earliest linked transaction's
 * month to the current month (inclusive), minimum 1. With no transaction we
 * report 12 so annualized figures equal the (zero) totals.
 */
export function monthsForAllPeriod(
  transactions: Array<{ date?: string | null }>,
  now: Date = new Date(),
): number {
  const dates = transactions
    .map((t) => String(t.date || '').slice(0, 10))
    .filter((d) => /^\d{4}-\d{2}/.test(d))
    .sort();
  if (dates.length === 0) return 12;
  const [y, m] = dates[0].slice(0, 7).split('-').map(Number);
  if (!Number.isFinite(y) || !Number.isFinite(m)) return 12;
  const nowY = now.getUTCFullYear();
  const nowM = now.getUTCMonth() + 1;
  return Math.max(1, (nowY - y) * 12 + (nowM - m) + 1);
}

export interface TransactionTotals {
  income: number;
  outcome: number;
  net_cashflow: number;
  count: number;
}

/** Positive amounts are income; negative amounts are outcome (as a positive total). */
export function summarizeTransactions(transactions: Array<{ amount: number | string }>): TransactionTotals {
  let income = 0;
  let outcome = 0;
  for (const tx of transactions) {
    const amount = Number(tx.amount) || 0;
    if (amount >= 0) income += amount;
    else outcome += Math.abs(amount);
  }
  income = round2(income);
  outcome = round2(outcome);
  return {
    income,
    outcome,
    net_cashflow: round2(income - outcome),
    count: transactions.length,
  };
}

export function annualize(amount: number, months: number): number {
  if (!Number.isFinite(months) || months <= 0) return round2(amount);
  return round2((Number(amount) || 0) * 12 / months);
}

export function monthlyAverage(amount: number, months: number): number {
  if (!Number.isFinite(months) || months <= 0) return round2(amount);
  return round2((Number(amount) || 0) / months);
}

export interface RoiInput {
  type?: string | null;
  current_value?: number | null;
  purchase_price?: number | null;
  notary_fees?: number | null;
  travaux?: number | null;
  annualizedNetCashflow: number;
}

export interface RoiResult {
  applicable: boolean;
  basis: number | null;
  basis_source: 'current_value' | 'acquisition_cost' | null;
  ratio: number | null;
  percent: number | null;
}

export function acquisitionCost(asset: Pick<RoiInput, 'purchase_price' | 'notary_fees' | 'travaux'>): number {
  const price = Number(asset.purchase_price) || 0;
  if (price <= 0) return 0;
  return price + (Number(asset.notary_fees) || 0) + (Number(asset.travaux) || 0);
}

/**
 * Actual ROI / yield: annualized net cashflow divided by current value,
 * falling back to acquisition cost (purchase_price + notary_fees + travaux).
 * Reported for real estate; vehicles and other assets expose cost of ownership
 * instead (`applicable: false`, but basis is still returned for reference).
 */
export function computeRoi(input: RoiInput): RoiResult {
  const currentValue = Number(input.current_value) || 0;
  const acq = acquisitionCost(input);
  let basis: number | null = null;
  let basisSource: 'current_value' | 'acquisition_cost' | null = null;
  if (currentValue > 0) {
    basis = currentValue;
    basisSource = 'current_value';
  } else if (acq > 0) {
    basis = acq;
    basisSource = 'acquisition_cost';
  }
  const applicable = input.type === 'real_estate' && basis != null && basis > 0;
  const ratio = applicable && basis ? input.annualizedNetCashflow / basis : null;
  return {
    applicable,
    basis,
    basis_source: basisSource,
    ratio: ratio != null ? round4(ratio) : null,
    percent: ratio != null ? round2(ratio * 100) : null,
  };
}

export interface CostOfOwnership {
  total_outcome: number;
  total_income: number;
  net_cost_of_ownership: number;
  annualized_outcome: number;
  annualized_income: number;
  annualized_net_cost_of_ownership: number;
}

/** For vehicles (and other non-income assets): what owning it actually cost. */
export function computeCostOfOwnership(
  totals: TransactionTotals,
  annualizedTotals: TransactionTotals,
): CostOfOwnership {
  return {
    total_outcome: totals.outcome,
    total_income: totals.income,
    net_cost_of_ownership: round2(totals.outcome - totals.income),
    annualized_outcome: annualizedTotals.outcome,
    annualized_income: annualizedTotals.income,
    annualized_net_cost_of_ownership: round2(annualizedTotals.outcome - annualizedTotals.income),
  };
}

// Matches loan-repayment direct debits, including abbreviated bank wording
// such as "ECH PRET CAP+IN ..." / "ECH. PRET ..." and accented spellings.
export const LOAN_REPAYMENT_RE = /(?<![a-z0-9])(?:(?:[ée]ch[ée]ance|ech\.?)\s*(?:de\s*)?pr[eê]t|remboursement\s*(?:de\s*)?pr[eê]t|[ée]ch[ée]ance\s+cr[ée]dit)\b/i;

/** True when a transaction is the bank trace of the asset's mortgage instalment. */
export function isMortgageTransaction(
  tx: { bank_account_id?: number | string | null; label?: string | null; category?: string | null },
  linkedLoanAccountId?: number | string | null,
): boolean {
  if (linkedLoanAccountId != null && Number(tx.bank_account_id) === Number(linkedLoanAccountId)) return true;
  if (tx.category === 'prêt' || tx.category === 'assurance emprunteur') return true;
  return LOAN_REPAYMENT_RE.test(String(tx.label || ''));
}

/** Monthly equivalent of a manual cost/revenue line. One-time lines are excluded. */
export function manualMonthlyAmount(amount: number, frequency: string): number {
  const value = Number(amount) || 0;
  if (frequency === 'yearly') return value / 12;
  if (frequency === 'one_time') return 0;
  return value;
}
