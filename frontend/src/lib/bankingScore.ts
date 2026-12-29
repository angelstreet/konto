// Debt ratio thresholds for the banking score. French HCSF caps household debt
// service at 35% of net income; above 50% the situation is critical.
export const HCSF_DEBT_RATIO = 0.35;
export const CRITICAL_DEBT_RATIO = 0.5;

export type DebtSeverity = 'ok' | 'high' | 'critical';

export type BankingGapCode =
  | 'debt_ratio_critical'
  | 'debt_ratio_high'
  | 'bank_debt_ratio_high'
  | 'negative_net_flow'
  | 'low_asset_coverage';

export type BankingGap = {
  code: BankingGapCode;
  ratioPct?: number;
};

export function debtSeverity(ratio: number): DebtSeverity {
  if (!Number.isFinite(ratio) || ratio <= HCSF_DEBT_RATIO) return 'ok';
  return ratio > CRITICAL_DEBT_RATIO ? 'critical' : 'high';
}

/**
 * Builds the list of weaknesses shown in "Points faibles". The displayed debt
 * ratio (monthly loan payments / net monthly income) takes priority: if it is
 * above the HCSF threshold the list can never be empty.
 */
export function buildBankingGaps(input: {
  debtRatio: number;
  bankRiskRatio?: number;
  netFlow?: number;
  assets?: number;
  loans?: number;
}): BankingGap[] {
  const gaps: BankingGap[] = [];
  const ratio = Number.isFinite(input.debtRatio) && input.debtRatio > 0 ? input.debtRatio : 0;
  const severity = debtSeverity(ratio);

  if (severity === 'critical') {
    gaps.push({ code: 'debt_ratio_critical', ratioPct: Math.round(ratio * 100) });
  } else if (severity === 'high') {
    gaps.push({ code: 'debt_ratio_high', ratioPct: Math.round(ratio * 100) });
  } else if (Number.isFinite(input.bankRiskRatio) && (input.bankRiskRatio || 0) > HCSF_DEBT_RATIO) {
    gaps.push({ code: 'bank_debt_ratio_high', ratioPct: Math.round((input.bankRiskRatio || 0) * 100) });
  }

  if ((input.netFlow ?? 0) < 0) gaps.push({ code: 'negative_net_flow' });
  if ((input.assets ?? 0) < (input.loans ?? 0) * 0.7) gaps.push({ code: 'low_asset_coverage' });

  return gaps;
}

/** Keeps the global score consistent with the displayed debt ratio. */
export function capScoreForDebt(score: number, debtRatio: number): number {
  const severity = debtSeverity(debtRatio);
  if (severity === 'critical') return Math.min(score, 40);
  if (severity === 'high') return Math.min(score, 60);
  return score;
}
