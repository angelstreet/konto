/**
 * Pure portfolio-level cashflow aggregation behind
 * GET /api/assets/cashflow/summary.
 *
 * Kept free of database access so the Personal/Pro partition, the loan vs
 * other outflow split, period months and portfolio ROI can be unit tested.
 */
import {
  round2,
  round4,
  monthsForAllPeriod,
  annualize,
  computeRoi,
  isMortgageTransaction,
  type ResolvedCashflowPeriod,
} from './assetCashflow.js';

export type UsageScope = 'personal' | 'professional';

export interface SummaryAsset {
  id: number | string;
  type?: string | null;
  name?: string | null;
  usage?: string | null;
  company_id?: number | string | null;
  current_value?: number | string | null;
  purchase_price?: number | string | null;
  notary_fees?: number | string | null;
  travaux?: number | string | null;
  linked_loan_account_id?: number | string | null;
}

export interface SummaryTransaction {
  id?: number | string | null;
  asset_id?: number | string | null;
  amount: number | string;
  date?: string | null;
  label?: string | null;
  category?: string | null;
  bank_account_id?: number | string | null;
}

/**
 * Per-asset share of a booking-matched bank credit (booking_transaction_links).
 * When a transaction has allocations, the sum of its allocations equals the
 * credit amount: the summary counts each allocation once instead of the raw
 * transaction row, so mixed-property payouts are split without double counting.
 */
export interface SummaryBookingAllocation {
  transaction_id: number | string;
  asset_id: number | string;
  amount: number | string;
  date?: string | null;
  label?: string | null;
  category?: string | null;
  bank_account_id?: number | string | null;
}

export interface SummaryAssetLine {
  id: number;
  name: string;
  usage_scope: UsageScope;
  actual_inflows: number;
  loan_outflows: number;
  other_outflows: number;
  net_cashflow: number;
}

export interface LinkedMortgagePayments {
  monthly_total: number;
  period_estimate: number;
  annualized_total: number;
  loan_count: number;
}

export interface SummaryBucket {
  asset_count: number;
  total_valuation: number;
  actual_inflows: number;
  loan_outflows: number;
  other_outflows: number;
  total_outflows: number;
  net_cashflow: number;
  annualized_net_cashflow: number;
  actual_roi: number | null;
  actual_roi_pct: number | null;
  linked_mortgage_payments: LinkedMortgagePayments;
  assets: SummaryAssetLine[];
}

export interface SummaryResult {
  personal: SummaryBucket;
  professional: SummaryBucket;
  all: SummaryBucket;
  months: number;
}

/**
 * Same Personal/Pro rule as GET /api/assets:
 *   personal:     (usage = 'personal' OR usage IS NULL) AND company_id IS NULL
 *   professional: usage = 'professional' OR company_id IS NOT NULL
 * Any asset not matching professional is personal, so the two buckets partition
 * the asset list and personal + professional == all.
 */
export function assetUsageScope(asset: Pick<SummaryAsset, 'usage' | 'company_id'>): UsageScope {
  if (asset.usage === 'professional' || asset.company_id != null) return 'professional';
  return 'personal';
}

export function assetValuation(asset: Pick<SummaryAsset, 'current_value' | 'purchase_price'>): number {
  return Number(asset.current_value) || Number(asset.purchase_price) || 0;
}

function emptyBucket(): SummaryBucket {
  return {
    asset_count: 0,
    total_valuation: 0,
    actual_inflows: 0,
    loan_outflows: 0,
    other_outflows: 0,
    total_outflows: 0,
    net_cashflow: 0,
    annualized_net_cashflow: 0,
    actual_roi: null,
    actual_roi_pct: null,
    linked_mortgage_payments: {
      monthly_total: 0,
      period_estimate: 0,
      annualized_total: 0,
      loan_count: 0,
    },
    assets: [],
  };
}

