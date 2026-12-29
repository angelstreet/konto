// Defensive normalisers for API payloads consumed by detail pages.
// They never throw: partial or malformed responses become a complete, safe shape
// (or null when the payload is not even an object) so UI code can render.

const num = (v: any, fallback = 0): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

const isRecord = (v: any): v is Record<string, any> =>
  v != null && typeof v === 'object' && !Array.isArray(v);

export function normalizeCashflowResponse(raw: any): any | null {
  if (!isRecord(raw)) return null;
  const actualRaw = isRecord(raw.actual) ? raw.actual : {};
  const breakdownRaw = isRecord(raw.breakdown) ? raw.breakdown : {};
  const byCategory = Array.isArray(actualRaw.by_category)
    ? actualRaw.by_category
    : Array.isArray(breakdownRaw.by_category)
      ? breakdownRaw.by_category
      : [];
  const byRecurring = Array.isArray(actualRaw.by_recurring)
    ? actualRaw.by_recurring
    : Array.isArray(breakdownRaw.by_recurring)
      ? breakdownRaw.by_recurring
      : [];
  const monthlyRaw = isRecord(raw.monthly) ? raw.monthly : {};
  const annualizedRaw = isRecord(raw.annualized) ? raw.annualized : {};
  const roiRaw = isRecord(raw.roi) ? raw.roi : {};
  const costRaw = isRecord(raw.cost_of_ownership) ? raw.cost_of_ownership : {};
  const manualRaw = isRecord(raw.manual) ? raw.manual : {};
  const loanRaw = isRecord(raw.loan) ? raw.loan : {};
  const bookingRaw = isRecord(raw.booking_match) ? raw.booking_match : {};

  const income = num(actualRaw.income, num(raw.actual_income, num(raw.income)));
  const outcome = num(actualRaw.outcome, num(raw.actual_outcome, num(raw.outcome)));
  const net = num(actualRaw.net_cashflow, num(raw.net_cashflow, income - outcome));
  const monthlyIncome = num(actualRaw.monthly_income, num(monthlyRaw.income));
  const monthlyOutcome = num(actualRaw.monthly_outcome, num(monthlyRaw.outcome));
  const monthlyNet = num(actualRaw.monthly_net_cashflow, num(monthlyRaw.net_cashflow, monthlyIncome - monthlyOutcome));
  const annualizedIncome = num(actualRaw.annualized_income, num(annualizedRaw.income));
  const annualizedOutcome = num(actualRaw.annualized_outcome, num(annualizedRaw.outcome));
  const annualizedNet = num(actualRaw.annualized_net_cashflow, num(annualizedRaw.net_cashflow, annualizedIncome - annualizedOutcome));

  const actual = {
    ...actualRaw,
    income,
    outcome,
    net_cashflow: net,
    monthly_income: monthlyIncome,
    monthly_outcome: monthlyOutcome,
    monthly_net_cashflow: monthlyNet,
    annualized_income: annualizedIncome,
    annualized_outcome: annualizedOutcome,
    annualized_net_cashflow: annualizedNet,
    transaction_count: num(actualRaw.transaction_count, Array.isArray(raw.transactions) ? raw.transactions.length : 0),
    actual_roi: actualRaw.actual_roi ?? null,
    actual_roi_percent: actualRaw.actual_roi_percent ?? null,
    by_category: byCategory,
    by_recurring: byRecurring,
  };

  const applicable = !!roiRaw.applicable;
  const roi = {
    ...roiRaw,
    applicable,
    basis: num(roiRaw.basis),
    basis_source: roiRaw.basis_source ?? null,
    ratio: roiRaw.ratio != null ? num(roiRaw.ratio) : null,
    percent: num(roiRaw.percent),
  };

  const cost_of_ownership = {
    ...costRaw,
    total_outcome: num(costRaw.total_outcome, outcome),
    total_income: num(costRaw.total_income, income),
    net_cost_of_ownership: num(costRaw.net_cost_of_ownership, outcome - income),
    annualized_outcome: num(costRaw.annualized_outcome, annualizedOutcome),
    annualized_income: num(costRaw.annualized_income, annualizedIncome),
    annualized_net_cost_of_ownership: num(costRaw.annualized_net_cost_of_ownership, annualizedOutcome - annualizedIncome),
  };

  const manual = {
    ...manualRaw,
    included_in_actual_totals: false,
    costs: Array.isArray(manualRaw.costs) ? manualRaw.costs : [],
    revenues: Array.isArray(manualRaw.revenues) ? manualRaw.revenues : [],
    monthly_rent: num(manualRaw.monthly_rent),
    monthly_costs: num(manualRaw.monthly_costs),
    monthly_revenues: num(manualRaw.monthly_revenues),
    monthly_net: num(manualRaw.monthly_net),
    annual_costs: num(manualRaw.annual_costs),
    annual_revenues: num(manualRaw.annual_revenues),
    annual_net: num(manualRaw.annual_net),
  };

  const loan = {
    ...loanRaw,
    linked: !!loanRaw.linked,
    included_in_actual_totals: false,
    mortgage_transaction_count: num(loanRaw.mortgage_transaction_count),
    mortgage_transactions_total: num(loanRaw.mortgage_transactions_total),
    overlaps_linked_mortgage_transactions: !!loanRaw.overlaps_linked_mortgage_transactions,
    monthly_payment: num(loanRaw.monthly_payment),
    insurance_monthly: num(loanRaw.insurance_monthly),
    monthly_total: num(loanRaw.monthly_total),
    annualized_total: num(loanRaw.annualized_total),
  };

  return {
    ...raw,
    asset: raw.asset ?? null,
    actual,
    monthly: { income: monthlyIncome, outcome: monthlyOutcome, net_cashflow: monthlyNet },
    annualized: { income: annualizedIncome, outcome: annualizedOutcome, net_cashflow: annualizedNet },
    roi,
    cost_of_ownership,
    breakdown: { by_category: byCategory, by_recurring: byRecurring },
    recurring: Array.isArray(raw.recurring) ? raw.recurring : [],
    transactions: Array.isArray(raw.transactions) ? raw.transactions : [],
    manual,
    loan,
    booking_match: {
      matched_bookings: num(bookingRaw.matched_bookings),
      total_bookings: num(bookingRaw.total_bookings),
      last_run_at: bookingRaw.last_run_at ?? null,
      last_error: bookingRaw.last_error ?? null,
      refreshing: !!bookingRaw.refreshing,
      stale: !!bookingRaw.stale,
    },
  };
}

