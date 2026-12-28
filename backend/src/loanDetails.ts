import db from './db.js';

export type PowensLoanDetailsFields = {
  principal_amount?: number | null;
  start_date?: string | null;
  end_date?: string | null;
  interest_rate?: number | null;
  monthly_payment?: number | null;
};

// Upsert loan_details with genuine values coming from Powens.
// Rules:
// - manual / pdf / powens rows: never overwrite a non-null stored value; only fill nulls.
// - legacy inferred / estimated rows: stored values were guesses written by the old
//   inference pass, so a genuine Powens value replaces them (a missing value clears the guess).
// - the source stays manual/pdf when the user or a PDF enrichment owns the row.
export async function upsertPowensLoanDetails(
  userId: number,
  bankAccountId: number,
  fields: PowensLoanDetailsFields,
): Promise<void> {
  const principal = fields.principal_amount ?? null;
  const startDate = fields.start_date ?? null;
  const endDate = fields.end_date ?? null;
  const rate = fields.interest_rate ?? null;
  const monthlyPayment = fields.monthly_payment ?? null;

  await db.execute({
    sql: `INSERT INTO loan_details (user_id, bank_account_id, loan_type, principal_amount, start_date, end_date, interest_rate, monthly_payment, source, updated_at)
          VALUES (?, ?, 'amortizing', ?, ?, ?, ?, ?, 'powens', datetime('now'))
          ON CONFLICT(bank_account_id) DO UPDATE SET
            principal_amount = CASE
              WHEN loan_details.source IN ('inferred', 'estimated') THEN excluded.principal_amount
              ELSE COALESCE(loan_details.principal_amount, excluded.principal_amount)
            END,
            start_date = CASE
              WHEN loan_details.source IN ('inferred', 'estimated') THEN excluded.start_date
              ELSE COALESCE(loan_details.start_date, excluded.start_date)
            END,
            end_date = CASE
              WHEN loan_details.source IN ('inferred', 'estimated') THEN excluded.end_date
              ELSE COALESCE(loan_details.end_date, excluded.end_date)
            END,
            interest_rate = CASE
              WHEN loan_details.source IN ('inferred', 'estimated') THEN excluded.interest_rate
              ELSE COALESCE(loan_details.interest_rate, excluded.interest_rate)
            END,
            monthly_payment = CASE
              WHEN loan_details.source IN ('inferred', 'estimated') THEN excluded.monthly_payment
              ELSE COALESCE(loan_details.monthly_payment, excluded.monthly_payment)
            END,
            source = CASE WHEN loan_details.source IN ('manual', 'pdf') THEN loan_details.source ELSE 'powens' END,
            updated_at = datetime('now')`,
    args: [userId, bankAccountId, principal, startDate, endDate, rate, monthlyPayment],
  });
}

// Older inference passes wrote guessed principal / dates / duration / rate / insurance /
// fees into loan_details with source 'inferred' or 'estimated'. Hide those values from
// responses while keeping factual fields inferred from transactions (installments_paid,
// monthly_payment). Rows owned by the user, a PDF import or Powens are left untouched.
export const LEGACY_GUESS_SOURCES = new Set(['inferred', 'estimated']);

export function sanitizeLoanRaw(raw: any): any {
  if (!raw) return raw;
  const source = String(raw.source || '');
  if (!LEGACY_GUESS_SOURCES.has(source)) return raw;
  return {
    ...raw,
    principal_amount: null,
    start_date: null,
    end_date: null,
    duration_months: null,
    interest_rate: null,
    insurance_monthly: null,
    fees_total: null,
  };
}
