export type InsightScope = 'personal' | 'pro' | 'all' | number;
export type Topic = 'net_worth' | 'spending' | 'rental' | 'portfolio' | 'unusual';

export interface Period { from: string; to: string }
export interface Metric { current: number; previous: number; change: number; percent: number | null; direction: string }

export interface UnusualExpense {
  transaction_id: number;
  date: string;
  amount: number;
  category: string;
  label: string;
  usual: number;
}

export interface Figures {
  net_worth: Metric | null;
  spending: Metric | null;
  rental: Metric | null;
  portfolio: Metric | null;
  unusual: UnusualExpense[];
  warnings: { stale_accounts: number; unmatched_bookings: number };
}

export interface InsightLine { id: Topic; direction: string; text: string }

export interface Generation {
  id: number;
  scope: InsightScope;
  /** YYYY-MM, or YYYY for a whole year. */
  month: string;
  created_at: string;
  source: 'ai' | 'template';
  fallback_reason: string | null;
  provider: string | null;
  model: string | null;
  duration_ms: number | null;
  usage: { input: number | null; output: number | null; total: number | null };
  lines: InsightLine[];
  periods: { current: Period; previous: Period };
  figures: Figures;
}
