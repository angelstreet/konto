export interface DedupeRow {
  id: number | string;
  bank_account_id: number;
  date: string;
  amount: number;
  label?: string | null;
  tx_hash?: string | null;
  created_at?: string | null;
  /** Id of the last bank sync or CSV import that carried this row. */
  sync_batch?: string | null;
  /** Set by the cleanup script: id of the row this one repeats. */
  duplicate_of?: number | null;
  [key: string]: any;
}