function normalizeLoans(
  loansByAccount: Map<number, number> | Record<string, number> | undefined,
): Map<number, number> {
  const out = new Map<number, number>();
  if (!loansByAccount) return out;
  if (loansByAccount instanceof Map) {
    for (const [k, v] of loansByAccount) out.set(Number(k), Number(v) || 0);
  } else {
    for (const [k, v] of Object.entries(loansByAccount)) out.set(Number(k), Number(v) || 0);
  }
  return out;
}

function buildBucket(
  assets: SummaryAsset[],
  bucketTransactions: SummaryTransaction[],
  loansByAccount: Map<number, number>,
  months: number,
): SummaryBucket {
  if (assets.length === 0) return emptyBucket();

  const assetById = new Map<number, SummaryAsset>();
  for (const a of assets) assetById.set(Number(a.id), a);

  // Per-asset totals, with loan vs other outflow split.
  const perAsset = new Map<number, {
    inflows: number; loanOut: number; otherOut: number; txCount: number;
  }>();
  for (const a of assets) {
    perAsset.set(Number(a.id), { inflows: 0, loanOut: 0, otherOut: 0, txCount: 0 });
  }
  for (const tx of bucketTransactions) {
    const assetId = tx.asset_id != null ? Number(tx.asset_id) : null;
    if (assetId == null) continue;
    const asset = assetById.get(assetId);
    if (!asset) continue;
    const entry = perAsset.get(assetId)!;
    entry.txCount += 1;
    const amount = Number(tx.amount) || 0;
    if (amount >= 0) {
      entry.inflows += amount;
    } else if (isMortgageTransaction(tx, asset.linked_loan_account_id)) {
      entry.loanOut += Math.abs(amount);
    } else {
      entry.otherOut += Math.abs(amount);
    }
  }

  let totalValuation = 0;
  let inflows = 0;
  let loanOutflows = 0;
  let otherOutflows = 0;
  let annualizedNetSum = 0;
  let roiBasisSum = 0;
  const linkedLoanIds = new Set<number>();

  const lines: SummaryAssetLine[] = assets.map((a) => {
    const id = Number(a.id);
    const e = perAsset.get(id)!;
    const scope = assetUsageScope(a);
    const assetInflows = round2(e.inflows);
    const assetLoanOut = round2(e.loanOut);
    const assetOtherOut = round2(e.otherOut);
    const assetNetRaw = e.inflows - e.loanOut - e.otherOut;

    totalValuation += assetValuation(a);
    inflows += e.inflows;
    loanOutflows += e.loanOut;
    otherOutflows += e.otherOut;

    if (a.type === 'real_estate') {
      annualizedNetSum += annualize(assetNetRaw, months);
      const roi = computeRoi({
        type: a.type,
        current_value: a.current_value != null ? Number(a.current_value) : null,
        purchase_price: a.purchase_price != null ? Number(a.purchase_price) : null,
        notary_fees: a.notary_fees != null ? Number(a.notary_fees) : null,
        travaux: a.travaux != null ? Number(a.travaux) : null,
        annualizedNetCashflow: annualize(assetNetRaw, months),
      });
      if (roi.basis != null && roi.basis > 0) roiBasisSum += roi.basis;
    }

    if (a.linked_loan_account_id != null) {
      const loanId = Number(a.linked_loan_account_id);
      if (loansByAccount.has(loanId)) linkedLoanIds.add(loanId);
    }

    return {
      id,
      name: String(a.name || ''),
      usage_scope: scope,
      actual_inflows: assetInflows,
      loan_outflows: assetLoanOut,
      other_outflows: assetOtherOut,
      net_cashflow: round2(assetNetRaw),
    };
  });

  const totalOutflowsRaw = loanOutflows + otherOutflows;
  const netRaw = inflows - totalOutflowsRaw;

  let monthlyMortgage = 0;
  for (const loanId of linkedLoanIds) monthlyMortgage += loansByAccount.get(loanId) || 0;

  const roiBasis = roiBasisSum;
  const roiRatio = roiBasis > 0 ? annualizedNetSum / roiBasis : null;

  return {
    asset_count: assets.length,
    total_valuation: round2(totalValuation),
    actual_inflows: round2(inflows),
    loan_outflows: round2(loanOutflows),
    other_outflows: round2(otherOutflows),
    total_outflows: round2(totalOutflowsRaw),
    net_cashflow: round2(netRaw),
    annualized_net_cashflow: annualize(netRaw, months),
    actual_roi: roiRatio != null ? round4(roiRatio) : null,
    actual_roi_pct: roiRatio != null ? round2(roiRatio * 100) : null,
    linked_mortgage_payments: {
      monthly_total: round2(monthlyMortgage),
      period_estimate: round2(monthlyMortgage * months),
      annualized_total: round2(monthlyMortgage * 12),
      loan_count: linkedLoanIds.size,
    },
    assets: lines,
  };
}

