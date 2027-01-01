export interface SummaryRow {
  id: number;
  bank_account_id: number;
  date: string;
  amount: number;
  category: string | null;
  color?: string | null;
  account_currency?: string | null;
}

export interface CategoryTotal {
  category: string;
  color: string | null;
  /** EUR, always positive. */
  total: number;
  count: number;
  /** Same category in the month before, in EUR; null when no single month is selected. */
  previous: number | null;
}

export interface CategorySummary {
  expenses: CategoryTotal[];
  income: CategoryTotal[];
  expenses_total: number;
  income_total: number;
  /** Money sent between the user's own accounts, in EUR. Not in any total above. */
  own_transfers: number;
}
