export interface DedupeRow {
  id: number | string;
  bank_account_id: number;
  date: string;
  amount: number;
  label?: string | null;
  tx_hash?: string | null;
  created_at?: string | null;
  /** Id of the bank sync or CSV import that inserted this row. Never rewritten. */
  sync_batch?: string | null;
  /** 1 when inserted beside a stored copy the same payload or file also carried. */
  extra_copy?: number | null;
  /** Set by the cleanup script: id of the row this one repeats. */
  duplicate_of?: number | null;
  [key: string]: any;
}

/** Row id to insertion pass. */
export type InsertPasses = Map<string, string>;