export interface ArbitrageDefaultsLike {
  annual_rent: number;
  annual_cost: number;
  selling_costs: number;
  max_value: number;
}

export interface ArbitrageDataLike {
  property: {
    id: number; name: string; usage: string; property_type: string | null; surface: number | null;
    value: number; value_source: string; estimated_value: number | null;
    purchase_price: number; notary_fees: number; works: number;
    purchase_date: string | null; is_primary_residence: boolean;
  };
  loan: { account_id: number; name: string; balance: number; rate: number; payment: number; insurance: number; source: string; estimated: boolean; incomplete: boolean } | null;
  defaults: ArbitrageDefaultsLike;
  recorded: { annual_charges: number; annual_revenues: number; costs?: any[] };
  warnings: string[];
}

export function normalizeArbitrageResponse(raw: any): ArbitrageDataLike | null {
  if (!isRecord(raw) || !isRecord(raw.property)) return null;
  const propertyRaw = raw.property;
  const value = num(propertyRaw.value, num(propertyRaw.estimated_value));
  const purchasePrice = num(propertyRaw.purchase_price);
  const recordedRaw = isRecord(raw.recorded) ? raw.recorded : {};
  const defaultsRaw = isRecord(raw.defaults) ? raw.defaults : {};
  const annualRentFallback = num(recordedRaw.annual_revenues);
  const annualCostFallback = num(recordedRaw.annual_charges);
  const sellingCostsFallback = Math.round(value * 0.04);
  const maxValueFallback = purchasePrice > 0 ? Math.round(purchasePrice * 1.3) : 0;

  const defaults: ArbitrageDefaultsLike = {
    annual_rent: num(defaultsRaw.annual_rent, annualRentFallback),
    annual_cost: num(defaultsRaw.annual_cost, annualCostFallback),
    selling_costs: num(defaultsRaw.selling_costs, sellingCostsFallback),
    max_value: num(defaultsRaw.max_value, maxValueFallback),
  };

  let loan: ArbitrageDataLike['loan'] = null;
  if (isRecord(raw.loan)) {
    const l = raw.loan;
    loan = {
      account_id: num(l.account_id),
      name: String(l.name || ''),
      balance: num(l.balance),
      rate: num(l.rate),
      payment: num(l.payment),
      insurance: num(l.insurance),
      source: String(l.source || 'manual'),
      estimated: !!l.estimated,
      incomplete: !!l.incomplete,
    };
  }

  const normalizedUsage = String(propertyRaw.usage || 'principal');
  return {
    property: {
      id: num(propertyRaw.id),
      name: String(propertyRaw.name || ''),
      usage: normalizedUsage,
      property_type: propertyRaw.property_type ?? null,
      surface: propertyRaw.surface != null ? num(propertyRaw.surface) : null,
      value,
      value_source: String(propertyRaw.value_source || 'declared'),
      estimated_value: propertyRaw.estimated_value != null ? num(propertyRaw.estimated_value) : null,
      purchase_price: purchasePrice,
      notary_fees: num(propertyRaw.notary_fees),
      works: num(propertyRaw.works),
      purchase_date: propertyRaw.purchase_date ?? null,
      is_primary_residence: propertyRaw.is_primary_residence != null
        ? !!propertyRaw.is_primary_residence
        : normalizedUsage === 'principal',
    },
    loan,
    defaults,
    recorded: {
      annual_charges: num(recordedRaw.annual_charges, annualCostFallback),
      annual_revenues: num(recordedRaw.annual_revenues, annualRentFallback),
      costs: Array.isArray(recordedRaw.costs) ? recordedRaw.costs : [],
    },
    warnings: Array.isArray(raw.warnings) ? raw.warnings.filter((w: any) => typeof w === 'string') : [],
  };
}
