import { describe, expect, test } from 'vitest';
import { normalizeLabel } from '../../backend/src/normalizer.js';
import { classifyTransaction, categorizeTransaction, listCategories } from '../../backend/src/categorizer.js';
import { dedupeTransactions } from '../../backend/src/dedupe.js';

// Synthetic labels only — no real account data.

describe('normalizeLabel', () => {
  test('strips bank prefixes and preserves utility client number as sub-key', () => {
    const n = normalizeLabel('PRLV SEPA EDF CLI 12345678');
    expect(n.key).toBe('EDF');
    expect(n.subKey).toBe('CLIENT:12345678');
    expect(n.counterpartyKey).toBe('EDF|CLIENT:12345678');
  });

  test('preserves loan number from an instalment label', () => {
    const n = normalizeLabel('PRLV SEPA ECHEANCE PRET 00123456789');
    expect(n.key).toBe('ECHEANCE PRET');
    expect(n.subKey).toBe('PRET:00123456789');
  });

  test('preserves mandate and policy identifiers', () => {
    expect(normalizeLabel('PRLV SEPA ASSURANCE HABITATION MANDAT 987654').subKey).toBe('MANDAT:987654');
    expect(normalizeLabel('PRLV SEPA ASSURANCE VIE POLICE AB12345').subKey).toBe('POLICE:AB12345');
  });

  test('strips card prefix, card numbers and dates', () => {
    const n = normalizeLabel('PAIEMENT CB 1201 CARREFOUR MARKET');
    expect(n.key).toBe('CARREFOUR MARKET');
    expect(n.subKey).toBeNull();
    const n2 = normalizeLabel('PAIEMENT CB 12/01/2024 XXXX 1234 BOULANGERIE PAUL');
    expect(n2.key).toBe('BOULANGERIE PAUL');
  });

  test('removes long random references and compact dates', () => {
    expect(normalizeLabel('PRLV SEPA NETFLIX AB12CD34EF 20240115').key).toBe('NETFLIX');
  });

  test('strips accents', () => {
    expect(normalizeLabel('PRLV SEPA RÉGIE DES EAUX').key).toBe('REGIE DES EAUX');
    expect(normalizeLabel('PRLV SEPA ÉLECTRICITÉ DE FRANCE').key).toBe('ELECTRICITE DE FRANCE');
  });

  test('is stable across noisy variations of the same label', () => {
    const a = normalizeLabel('PRLV SEPA EDF CLI 12345678');
    const b = normalizeLabel('PRLV SEPA EDF CLI 12345678 REF 991122');
    expect(a.counterpartyKey).toBe(b.counterpartyKey);
  });

  test('handles empty labels without crashing', () => {
    expect(normalizeLabel('').key).toBe('INCONNU');
    expect(normalizeLabel(null).key).toBe('INCONNU');
  });
});

