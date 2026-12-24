import { describe, expect, test } from 'vitest';
import { matchPropertyRoiCosts } from '../../backend/src/propertyRoiCosts.js';

// Synthetic labels, amounts and apartment IDs only.
const APT = 501;
const PATTERNS = [{ apartmentId: APT, patterns: ['atelier'] }];
const APARTMENTS = [{ id: APT }];

function row(over: Partial<any> = {}) {
  return {
    id: 1,
    bank_account_id: 1,
    date: '2026-04-10',
    amount: -25,
    label: 'PAIEMENT CB ATELIER ENTRETIEN',
    tx_hash: 'powens_1',
    ...over,
  };
}

describe('matchPropertyRoiCosts', () => {
  test('excludes ECH PRET / ECH. PRET loan repayments from property costs', () => {
    const costs = matchPropertyRoiCosts(
      [
        row({ id: 1, label: 'ECH PRET CAP+IN atelier 02', amount: -38.14, tx_hash: 'powens_a' }),
        row({ id: 2, date: '2026-05-10', label: 'ECH. PRET CAP+IN atelier 02', amount: -38.14, tx_hash: 'powens_b' }),
        row({ id: 3, date: '2026-06-10', label: 'ÉCHÉANCE PRÊT atelier', amount: -38.14, tx_hash: 'powens_c' }),
      ],
      APARTMENTS,
      PATTERNS,
    );
    expect(costs[APT].total).toBe(0);
    expect(costs[APT].matched).toHaveLength(0);
    expect(costs[APT].loanRepaid.matched).toHaveLength(3);
    expect(costs[APT].loanRepaid.total).toBeCloseTo(114.42, 2);
  });

  test('keeps unrelated labels as property costs even with a similar word', () => {
    const costs = matchPropertyRoiCosts(
      [
        row({ id: 1, label: 'PAIEMENT CB ATELIER ENTRETIEN', amount: -25, tx_hash: 'powens_a' }),
        row({ id: 2, date: '2026-05-10', label: 'ECHANGE ATELIER PRET A PORTER', amount: -15, tx_hash: 'powens_b' }),
      ],
      APARTMENTS,
      PATTERNS,
    );
    expect(costs[APT].total).toBe(40);
    expect(costs[APT].matched).toHaveLength(2);
    expect(costs[APT].loanRepaid.total).toBe(0);
  });

  test('collapses Powens reconnect duplicate rows before counting costs', () => {
    const rows = [
      row({ id: 1, tx_hash: 'powens_old', label: 'PAIEMENT CB ATELIER ENTRETIEN MENSUEL', amount: -60, date: '2026-04-10' }),
      row({ id: 2, tx_hash: 'powens_new', label: 'PAIEMENT CB ATELIER ENTRETIEN', amount: -60, date: '2026-04-10' }),
    ];
    const costs = matchPropertyRoiCosts(rows, APARTMENTS, PATTERNS);
    expect(costs[APT].matched).toHaveLength(1);
    expect(costs[APT].total).toBe(60);
  });

  test('keeps genuinely distinct same-day same-amount charges counted', () => {
    const rows = [
      row({ id: 1, tx_hash: 'powens_a', label: 'PAIEMENT CB ATELIER ENTRETIEN', amount: -20, date: '2026-04-11' }),
      row({ id: 2, tx_hash: 'powens_b', label: 'PAIEMENT CB ATELIER ENTRETIEN', amount: -20, date: '2026-04-11' }),
      row({ id: 3, tx_hash: 'powens_c', label: 'PAIEMENT CB ATELIER PEINTURE', amount: -20, date: '2026-04-11' }),
    ];
    const costs = matchPropertyRoiCosts(rows, APARTMENTS, PATTERNS);
    expect(costs[APT].matched).toHaveLength(3);
    expect(costs[APT].total).toBe(60);
  });
});
