import type { ProviderId } from '../assistant/providers.js';

/** A number is one company, as in the scope filter of the other pages. */
export type InsightScope = 'personal' | 'pro' | 'all' | number;
export type Topic = 'net_worth' | 'spending' | 'rental' | 'portfolio' | 'unusual';
/** `none`: nothing to compare. `info`: a count rather than a change. */
export type Direction = 'up' | 'down' | 'stable' | 'none' | 'info';

/** Both ends included, YYYY-MM-DD. */
export interface Period { from: string; to: string }
export interface Periods { current: Period; previous: Period }

export interface AccountRow {
  id: number;
  type: string;
  usage: string | null;
  company_id: number | null;
  currency: string | null;
  provider: string | null;
  last_sync: string | null;
  sca_required: number | null;
  hidden: number | null;
}

export interface AssetRow {
  id: number;
  type: string;
  usage: string | null;
  company_id: number | null;
  property_usage: string | null;
}

export interface TxRow {
  id: number;
  bank_account_id: number;
  date: string;
  amount: number;
  label: string;
  category: string;
  asset_id?: number | null;
}

export interface SnapshotRow { date: string; kind: string; ref_id: number; value: number }

export interface Metric {
  current: number;
  previous: number;
  change: number;
  /** Null when there is nothing to divide by. */
  percent: number | null;
  direction: 'up' | 'down' | 'stable';
}

export interface UnusualExpense {
  transaction_id: number;
  date: string;
  amount: number;
  category: string;
  label: string;
  /** Median expense of the category over the previous months. */
  usual: number;
}

export interface Warnings { stale_accounts: number; unmatched_bookings: number }

/** A metric is null when Konto does not hold enough to compare. */
export interface Figures {
  net_worth: Metric | null;
  spending: Metric | null;
  rental: Metric | null;
  portfolio: Metric | null;
  unusual: UnusualExpense[];
  warnings: Warnings;
}

export interface Statement { id: Topic; direction: Direction; placeholders: string[] }
/** Text keeps its {{placeholders}}; the app fills them in from the figures. */
export interface InsightLine { id: Topic; direction: Direction; text: string }

export interface TokenUsage { input: number | null; output: number | null; total: number | null }

export type TextSource = 'ai' | 'template';

export interface Wording {
  lines: InsightLine[];
  source: TextSource;
  /** Why the templates were used: a provider error code, `rejected`, `timeout` or `no_data`. */
  fallback_reason: string | null;
  duration_ms: number | null;
  usage: TokenUsage;
  model: string | null;
}

export interface Generation extends Wording {
  id: number;
  scope: InsightScope;
  /** YYYY-MM, or YYYY for a whole year. */
  month: string;
  created_at: string;
  provider: ProviderId | null;
  periods: Periods;
  figures: Figures;
}