describe('system rule engine false-positive fixes', () => {
  test('PICARDIE does not match PICARD -> alimentation', () => {
    expect(classifyTransaction('PAIEMENT CB PICARDIE').category).not.toBe('alimentation');
    expect(classifyTransaction('PAIEMENT CB PICARD 123').category).toBe('alimentation');
  });

  test('ASSURANCE HABITATION is assurance, not logement', () => {
    const r = classifyTransaction('PRLV SEPA ASSURANCE HABITATION');
    expect(r.category).toBe('assurance');
  });

  test('PRLV SEPA ECHEANCE PRET is prêt', () => {
    expect(classifyTransaction('PRLV SEPA ECHEANCE PRET 0012345').category).toBe('prêt');
  });

  test('PAIEMENT CB does not swallow pro SaaS merchants into shopping', () => {
    expect(classifyTransaction('PAIEMENT CB MICROSOFT 365').category).toBe('logiciels pro');
    expect(classifyTransaction('PAIEMENT CB NOTION LABS').category).toBe('logiciels pro');
    expect(classifyTransaction('PAIEMENT CB OPENAI').category).toBe('logiciels pro');
  });

  test('FACT SGT is frais bancaires', () => {
    expect(classifyTransaction('PRLV SEPA FACT SGT').category).toBe('frais bancaires');
  });

  test('copro charges are charges/syndic', () => {
    expect(classifyTransaction('PRLV SEPA CHARGES COPRO').category).toBe('charges/syndic');
    expect(classifyTransaction('PRLV SEPA SYNDIC FONCIA').category).toBe('charges/syndic');
  });

  test('splits utilities, telecom, taxes, rent and insurance emprunteur', () => {
    expect(classifyTransaction('PRLV SEPA EDF').category).toBe('électricité');
    expect(classifyTransaction('PRLV SEPA ENGIE').category).toBe('gaz');
    expect(classifyTransaction('PRLV SEPA VEOLIA').category).toBe('eau');
    expect(classifyTransaction('PRLV SEPA BOUYGUES TELECOM').category).toBe('telecom');
    expect(classifyTransaction('PRLV SEPA DGFIP IMPOTS').category).toBe('impôts');
    expect(classifyTransaction('PRLV SEPA LOYER').category).toBe('loyer');
    expect(classifyTransaction('VIR SEPA PENSION ALIMENTAIRE').category).toBe('pension');
    expect(classifyTransaction('VIR SEPA PENSION').category).toBe('pension');
    expect(classifyTransaction('CHILD SUPPORT PAYMENT').category).toBe('pension');
    expect(classifyTransaction('PRLV SEPA ASSURANCE EMPRUNTEUR').category).toBe('assurance emprunteur');
  });

  test('TAXE HABITATION 2026 is impôts, not logement', () => {
    const r = classifyTransaction('TAXE HABITATION 2026');
    expect(r.category).toBe('impôts');
    expect(r.source).toBe('system_rule');
    expect(classifyTransaction('PRLV SEPA HABITATION INCONNUE').category).not.toBe('logement');
  });

  test('accented PRÉLÈVEMENT ÉLECTRICITÉ DIRECT is électricité', () => {
    expect(classifyTransaction('PRÉLÈVEMENT ÉLECTRICITÉ DIRECT').category).toBe('électricité');
  });

  test('CA BRIE-PICARDIE ADI CONTRAT is assurance emprunteur', () => {
    expect(classifyTransaction('PRLV SEPA CA BRIE-PICARDIE ADI CONTRAT 445566').category).toBe('assurance emprunteur');
  });

  test('PAIEMENT CB CURSOR is logiciels pro', () => {
    expect(classifyTransaction('PAIEMENT CB CURSOR').category).toBe('logiciels pro');
  });

  test('legacy categorizeTransaction still returns icon and color', () => {
    const r = categorizeTransaction('PRLV SEPA EDF');
    expect(r.category).toBe('électricité');
    expect(r.icon).toBeTruthy();
    expect(r.color).toMatch(/^#/);
    expect(listCategories().length).toBeGreaterThan(15);
  });
});

describe('boosted classification coverage (investment, interest, home insurance)', () => {
  test.each([
    // Investment / crypto / savings purchases and transfers
    ['PRLV SEPA ACHAT CRYPTO', 'investissement'],
    ['PRLV SEPA ACHAT BTC', 'investissement'],
    ['PRLV SEPA ACHAT ETH', 'investissement'],
    ['PRLV SEPA ACHAT SOL', 'investissement'],
    ['PRLV SEPA ACHAT USDC', 'investissement'],
    ['PRLV SEPA ACHAT USDT', 'investissement'],
    ['PRLV SEPA ACHAT XRP', 'investissement'],
    ['PRLV SEPA ACHAT ACTIONS', 'investissement'],
    ['PRLV SEPA VERSEMENT PER', 'investissement'],
    ['PRLV SEPA VERSEMENT COMPTE TITRES', 'investissement'],
    ['PRLV SEPA VERSEMENT COMPTE TITRE ORDINAIRE', 'investissement'],
    ['PRLV SEPA COMPTE TITRE ORDINAIRE', 'investissement'],
    ['PRLV SEPA VERSEMENT ESSENTIEL', 'investissement'],
    // Existing investment rule keeps working
    ['PRLV SEPA ACHAT BOURSE', 'investissement'],
    ['PRLV SEPA BOURSE TITRES', 'investissement'],
    ['PRLV SEPA ARBITRAGE', 'investissement'],
    ['PRLV SEPA EQUILIBRAGE', 'investissement'],
    // Interest and dividends (accented and unaccented)
    ["PRLV SEPA PAIEMENT D'INTÉRÊTS", 'investissement'],
    ["PRLV SEPA PAIEMENT D'INTERETS", 'investissement'],
    ['VIREMENT INTÉRÊTS', 'investissement'],
    ['VIREMENT INTERETS', 'investissement'],
    ['PRLV SEPA PAIEMENT DIVIDENDES', 'investissement'],
    ['VIREMENT DIVIDENDE', 'investissement'],
    // Home-insurance policy debits
    ['PRLV SEPA HABITATION BQ000000', 'assurance'],
    ['PRLV SEPA ASSURANCE HABITATION', 'assurance'],
    ['PRLV SEPA ASSURANCE HABITATION BQ000000', 'assurance'],
  ])('%s -> %s', (label, expected) => {
    const r = classifyTransaction(label);
    expect(r.category).toBe(expected);
    expect(r.source).toBe('system_rule');
  });

  test('TAXE HABITATION stays impôts', () => {
    expect(classifyTransaction('TAXE HABITATION 2026').category).toBe('impôts');
    expect(classifyTransaction('PRLV SEPA TAXE HABITATION BQ000000').category).toBe('impôts');
  });

  test('INTERETS DEBITEURS stays frais bancaires (accented and unaccented)', () => {
    expect(classifyTransaction('PRLV SEPA INTERETS DEBITEURS').category).toBe('frais bancaires');
    expect(classifyTransaction('PRLV SEPA INTÉRÊTS DÉBITEURS').category).toBe('frais bancaires');
  });

  test('bare HABITATION is neither logement nor assurance', () => {
    const r = classifyTransaction('PRLV SEPA HABITATION INCONNUE');
    expect(r.category).not.toBe('logement');
    expect(r.category).not.toBe('assurance');
  });
});

describe('priority rule engine', () => {
  const base = { pattern: 'NETFLIX', match_type: 'contains', category: 'shopping', scope: 'all', priority: 100 };

  test('override beats user rules', () => {
    const r = classifyTransaction('PRLV SEPA NETFLIX', {
      override: 'loisirs',
      userRules: [base],
      counterpartyDefault: 'autre',
    });
    expect(r.category).toBe('loisirs');
    expect(r.source).toBe('override');
  });

  test('user rule beats counterparty default and system rules', () => {
    const r = classifyTransaction('PRLV SEPA NETFLIX', {
      userRules: [base],
      counterpartyDefault: 'autre',
    });
    expect(r.category).toBe('shopping');
    expect(r.source).toBe('user_rule');
  });

  test('higher priority user rule wins', () => {
    const r = classifyTransaction('PRLV SEPA NETFLIX', {
      userRules: [
        { ...base, category: 'loisirs', priority: 10 },
        { ...base, category: 'services', priority: 200 },
      ],
    });
    expect(r.category).toBe('services');
  });

  test('counterparty default beats system rules', () => {
    const r = classifyTransaction('PRLV SEPA EDF', { counterpartyDefault: 'logement' });
    expect(r.category).toBe('logement');
    expect(r.source).toBe('counterparty');
  });

  test('system rules beat the fallback', () => {
    const r = classifyTransaction('PRLV SEPA EDF');
    expect(r.source).toBe('system_rule');
    expect(r.category).toBe('électricité');
  });

  test('unknown PRLV falls back to prélèvement, others to autre', () => {
    expect(classifyTransaction('PRLV SEPA INCONNU XYZ').category).toBe('prélèvement');
    expect(classifyTransaction('PAIEMENT CB INCONNU XYZ').category).toBe('autre');
  });

  test('user rule scope filters personal vs professional', () => {
    const rule = { ...base, category: 'services', scope: 'professional' };
    expect(classifyTransaction('PRLV SEPA NETFLIX', { userRules: [rule], usage: 'personal' }).category).toBe('loisirs');
    expect(classifyTransaction('PRLV SEPA NETFLIX', { userRules: [rule], usage: 'professional' }).category).toBe('services');
  });

  test('invalid regex rule is ignored, not thrown', () => {
    const r = classifyTransaction('PRLV SEPA EDF', {
      userRules: [{ pattern: '([', match_type: 'regex', category: 'shopping', scope: 'all', priority: 100 }],
    });
    expect(r.category).toBe('électricité');
  });
});

describe('read-side deduplication', () => {
  const row = (over: Partial<any>) => ({
    id: 1,
    bank_account_id: 1,
    date: '2026-01-10',
    amount: -12.5,
    label: 'PRLV SEPA NETFLIX',
    tx_hash: 'powens_1',
    ...over,
  });

  test('collapses a hashless duplicate into the hashed row', () => {
    const rows = [
      row({ id: 1, tx_hash: 'powens_1' }),
      row({ id: 2, tx_hash: null }),
    ];
    const out = dedupeTransactions(rows);
    expect(out).toHaveLength(1);
    expect(out[0].tx_hash).toBe('powens_1');
    expect(rows).toHaveLength(2); // input untouched
  });

  test('collapses rows with matching normalized label even with different hashes', () => {
    const rows = [
      row({ id: 1, tx_hash: 'a', label: 'PRLV SEPA EDF CLI 12345678' }),
      row({ id: 2, tx_hash: 'b', label: 'PRLV SEPA EDF CLI 12345678 REF 99' }),
    ];
    expect(dedupeTransactions(rows)).toHaveLength(1);
  });

  test('keeps distinct purchases with different labels and hashes', () => {
    const rows = [
      row({ id: 1, tx_hash: 'a', label: 'PAIEMENT CB CAFE BLEU' }),
      row({ id: 2, tx_hash: 'b', label: 'PAIEMENT CB CAFE ROUGE' }),
    ];
    expect(dedupeTransactions(rows)).toHaveLength(2);
  });

  test('keeps rows on different accounts, dates or amounts', () => {
    const rows = [
      row({ id: 1 }),
      row({ id: 2, bank_account_id: 2 }),
      row({ id: 3, date: '2026-01-11' }),
      row({ id: 4, amount: -13 }),
    ];
    expect(dedupeTransactions(rows)).toHaveLength(4);
  });

  test('collapses multiple hashless rows to one', () => {
    const rows = [
      row({ id: 1, tx_hash: null }),
      row({ id: 2, tx_hash: null }),
    ];
    expect(dedupeTransactions(rows)).toHaveLength(1);
  });

  test('collapses reconnect duplicates with different hashes and shortened labels, keeping the richer label and preserved fields', () => {
    const rows = [
      row({ id: 1, tx_hash: 'powens_old', label: 'PAIEMENT CB CARREFOUR MARKET PARIS', category_override: null, asset_id: 7 }),
      row({ id: 2, tx_hash: 'powens_new', label: 'PAIEMENT CB CARREFOUR MARKET', category_override: 'alimentation', asset_id: null }),
    ];
    const out = dedupeTransactions(rows);
    expect(out).toHaveLength(1);
    expect(out[0].label).toBe('PAIEMENT CB CARREFOUR MARKET PARIS');
    expect(out[0].category_override).toBe('alimentation');
    expect(out[0].asset_id).toBe(7);
    expect(rows[0].category_override).toBeNull(); // input rows untouched
  });

  test('collapses reconnect duplicates when the richer label arrives second', () => {
    const rows = [
      row({ id: 1, tx_hash: 'powens_new', label: 'CARTE BOULANGERIE PAUL', category_override: 'alimentation', asset_id: null }),
      row({ id: 2, tx_hash: 'powens_old', label: 'CARTE BOULANGERIE PAUL CENTRE VILLE', category_override: null, asset_id: 12 }),
    ];
    const out = dedupeTransactions(rows);
    expect(out).toHaveLength(1);
    expect(out[0].label).toBe('CARTE BOULANGERIE PAUL CENTRE VILLE');
    expect(out[0].category_override).toBe('alimentation');
    expect(out[0].asset_id).toBe(12);
  });

  test('collapses rewritten EDF reconnect labels with dropped middle tokens and client reference', () => {
    const oldLabel = 'PRLV SEPA EDF CLIENTS PARTICULI Z999999999999 11408 1 SIMM 114 N SITE TEST NUMERO DE CLIENT : 999999999';
    const newLabel = 'PRLV SEPA EDF CLIENTS PARTICULI N SITE TEST';
    expect(normalizeLabel(oldLabel).counterpartyKey).not.toBe(normalizeLabel(newLabel).counterpartyKey);
    const rows = [
      row({ id: 2, tx_hash: 'powens_new', label: newLabel, category_override: 'électricité', asset_id: null }),
      row({ id: 1, tx_hash: 'powens_old', label: oldLabel, category_override: null, asset_id: 9 }),
    ];
    const out = dedupeTransactions(rows);
    expect(out).toHaveLength(1);
    expect(out[0].id).toBe(1);
    expect(out[0].label).toBe(oldLabel);
    expect(out[0].category_override).toBe('électricité');
    expect(out[0].asset_id).toBe(9);
  });

  test('collapses rewritten PNO insurance reconnect labels with a changed tail', () => {
    const oldLabel = 'ASSURANCE DU PROPRIETAIRE NON O RMS99999999999999GI ASSURANCE DU PROPRIETAIRE NON OCCUP ANT BV9999999';
    const newLabel = 'ASSURANCE DU PROPRIETAIRE NON O ANT BV9999999';
    expect(normalizeLabel(oldLabel).counterpartyKey).not.toBe(normalizeLabel(newLabel).counterpartyKey);
    const rows = [
      row({ id: 2, tx_hash: 'powens_new', label: newLabel, category_override: null }),
      row({ id: 1, tx_hash: 'powens_old', label: oldLabel, category_override: 'assurance', asset_id: 3 }),
    ];
    const out = dedupeTransactions(rows);
    expect(out).toHaveLength(1);
    expect(out[0].label).toBe(oldLabel);
    expect(out[0].category_override).toBe('assurance');
    expect(out[0].asset_id).toBe(3);
  });

  test('keeps distinct same-day same-amount rows that must not be merged', () => {
    const pairs: Array<[string, string]> = [
      ['PRLV SEPA RECU A 10H31 CUSTOMER NO', 'PRLV SEPA HETZNER ONLINE GMBH CUSTOMER NO'],
      ['PRLV SEPA DIRECTION GENERALE DE PRELEVEMENT LA', 'PRLV SEPA EDF CLIENTS PARTICULI SIMM SITE'],
      ['REMUNERATION EURO LE', 'PRELEVEMENTS SOCIAUX LE'],
      ['RECEIVED XRP FROM QWERTY ZXCV', 'RECEIVED XRP FROM ABCD12 WXYZ'],
      ['PAIEMENT CB 1309 NIMES ICE-STORE CARTE 2845', '2 PAIEMENTS 1309 NIMES ICE-STORE CARTE 2845'],
    ];
    for (const [a, b] of pairs) {
      const out = dedupeTransactions([
        row({ id: 1, tx_hash: 'powens_a', label: a }),
        row({ id: 2, tx_hash: 'powens_b', label: b }),
      ]);
      expect(out, `${a} vs ${b}`).toHaveLength(2);
    }
  });

  test('keeps two hashed rows with identical labels as distinct charges', () => {
    const rows = [
      row({ id: 1, tx_hash: 'powens_a', label: 'PAIEMENT CB BOULANGERIE PAUL' }),
      row({ id: 2, tx_hash: 'powens_b', label: 'PAIEMENT CB BOULANGERIE PAUL' }),
    ];
    const out = dedupeTransactions(rows);
    expect(out).toHaveLength(2);
    expect(out.map((r) => r.id)).toEqual([1, 2]);
  });

  test('never merges shortened labels across different accounts, dates or amounts', () => {
    const rows = [
      row({ id: 1, tx_hash: 'a', label: 'PAIEMENT CB CARREFOUR MARKET' }),
      row({ id: 2, tx_hash: 'b', label: 'PAIEMENT CB CARREFOUR MARKET PARIS', bank_account_id: 2 }),
      row({ id: 3, tx_hash: 'c', label: 'PAIEMENT CB CARREFOUR MARKET PARIS', date: '2026-01-11' }),
      row({ id: 4, tx_hash: 'd', label: 'PAIEMENT CB CARREFOUR MARKET PARIS', amount: -13 }),
    ];
    expect(dedupeTransactions(rows)).toHaveLength(4);
  });

  test('keeps distinct hashless transactions with different normalized labels', () => {
    const rows = [
      row({ id: 1, tx_hash: null, label: 'CARTE BOULANGERIE DUPONT', amount: -15 }),
      row({ id: 2, tx_hash: null, label: 'CARTE PHARMACIE CENTRALE', amount: -15 }),
    ];
    const out = dedupeTransactions(rows);
    expect(out).toHaveLength(2);
    expect(out.map((r) => r.id)).toEqual([1, 2]);
  });
});

describe('short-term rental and business software', () => {
  const category = (label: string) => categorizeTransaction(label).category;

  test.each(['VIR AIRBNB PAYMENTS LUXEMBOURG', 'VIR SEPA BOOKING.COM B.V.', 'VIR ABRITEL'])(
    'platform payout is a short-term rental: %s',
    (label) => expect(category(label)).toBe('location courte durée'),
  );

  test.each(['PAIEMENT CB SMOOBU GMBH', 'PRLV SEPA HETZNER ONLINE', 'CB GANDI', 'CB DIGITALOCEAN', 'PRLV OVH SERVEUR', 'WEB HOSTING'])(
    'booking software and servers are business software: %s',
    (label) => expect(category(label)).toBe('logiciels pro'),
  );

  test('the old hosting category is no longer offered', () => {
    const names = listCategories().map((c) => c.name);
    expect(names).toContain('location courte durée');
    expect(names).not.toContain('hébergement');
  });
});
