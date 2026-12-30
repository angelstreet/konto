import { dedupeTransactions } from './dedupe.js';
import type { InsertPasses } from './transactions/dedupe.types.js';
import { LOAN_REPAYMENT_RE } from './services/assetCashflow.js';
import { PROPERTY_COST_PATTERNS } from './propertyCostPatterns.js';

export interface PropertyRoiTxRow {
  id: number | string;
  bank_account_id: number;
  date: string;
  amount: number;
  label?: string | null;
  tx_hash?: string | null;
  [key: string]: any;
}

export interface RoiCostBucket {
  total: number;
  byMonth: Record<string, number>;
  matched: { label: any; amount: number; date: string }[];
}

export type RoiCostsByApartment = Record<number, RoiCostBucket & { loanRepaid: RoiCostBucket }>;

/**
 * Match debits to Smoobu apartments for GET /api/properties/roi.
 * Rows are deduplicated read-side first (Powens reconnect duplicates would
 * otherwise count twice), then matched against the property patterns. Mortgage
 * repayments are kept apart in loanRepaid so the ROI does not count them on
 * top of the linked loan schedule.
 */
export function matchPropertyRoiCosts(
  txRows: PropertyRoiTxRow[],
  apartments: { id: number }[],
  patterns: { apartmentId: number; patterns: string[] }[] = PROPERTY_COST_PATTERNS,
  passes?: InsertPasses,
): RoiCostsByApartment {
  const costsByApt: RoiCostsByApartment = {};
  for (const apt of apartments) {
    costsByApt[apt.id] = {
      total: 0,
      byMonth: {},
      matched: [],
      loanRepaid: { total: 0, byMonth: {}, matched: [] },
    };
  }

  const deduped = dedupeTransactions(txRows, passes);
  for (const tx of deduped) {
    const label = (tx.label || '').toLowerCase();
    for (const pattern of patterns) {
      if (pattern.patterns.some((p) => label.includes(p))) {
        const month = tx.date?.substring(0, 7);
        const amount = Math.abs(tx.amount);
        const bucket = costsByApt[pattern.apartmentId];
        if (!bucket) break;
        const entry = { label: tx.label, amount, date: tx.date.substring(0, 10) };
        if (LOAN_REPAYMENT_RE.test(tx.label || '')) {
          bucket.loanRepaid.total += amount;
          if (month) bucket.loanRepaid.byMonth[month] = (bucket.loanRepaid.byMonth[month] || 0) + amount;
          bucket.loanRepaid.matched.push(entry);
          break;
        }
        bucket.total += amount;
        if (month) bucket.byMonth[month] = (bucket.byMonth[month] || 0) + amount;
        bucket.matched.push(entry);
        break;
      }
    }
  }
  return costsByApt;
}
