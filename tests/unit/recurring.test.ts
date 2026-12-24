import { describe, expect, test } from 'vitest';
import { detectRecurring, addMonths, type RecurringInputTx } from '../../backend/src/recurring.js';

const tx = (over: Partial<RecurringInputTx>): RecurringInputTx => ({
  id: Math.random().toString(36).slice(2),
  bank_account_id: 1,
  date: '2025-01-10',
  amount: -9.99,
  label: 'PRLV SEPA NETFLIX',
  ...over,
});

describe('detectRecurring cadences', () => {
  test('monthly fixed series', () => {
    const txs = [
      tx({ date: '2025-01-10', amount: -9.99 }),
      tx({ date: '2025-02-10', amount: -9.99 }),
      tx({ date: '2025-03-10', amount: -9.99 }),
    ];
    const [s] = detectRecurring(txs, { today: '2025-04-01' });
    expect(s.cadence).toBe('monthly');
    expect(s.expected_amount).toBe(9.99);
    expect(s.amount_varies).toBe(false);
    expect(s.occurrences).toBe(3);
    expect(s.last_seen).toBe('2025-03-10');
    expect(s.next_expected).toBe('2025-04-10');
    expect(s.missed).toBe(false);
    expect(s.category).toBe('loisirs');
  });

  test('monthly variable amount is flagged', () => {
    const txs = [
      tx({ date: '2025-01-10', amount: -10 }),
      tx({ date: '2025-02-10', amount: -12 }),
      tx({ date: '2025-03-10', amount: -11 }),
    ];
    const [s] = detectRecurring(txs, { today: '2025-04-01' });
    expect(s.cadence).toBe('monthly');
    expect(s.amount_varies).toBe(true);
    expect(s.expected_amount).toBe(11);
  });

  test('quarterly series (80-100 days)', () => {
    const txs = [
      tx({ date: '2025-01-15', amount: -40, label: 'PRLV SEPA DGFIP IMPOTS' }),
      tx({ date: '2025-04-15', amount: -40, label: 'PRLV SEPA DGFIP IMPOTS' }),
      tx({ date: '2025-07-15', amount: -40, label: 'PRLV SEPA DGFIP IMPOTS' }),
    ];
    const [s] = detectRecurring(txs, { today: '2025-08-01' });
    expect(s.cadence).toBe('quarterly');
    expect(s.next_expected).toBe('2025-10-15');
  });

  test('semiannual series (170-195 days)', () => {
    const txs = [
      tx({ date: '2025-01-10', amount: -120, label: 'PRLV SEPA ASSURANCE HABITATION' }),
      tx({ date: '2025-07-11', amount: -120, label: 'PRLV SEPA ASSURANCE HABITATION' }),
      tx({ date: '2026-01-09', amount: -120, label: 'PRLV SEPA ASSURANCE HABITATION' }),
    ];
    const [s] = detectRecurring(txs, { today: '2026-02-01' });
    expect(s.cadence).toBe('semiannual');
  });

  test('annual series with only 2 occurrences is detected', () => {
    const txs = [
      tx({ date: '2024-03-01', amount: -250, label: 'PRLV SEPA TAXE FONCIERE' }),
      tx({ date: '2025-03-01', amount: -250, label: 'PRLV SEPA TAXE FONCIERE' }),
    ];
    const [s] = detectRecurring(txs, { today: '2025-04-01' });
    expect(s.cadence).toBe('annual');
    expect(s.occurrences).toBe(2);
    expect(s.next_expected).toBe('2026-03-01');
  });

  test('two monthly occurrences are not enough', () => {
    const txs = [
      tx({ date: '2025-01-10' }),
      tx({ date: '2025-02-10' }),
    ];
    expect(detectRecurring(txs, { today: '2025-03-01' })).toHaveLength(0);
  });

  test('irregular intervals are not detected', () => {
    const txs = [
      tx({ date: '2025-01-10' }),
      tx({ date: '2025-01-20' }),
      tx({ date: '2025-04-10' }),
    ];
    expect(detectRecurring(txs, { today: '2025-05-01' })).toHaveLength(0);
  });

  test('missed payment flag when next_expected is in the past', () => {
    const txs = [
      tx({ date: '2025-01-10' }),
      tx({ date: '2025-02-10' }),
      tx({ date: '2025-03-10' }),
    ];
    const [missed] = detectRecurring(txs, { today: '2025-05-01' });
    expect(missed.missed).toBe(true);
    const [onTime] = detectRecurring(txs, { today: '2025-04-01' });
    expect(onTime.missed).toBe(false);
  });

  test('duplicate rows do not inflate occurrences', () => {
    const txs = [
      tx({ date: '2025-01-10' }),
      tx({ date: '2025-01-10' }), // duplicate row, same account/date/amount/label
      tx({ date: '2025-02-10' }),
      tx({ date: '2025-03-10' }),
    ];
    const [s] = detectRecurring(txs, { today: '2025-04-01' });
    expect(s.occurrences).toBe(3);
  });

  test('two contracts from the same provider stay separate', () => {
    const txs = [
      tx({ date: '2025-01-10', amount: -50, label: 'PRLV SEPA ECHEANCE PRET 00123456789' }),
      tx({ date: '2025-02-10', amount: -50, label: 'PRLV SEPA ECHEANCE PRET 00123456789' }),
      tx({ date: '2025-03-10', amount: -50, label: 'PRLV SEPA ECHEANCE PRET 00123456789' }),
      tx({ date: '2025-01-15', amount: -80, label: 'PRLV SEPA ECHEANCE PRET 00999999999' }),
      tx({ date: '2025-02-15', amount: -80, label: 'PRLV SEPA ECHEANCE PRET 00999999999' }),
      tx({ date: '2025-03-15', amount: -80, label: 'PRLV SEPA ECHEANCE PRET 00999999999' }),
    ];
    const series = detectRecurring(txs, { today: '2025-04-01' });
    expect(series).toHaveLength(2);
    expect(series.map((s) => s.subKey).sort()).toEqual(['PRET:00123456789', 'PRET:00999999999']);
  });

  test('credits are ignored', () => {
    const txs = [
      tx({ date: '2025-01-10', amount: 9.99 }),
      tx({ date: '2025-02-10', amount: 9.99 }),
      tx({ date: '2025-03-10', amount: 9.99 }),
    ];
    expect(detectRecurring(txs, { today: '2025-04-01' })).toHaveLength(0);
  });

  test('distinct same-day same-amount series with tx hashes are both detected', () => {
    const txs = [
      tx({ id: 'n1', date: '2025-01-10', amount: -15, label: 'PRLV SEPA NETFLIX', tx_hash: 'h1' }),
      tx({ id: 'n2', date: '2025-02-10', amount: -15, label: 'PRLV SEPA NETFLIX', tx_hash: 'h2' }),
      tx({ id: 'n3', date: '2025-03-10', amount: -15, label: 'PRLV SEPA NETFLIX', tx_hash: 'h3' }),
      tx({ id: 's1', date: '2025-01-10', amount: -15, label: 'PRLV SEPA SPOTIFY', tx_hash: 'h4' }),
      tx({ id: 's2', date: '2025-02-10', amount: -15, label: 'PRLV SEPA SPOTIFY', tx_hash: 'h5' }),
      tx({ id: 's3', date: '2025-03-10', amount: -15, label: 'PRLV SEPA SPOTIFY', tx_hash: 'h6' }),
    ];
    const series = detectRecurring(txs, { today: '2025-04-01' });
    expect(series).toHaveLength(2);
    expect(series.map((s) => s.display).sort()).toEqual(['NETFLIX', 'SPOTIFY']);
  });

  test('addMonths clamps to month end', () => {
    expect(addMonths('2025-01-31', 1)).toBe('2025-02-28');
    expect(addMonths('2024-01-31', 1)).toBe('2024-02-29');
    expect(addMonths('2025-11-15', 3)).toBe('2026-02-15');
  });
});