export function buildAssetCashflowSummary(input: {
  assets: SummaryAsset[];
  transactions: SummaryTransaction[];
  bookingAllocations?: SummaryBookingAllocation[];
  loansByAccount?: Map<number, number> | Record<string, number>;
  period: ResolvedCashflowPeriod;
  now?: Date;
}): SummaryResult {
  const { assets, transactions, period } = input;
  const now = input.now || new Date();
  const loans = normalizeLoans(input.loansByAccount);
  const inPeriodDate = (date: string | null | undefined): boolean => {
    const day = String(date || '').slice(0, 10);
    if (period.from && day < period.from) return false;
    if (period.to && day > period.to) return false;
    return true;
  };

  const assetIds = new Set(assets.map((a) => Number(a.id)));
  const allocations = input.bookingAllocations || [];
  const allocatedTxIds = new Set(allocations.map((a) => String(a.transaction_id)));
  const allocationTransactions: SummaryTransaction[] = allocations
    .filter((a) => assetIds.has(Number(a.asset_id)) && inPeriodDate(a.date))
    .map((a) => ({
      id: `alloc:${a.transaction_id}:${a.asset_id}`,
      asset_id: Number(a.asset_id),
      amount: Number(a.amount) || 0,
      date: a.date ?? null,
      label: a.label ?? null,
      category: a.category ?? null,
      bank_account_id: a.bank_account_id ?? null,
    }));

  // Only transactions resolved to an asset in scope; a transaction carrying
  // booking allocations is represented by those allocations instead (so a
  // mixed-property credit is never counted twice).
  const linked = [
    ...transactions.filter((tx) => {
      if (tx.id != null && allocatedTxIds.has(String(tx.id))) return false;
      if (!inPeriodDate(tx.date)) return false;
      return tx.asset_id != null && assetIds.has(Number(tx.asset_id));
    }),
    ...allocationTransactions,
  ];

  const personalAssets = assets.filter((a) => assetUsageScope(a) === 'personal');
  const professionalAssets = assets.filter((a) => assetUsageScope(a) === 'professional');

  const personalIds = new Set(personalAssets.map((a) => Number(a.id)));
  const professionalIds = new Set(professionalAssets.map((a) => Number(a.id)));

  const personalTx = linked.filter((tx) => personalIds.has(Number(tx.asset_id)));
  const professionalTx = linked.filter((tx) => professionalIds.has(Number(tx.asset_id)));

  const personalMonths = period.months ?? monthsForAllPeriod(personalTx, now);
  const professionalMonths = period.months ?? monthsForAllPeriod(professionalTx, now);
  const allMonths = period.months ?? monthsForAllPeriod(linked, now);

  return {
    personal: buildBucket(personalAssets, personalTx, loans, personalMonths),
    professional: buildBucket(professionalAssets, professionalTx, loans, professionalMonths),
    all: buildBucket(assets, linked, loans, allMonths),
    months: allMonths,
  };
}
