import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  buildBankingGaps,
  capScoreForDebt,
  CRITICAL_DEBT_RATIO,
  debtSeverity,
  HCSF_DEBT_RATIO,
} from '../../frontend/src/lib/bankingScore';

describe('debtSeverity', () => {
  test('applies the HCSF 35% and 50% critical thresholds', () => {
    expect(HCSF_DEBT_RATIO).toBe(0.35);
    expect(CRITICAL_DEBT_RATIO).toBe(0.5);
    expect(debtSeverity(0)).toBe('ok');
    expect(debtSeverity(0.35)).toBe('ok');
    expect(debtSeverity(0.36)).toBe('high');
    expect(debtSeverity(0.5)).toBe('high');
    expect(debtSeverity(0.51)).toBe('critical');
    expect(debtSeverity(0.93)).toBe('critical');
    expect(debtSeverity(Number.NaN)).toBe('ok');
  });
});

describe('buildBankingGaps', () => {
  test('reports a critical gap when the displayed debt ratio is 93%', () => {
    const gaps = buildBankingGaps({ debtRatio: 0.93 });
    expect(gaps).toContainEqual({ code: 'debt_ratio_critical', ratioPct: 93 });
    expect(gaps.length).toBeGreaterThan(0);
  });

  test('reports a high gap above 35% and up to 50%', () => {
    expect(buildBankingGaps({ debtRatio: 0.4 })).toContainEqual({ code: 'debt_ratio_high', ratioPct: 40 });
    expect(buildBankingGaps({ debtRatio: 0.5 })).toContainEqual({ code: 'debt_ratio_high', ratioPct: 50 });
    expect(buildBankingGaps({ debtRatio: 0.35 })).toEqual([]);
  });

  test('uses the bank relationship ratio only when the global debt ratio is fine', () => {
    const gaps = buildBankingGaps({ debtRatio: 0.2, bankRiskRatio: 0.42 });
    expect(gaps).toContainEqual({ code: 'bank_debt_ratio_high', ratioPct: 42 });

    const combined = buildBankingGaps({ debtRatio: 0.93, bankRiskRatio: 0.42 });
    expect(combined.filter((g) => g.code.includes('debt_ratio') || g.code.includes('bank_debt'))).toHaveLength(1);
    expect(combined[0]).toEqual({ code: 'debt_ratio_critical', ratioPct: 93 });
  });

  test('keeps flow and asset coverage checks', () => {
    const gaps = buildBankingGaps({
      debtRatio: 0.2,
      netFlow: -100,
      assets: 50_000,
      loans: 100_000,
    });
    expect(gaps.map((g) => g.code)).toEqual(['negative_net_flow', 'low_asset_coverage']);
    expect(buildBankingGaps({ debtRatio: 0.2, netFlow: 100, assets: 80_000, loans: 100_000 })).toEqual([]);
  });

  test('the weak-points list is never empty when the displayed debt ratio is elevated', () => {
    for (const ratio of [0.36, 0.5, 0.51, 0.93, 1.2]) {
      expect(buildBankingGaps({ debtRatio: ratio }).length).toBeGreaterThan(0);
    }
  });
});

describe('capScoreForDebt', () => {
  test('caps the global score when the debt ratio is high or critical', () => {
    expect(capScoreForDebt(80, 0.2)).toBe(80);
    expect(capScoreForDebt(80, 0.4)).toBe(60);
    expect(capScoreForDebt(80, 0.93)).toBe(40);
    expect(capScoreForDebt(30, 0.93)).toBe(30);
  });
});

describe('BankingScore page wiring', () => {
  const src = readFileSync(resolve(import.meta.dirname, '../../frontend/src/pages/BankingScore.tsx'), 'utf8');

  test('feeds the displayed debt ratio to the gap builder', () => {
    expect(src).toContain('const displayedDebtRatio = realMonthlyIncome > 0');
    expect(src).toContain('buildBankingGaps({');
    expect(src).toContain('debtRatio: displayedDebtRatio');
    expect(src).toContain('capScoreForDebt(global.score, displayedDebtRatio)');
  });

  test('only shows the no-weakness message when the gap list is empty', () => {
    expect(src).toContain('bankingGaps.length > 0 ? bankingGaps.map');
    expect(src).toContain("t('banking_gap_none')");
    expect(src).not.toContain('Aucune faiblesse majeure détectée sur la période analysée.');
  });
});
