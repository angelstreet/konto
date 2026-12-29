import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

const ROOT = resolve(import.meta.dirname, '../..');
const fr = JSON.parse(readFileSync(resolve(ROOT, 'frontend/src/i18n/fr.json'), 'utf8'));
const en = JSON.parse(readFileSync(resolve(ROOT, 'frontend/src/i18n/en.json'), 'utf8'));
const rankingSource = readFileSync(resolve(ROOT, 'frontend/src/pages/Ranking.tsx'), 'utf8');
const bankingSource = readFileSync(resolve(ROOT, 'frontend/src/pages/BankingScore.tsx'), 'utf8');

const RANKING_KEYS = [
  'ranking_scope_konto',
  'ranking_scope_world',
  'ranking_country_fr',
  'ranking_country_de',
  'ranking_country_ch',
  'ranking_country_us',
  'ranking_country_cn',
  'ranking_rank',
  'ranking_tier_bronze',
  'ranking_tier_silver_2',
  'ranking_tier_silver_1',
  'ranking_tier_gold_3',
  'ranking_tier_gold_2',
  'ranking_tier_legend',
  'ranking_top',
  'ranking_bottom',
  'ranking_ahead_of',
  'ranking_next_tier',
  'ranking_top_tier_reached',
  'ranking_metric_net_worth',
  'ranking_metric_income',
  'ranking_metric_savings_rate',
  'ranking_loading',
  'ranking_not_enough_users',
  'ranking_load_failed',
];

const BANKING_KEYS = [
  'banking_gap_debt_critical',
  'banking_gap_debt_high',
  'banking_gap_bank_debt_high',
  'banking_gap_negative_net_flow',
  'banking_gap_low_asset_coverage',
  'banking_gap_none',
  'banking_advice_debt_critical',
  'banking_advice_debt_high',
  'banking_score_capped_debt',
];

function placeholders(value: string): string[] {
  return [...value.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).sort();
}

describe('ranking translations', () => {
  test('every ranking key exists in both French and English', () => {
    for (const key of RANKING_KEYS) {
      expect(typeof fr[key], `fr ${key}`).toBe('string');
      expect(typeof en[key], `en ${key}`).toBe('string');
      expect(fr[key].length, `fr ${key}`).toBeGreaterThan(0);
      expect(en[key].length, `en ${key}`).toBeGreaterThan(0);
      expect(placeholders(fr[key]), `placeholders ${key}`).toEqual(placeholders(en[key]));
    }
  });

  test('French labels are actually French', () => {
    expect(fr.ranking_scope_world).toBe('Monde');
    expect(fr.ranking_country_de).toBe('Allemagne');
    expect(fr.ranking_country_ch).toBe('Suisse');
    expect(fr.ranking_country_us).toBe('États-Unis');
    expect(fr.ranking_country_cn).toBe('Chine');
    expect(fr.ranking_rank).toBe('Classement');
    expect(fr.ranking_tier_gold_2).toBe('Or II');
    expect(fr.ranking_tier_silver_2).toBe('Argent II');
    expect(fr.ranking_tier_legend).toBe('Légende');
    expect(fr.ranking_metric_net_worth).toBe('Patrimoine net');
    expect(fr.ranking_metric_income).toBe('Revenus');
    expect(fr.ranking_metric_savings_rate).toBe("Taux d'épargne");
    expect(fr.ranking_top).toContain('Meilleurs');
    expect(fr.ranking_bottom).toContain('Derniers');
    expect(fr.ranking_ahead_of).toContain('Devant');
    expect(fr.ranking_next_tier).toContain('Suivant');
    expect(fr.ranking_not_enough_users).toContain('Pas encore assez');
  });

  test('English labels are English', () => {
    expect(en.ranking_scope_world).toBe('World');
    expect(en.ranking_country_de).toBe('Germany');
    expect(en.ranking_rank).toBe('Rank');
    expect(en.ranking_tier_gold_2).toBe('Gold II');
    expect(en.ranking_metric_net_worth).toBe('Net Worth');
    expect(en.ranking_metric_savings_rate).toBe('Savings Rate');
    expect(en.ranking_ahead_of).toContain('Ahead of');
    expect(en.ranking_next_tier).toContain('Next:');
  });

  test('Ranking.tsx only uses ranking keys that exist in both languages', () => {
    const used = new Set(rankingSource.match(/ranking_[a-z0-9_]+/g) ?? []);
    expect(used.size).toBeGreaterThan(15);
    for (const key of used) {
      expect(typeof fr[key], `fr ${key}`).toBe('string');
      expect(typeof en[key], `en ${key}`).toBe('string');
    }
    for (const key of RANKING_KEYS.filter((k) => k !== 'ranking_tier_legend')) {
      expect(rankingSource, `Ranking.tsx should use ${key}`).toContain(key);
    }
  });

  test('Ranking.tsx has no hardcoded English interface text left', () => {
    expect(rankingSource).not.toContain('>World<');
    expect(rankingSource).not.toContain('>Germany<');
    expect(rankingSource).not.toContain('>Switzerland<');
    expect(rankingSource).not.toContain('>United States<');
    expect(rankingSource).not.toContain('>China<');
    expect(rankingSource).not.toContain('>Rank<');
    expect(rankingSource).not.toContain('>Net Worth<');
    expect(rankingSource).not.toContain('>Income<');
    expect(rankingSource).not.toContain('>Savings Rate<');
    expect(rankingSource).not.toContain('Ahead of {');
    expect(rankingSource).not.toContain('Next: {');
    expect(rankingSource).not.toContain('Top tier reached<');
    expect(rankingSource).not.toContain('Not enough users yet<');
    expect(rankingSource).not.toContain('Loading…');
  });
});

describe('banking score translations', () => {
  test('every banking score key exists in both languages with matching placeholders', () => {
    for (const key of BANKING_KEYS) {
      expect(typeof fr[key], `fr ${key}`).toBe('string');
      expect(typeof en[key], `en ${key}`).toBe('string');
      expect(placeholders(fr[key]), `placeholders ${key}`).toEqual(placeholders(en[key]));
    }
    expect(fr.banking_gap_debt_critical).toContain('critique');
    expect(en.banking_gap_debt_critical).toContain('Critical');
    expect(fr.banking_gap_debt_high).toContain('HCSF');
    expect(fr.banking_advice_debt_high).toContain('35');
    expect(fr.banking_advice_debt_critical).toContain('{{ratio}}');
    expect(en.banking_advice_debt_critical).toContain('{{ratio}}');
  });

  test('BankingScore.tsx uses translated keys for every gap', () => {
    for (const key of BANKING_KEYS) {
      expect(bankingSource, `BankingScore.tsx should use ${key}`).toContain(key);
    }
  });
});
