import { describe, expect, test } from 'vitest';
import { createClient } from '@libsql/client';
import { syncPowensTransactions } from '../../backend/src/powensSync.js';
import { counterpartyKey } from '../../backend/src/normalizer.js';

// Synthetic labels and amounts only — no real account data.
async function makeDb() {
  const db = createClient({ url: ':memory:' });
  await db.execute(`
    CREATE TABLE transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      bank_account_id INTEGER NOT NULL,
      date TEXT NOT NULL,
      amount REAL NOT NULL,
      label TEXT,
      category TEXT,
      tx_hash TEXT,
      counterparty_key TEXT,
      category_override TEXT,
      asset_id INTEGER,
      coming INTEGER DEFAULT 0,
      sync_batch TEXT,
      duplicate_of INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);
  await db.execute(`
    CREATE UNIQUE INDEX idx_transactions_tx_hash ON transactions(bank_account_id, tx_hash)
  `);
  return db;
}

const ACCOUNT = 10;

async function allRows(db: any) {
  const res = await db.execute('SELECT * FROM transactions ORDER BY id');
  return res.rows as any[];
}

describe('syncPowensTransactions', () => {
  test('reconciles a re-sent transaction with a new id and shorter label into the stale row', async () => {
    const db = await makeDb();
    await db.execute({
      sql: `INSERT INTO transactions
              (bank_account_id, date, amount, label, category, tx_hash, counterparty_key, category_override, asset_id)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        ACCOUNT, '2026-03-05', -42.9, 'PRLV SEPA BOULANGERIE PAUL PARIS', 'courses',
        'powens_old', counterpartyKey('PRLV SEPA BOULANGERIE PAUL PARIS'), 'alimentation', 5,
      ],
    });

    const result = await syncPowensTransactions(db, ACCOUNT, [
      { id: 'new', date: '2026-03-05', value: -42.90, original_wording: 'PRLV SEPA BOULANGERIE PAUL', category: { name: 'courses' } },
    ]);

    const rows = await allRows(db);
    expect(rows).toHaveLength(1);
    expect(result.reconciled).toBe(1);
    expect(rows[0].label).toBe('PRLV SEPA BOULANGERIE PAUL PARIS');
    expect(rows[0].counterparty_key).toBe(counterpartyKey('PRLV SEPA BOULANGERIE PAUL PARIS'));
    expect(rows[0].tx_hash).toBe('powens_new');
    expect(rows[0].category_override).toBe('alimentation');
    expect(rows[0].asset_id).toBe(5);
  });

  test('keeps the incoming richer label and recomputes counterparty_key', async () => {
    const db = await makeDb();
    await db.execute({
      sql: `INSERT INTO transactions
              (bank_account_id, date, amount, label, category, tx_hash, counterparty_key, category_override, asset_id)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        ACCOUNT, '2026-03-06', -18.5, 'PRLV SEPA BOULANGERIE PAUL', null,
        'powens_old', counterpartyKey('PRLV SEPA BOULANGERIE PAUL'), 'alimentation', 8,
      ],
    });

    await syncPowensTransactions(db, ACCOUNT, [
      { id: 'newer', date: '2026-03-06', value: -18.5, wording: 'PRLV SEPA BOULANGERIE PAUL CENTRE VILLE' },
    ]);

    const rows = await allRows(db);
    expect(rows).toHaveLength(1);
    expect(rows[0].label).toBe('PRLV SEPA BOULANGERIE PAUL CENTRE VILLE');
    expect(rows[0].counterparty_key).toBe(counterpartyKey('PRLV SEPA BOULANGERIE PAUL CENTRE VILLE'));
    expect(rows[0].tx_hash).toBe('powens_newer');
    expect(rows[0].category_override).toBe('alimentation');
    expect(rows[0].asset_id).toBe(8);
  });

  test('reconciles a rewritten EDF reconnect label into the stale row', async () => {
    const db = await makeDb();
    const oldLabel = 'PRLV SEPA EDF CLIENTS PARTICULI Z999999999999 11408 1 SIMM 114 N SITE TEST NUMERO DE CLIENT : 999999999';
    const newLabel = 'PRLV SEPA EDF CLIENTS PARTICULI N SITE TEST';
    await db.execute({
      sql: `INSERT INTO transactions
              (bank_account_id, date, amount, label, category, tx_hash, counterparty_key, category_override, asset_id)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        ACCOUNT, '2026-10-26', -80.5, oldLabel, null,
        'powens_old', counterpartyKey(oldLabel), 'électricité', 4,
      ],
    });

    const result = await syncPowensTransactions(db, ACCOUNT, [
      { id: 'new-edf', date: '2026-10-26', value: -80.5, original_wording: newLabel },
    ]);

    const rows = await allRows(db);
    expect(rows).toHaveLength(1);
    expect(result.reconciled).toBe(1);
    expect(rows[0].label).toBe(oldLabel);
    expect(rows[0].counterparty_key).toBe(counterpartyKey(oldLabel));
    expect(rows[0].tx_hash).toBe('powens_new-edf');
    expect(rows[0].category_override).toBe('électricité');
    expect(rows[0].asset_id).toBe(4);
  });

  test('reconciles a rewritten PNO insurance reconnect label into the stale row', async () => {
    const db = await makeDb();
    const oldLabel = 'ASSURANCE DU PROPRIETAIRE NON O RMS99999999999999GI ASSURANCE DU PROPRIETAIRE NON OCCUP ANT BV9999999';
    const newLabel = 'ASSURANCE DU PROPRIETAIRE NON O ANT BV9999999';
    await db.execute({
      sql: `INSERT INTO transactions
              (bank_account_id, date, amount, label, category, tx_hash, counterparty_key, category_override, asset_id)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        ACCOUNT, '2026-10-26', -38.14, oldLabel, null,
        'powens_old', counterpartyKey(oldLabel), 'assurance', 6,
      ],
    });

    const result = await syncPowensTransactions(db, ACCOUNT, [
      { id: 'new-pno', date: '2026-10-26', value: -38.14, original_wording: newLabel },
    ]);

    const rows = await allRows(db);
    expect(rows).toHaveLength(1);
    expect(result.reconciled).toBe(1);
    expect(rows[0].label).toBe(oldLabel);
    expect(rows[0].tx_hash).toBe('powens_new-pno');
    expect(rows[0].category_override).toBe('assurance');
    expect(rows[0].asset_id).toBe(6);
  });

  test('does not merge two rewritten-label transactions both present in the payload', async () => {
    const db = await makeDb();
    const oldLabel = 'ASSURANCE DU PROPRIETAIRE NON O RMS99999999999999GI ASSURANCE DU PROPRIETAIRE NON OCCUP ANT BV9999999';
    const newLabel = 'ASSURANCE DU PROPRIETAIRE NON O ANT BV9999999';
    await db.execute({
      sql: `INSERT INTO transactions
              (bank_account_id, date, amount, label, category, tx_hash, counterparty_key)
            VALUES (?, ?, ?, ?, ?, ?, ?)`,
      args: [
        ACCOUNT, '2026-10-26', -38.14, oldLabel, null,
        'powens_1', counterpartyKey(oldLabel),
      ],
    });

    await syncPowensTransactions(db, ACCOUNT, [
      { id: '1', date: '2026-10-26', value: -38.14, original_wording: oldLabel },
      { id: '2', date: '2026-10-26', value: -38.14, original_wording: newLabel },
    ]);

    const rows = await allRows(db);
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.tx_hash).sort()).toEqual(['powens_1', 'powens_2']);
  });

  test('does not merge two distinct same-day same-amount transactions both present in the payload', async () => {
    const db = await makeDb();
    await db.execute({
      sql: `INSERT INTO transactions
              (bank_account_id, date, amount, label, category, tx_hash, counterparty_key)
            VALUES (?, ?, ?, ?, ?, ?, ?)`,
      args: [
        ACCOUNT, '2026-03-07', -5, 'PAIEMENT CB CAFE BLEU', null,
        'powens_1', counterpartyKey('PAIEMENT CB CAFE BLEU'),
      ],
    });

    await syncPowensTransactions(db, ACCOUNT, [
      { id: '1', date: '2026-03-07', value: -5, original_wording: 'PAIEMENT CB CAFE BLEU' },
      { id: '2', date: '2026-03-07', value: -5, original_wording: 'PAIEMENT CB CAFE BLEU PARIS' },
    ]);

    const rows = await allRows(db);
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.tx_hash).sort()).toEqual(['powens_1', 'powens_2']);
  });

  test('inserts two identical-label transactions from the same payload as separate rows', async () => {
    const db = await makeDb();
    await syncPowensTransactions(db, ACCOUNT, [
      { id: 'a', date: '2026-03-08', value: -4.5, original_wording: 'PAIEMENT CB BOULANGERIE PAUL' },
      { id: 'b', date: '2026-03-08', value: -4.5, original_wording: 'PAIEMENT CB BOULANGERIE PAUL' },
    ]);
    const rows = await allRows(db);
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => String(r.tx_hash || '').startsWith('powens_'))).toBe(true);
  });

  test('a normal re-sync of unchanged transactions changes nothing', async () => {
    const db = await makeDb();
    await syncPowensTransactions(db, ACCOUNT, [
      { id: 'stable', date: '2026-03-09', value: -12, original_wording: 'PRLV SEPA NETFLIX', category: { name: 'loisirs' } },
    ]);
    const before = await allRows(db);
    await db.execute({ sql: 'UPDATE transactions SET category_override = ?, asset_id = ? WHERE id = ?', args: ['loisirs', 3, before[0].id] });
    const edited = await allRows(db);

    const result = await syncPowensTransactions(db, ACCOUNT, [
      { id: 'stable', date: '2026-03-09', value: -12, original_wording: 'PRLV SEPA NETFLIX', category: { name: 'loisirs' } },
    ]);

    const after = await allRows(db);
    expect(result.reconciled).toBe(0);
    expect(after).toHaveLength(1);
    // Only the sync stamp moves: it records that this run saw the row.
    expect({ ...after[0], sync_batch: edited[0].sync_batch }).toEqual(edited[0]);
  });
});
