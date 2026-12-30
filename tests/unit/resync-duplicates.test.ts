import { describe, expect, test } from 'vitest';
import { createClient } from '@libsql/client';
import { syncPowensTransactions } from '../../backend/src/powensSync.js';
import { dedupeTransactions } from '../../backend/src/dedupe.js';
import { importCsvRows } from '../../backend/src/transactions/csvImport.js';
import { countableClause } from '../../backend/src/transactions/countable.js';
import { findDuplicates, markDuplicates } from '../../backend/src/transactions/cleanup.js';
import { loadInsertPasses } from '../../backend/src/transactions/insertPasses.js';
import { isPending } from '../../backend/src/transactions/pending.js';

// Synthetic labels, amounts and ids only.
const ACCOUNT = 10;
const DAY = '2026-03-05';

async function makeDb() {
  const db = createClient({ url: ':memory:' });
  await db.execute('CREATE TABLE bank_accounts (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL)');
  await db.execute(`INSERT INTO bank_accounts VALUES (${ACCOUNT}, 1)`);
  await db.execute(`
    CREATE TABLE transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT, bank_account_id INTEGER NOT NULL, date TEXT NOT NULL,
      amount REAL NOT NULL, label TEXT, category TEXT, tx_hash TEXT, counterparty_key TEXT,
      category_override TEXT, asset_id INTEGER, coming INTEGER DEFAULT 0, sync_batch TEXT,
      duplicate_of INTEGER, extra_copy INTEGER DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`);
  await db.execute('CREATE UNIQUE INDEX idx_tx ON transactions(bank_account_id, tx_hash)');
  return db;
}

type Db = Awaited<ReturnType<typeof makeDb>>;

async function insert(db: Db, hash: string | null, createdAt: string, label = 'CB CAFE TEST', date = DAY, amount = -4.5) {
  await db.execute({
    sql: `INSERT INTO transactions (bank_account_id, date, amount, label, tx_hash, created_at)
          VALUES (?, ?, ?, ?, ?, ?)`,
    args: [ACCOUNT, date, amount, label, hash, createdAt],
  });
}

const all = async (db: Db) => (await db.execute('SELECT * FROM transactions ORDER BY id')).rows as any[];
const tx = (id: string, wording = 'CB CAFE TEST', extra: object = {}) =>
  ({ id, date: DAY, value: -4.5, original_wording: wording, ...extra });

async function countedTotal(db: Db) {
  const res = await db.execute(`SELECT COALESCE(SUM(t.amount), 0) AS total FROM transactions t
                                WHERE 1 = 1${await countableClause(db, 1)}`);
  return Number(res.rows[0].total);
}

describe('resync with new ids', () => {
  test('identical labels: one copy stays one row and keeps user edits', async () => {
    const db = await makeDb();
    await syncPowensTransactions(db, ACCOUNT, [tx('1')]);
    await db.execute("UPDATE transactions SET category_override = 'loisirs', asset_id = 7");
    await syncPowensTransactions(db, ACCOUNT, [tx('2')]);
    const rows = await all(db);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ tx_hash: 'powens_2', category_override: 'loisirs', asset_id: 7 });
  });

  test('a label too short to normalise is still recognised when identical', async () => {
    const db = await makeDb();
    await syncPowensTransactions(db, ACCOUNT, [tx('1', 'CB 42')]);
    await syncPowensTransactions(db, ACCOUNT, [tx('2', 'CB 42')]);
    expect(await all(db)).toHaveLength(1);
  });

  test('rewritten label: merged into the stored row', async () => {
    const db = await makeDb();
    await syncPowensTransactions(db, ACCOUNT, [tx('1', 'CB BOULANGERIE TEST CENTRE')]);
    await syncPowensTransactions(db, ACCOUNT, [tx('2', 'CB BOULANGERIE TEST')]);
    const rows = await all(db);
    expect(rows).toHaveLength(1);
    expect(rows[0].label).toBe('CB BOULANGERIE TEST CENTRE');
  });

  test('a legacy row without hash is taken over', async () => {
    const db = await makeDb();
    await insert(db, null, '2026-03-06 08:00:00');
    await syncPowensTransactions(db, ACCOUNT, [tx('1')]);
    expect(await all(db)).toHaveLength(1);
  });

  test('two identical charges of one sync are kept, and a resync adds none', async () => {
    const db = await makeDb();
    await syncPowensTransactions(db, ACCOUNT, [tx('1'), tx('2')]);
    await syncPowensTransactions(db, ACCOUNT, [tx('3'), tx('4')]);
    const rows = await all(db);
    expect(rows).toHaveLength(2);
    expect(dedupeTransactions(rows)).toHaveLength(2);
    expect(await countedTotal(db)).toBe(-9);
  });

  test('a removed transaction is neither stored nor blocks its replacement', async () => {
    const db = await makeDb();
    await syncPowensTransactions(db, ACCOUNT, [tx('1')]);
    await syncPowensTransactions(db, ACCOUNT, [tx('1', undefined, { deleted: '2026-03-07 00:00:00' }), tx('2')]);
    expect((await all(db)).map((r) => r.tx_hash)).toEqual(['powens_2']);
  });
});

describe('existing duplicates', () => {
  test('identical rows of different sync runs count once', async () => {
    const db = await makeDb();
    await insert(db, 'powens_1', '2026-03-06 08:00:00');
    await insert(db, 'powens_2', '2026-03-09 08:00:00');
    expect(dedupeTransactions(await all(db))).toHaveLength(1);
    expect(await countedTotal(db)).toBe(-4.5);
  });

  test('a run that re-sent both copies of a pair leaves two', async () => {
    const db = await makeDb();
    await insert(db, 'powens_1', '2026-03-06 08:00:00');
    await insert(db, 'powens_2', '2026-03-06 08:00:01');
    await insert(db, 'powens_3', '2026-03-09 08:00:00');
    await insert(db, 'powens_4', '2026-03-09 08:00:01');
    expect(dedupeTransactions(await all(db))).toHaveLength(2);
    expect(await countedTotal(db)).toBe(-9);
  });

  test('stay collapsed after a resync returns both under their current ids', async () => {
    const db = await makeDb();
    await insert(db, 'powens_1', '2026-03-06 08:00:00');
    await insert(db, 'powens_2', '2026-03-09 08:00:00');
    await syncPowensTransactions(db, ACCOUNT, [tx('1'), tx('2')]);
    await syncPowensTransactions(db, ACCOUNT, [tx('1'), tx('2')]);
    const rows = await all(db);
    expect(rows.map((r) => r.sync_batch)).toEqual([null, null]);
    expect(dedupeTransactions(rows)).toHaveLength(1);
    expect(await countedTotal(db)).toBe(-4.5);
  });

  test('a second charge the bank sends beside the first is kept', async () => {
    const db = await makeDb();
    await syncPowensTransactions(db, ACCOUNT, [tx('1')]);
    await syncPowensTransactions(db, ACCOUNT, [tx('1'), tx('2')]);
    expect(dedupeTransactions(await all(db))).toHaveLength(2);
  });

  test('identical on-chain transactions are never merged', async () => {
    const db = await makeDb();
    await insert(db, 'chain_a', '2026-03-06 08:00:00');
    await insert(db, 'chain_b', '2026-03-09 08:00:00');
    expect(dedupeTransactions(await all(db))).toHaveLength(2);
  });

  test('cleanup reads by default, marks on apply and deletes nothing', async () => {
    const db = await makeDb();
    await insert(db, 'powens_1', '2026-03-06 08:00:00');
    await insert(db, 'powens_2', '2026-03-09 08:00:00');
    await db.execute("UPDATE transactions SET category_override = 'loisirs' WHERE id = 2");
    const before = await all(db);

    const { accounts } = await findDuplicates(db);
    expect(accounts).toEqual([{ bankAccountId: ACCOUNT, pairs: [{ duplicateId: 2, keptId: 1 }] }]);
    expect(await all(db)).toEqual(before);

    await markDuplicates(db);
    const rows = await all(db);
    expect(rows).toHaveLength(2);
    expect(rows[0].category_override).toBe('loisirs');
    expect(rows[1].duplicate_of).toBe(1);
    expect((await findDuplicates(db)).accounts).toEqual([]);
  });
});

describe('replayed lists', () => {
  const LIST = Array.from({ length: 10 }, (_, i) => ({ label: `CB SHOP ${'ABCDEFGHIJ'[i]} TEST`, amount: -(i + 1) }));
  const at = (second: number) => `2026-03-06 08:00:${String(second).padStart(2, '0')}`;

  async function pass(db: Db, prefix: string, second: number, list = LIST) {
    for (const [i, row] of list.entries()) {
      await insert(db, `powens_${prefix}${i}`, at(second), row.label, DAY, row.amount);
    }
  }

  test.each([['seconds later', 7], ['back to back, with no pause', 0]])('a list inserted again %s counts once', async (_, second) => {
    const db = await makeDb();
    await pass(db, 'a', 0);
    await pass(db, 'b', second);
    expect(dedupeTransactions(await all(db))).toHaveLength(10);
    expect(await countedTotal(db)).toBe(-55);
  });

  test('a single row inserted again seconds later counts once', async () => {
    const db = await makeDb();
    await insert(db, 'powens_1', at(0));
    await insert(db, 'powens_2', at(6));
    expect(dedupeTransactions(await all(db))).toHaveLength(1);
  });

  test('two identical charges inside the list stay two', async () => {
    const db = await makeDb();
    const list = [LIST[0], LIST[0], LIST[1], LIST[2]];
    await pass(db, 'a', 0, list);
    await pass(db, 'b', 0, list);
    expect(dedupeTransactions(await all(db))).toHaveLength(4);
  });

  test('a filtered list agrees with the totals', async () => {
    const db = await makeDb();
    await pass(db, 'a', 0);
    await pass(db, 'b', 0);
    const rows = await all(db);
    const oneShop = rows.filter((r) => r.amount === -1);
    expect(dedupeTransactions(oneShop, await loadInsertPasses(db, 1))).toHaveLength(1);
  });

  test('two identical charges of one payload stay two', async () => {
    const db = await makeDb();
    await syncPowensTransactions(db, ACCOUNT, [tx('1'), tx('2')]);
    expect(dedupeTransactions(await all(db))).toHaveLength(2);
  });
});

describe('legacy rows without hash', () => {
  test('one with an unrelated label is not taken over', async () => {
    const db = await makeDb();
    await insert(db, null, '2026-03-06 08:00:00', 'PRLV ASSURANCE TEST');
    await syncPowensTransactions(db, ACCOUNT, [tx('1')]);
    const rows = await all(db);
    expect(rows.map((r) => [r.label, r.tx_hash])).toEqual([['PRLV ASSURANCE TEST', null], ['CB CAFE TEST', 'powens_1']]);
  });
});

describe('CSV import', () => {
  test('keeps two identical lines and adds nothing on a second import', async () => {
    const db = await makeDb();
    const file = [{ date: DAY, amount: -4.5, label: 'CB CAFE TEST' }, { date: DAY, amount: -4.5, label: 'CB CAFE TEST' }];
    expect(await importCsvRows(db, ACCOUNT, file, 'import_1')).toEqual({ imported: 2, skipped: 0 });
    expect(await importCsvRows(db, ACCOUNT, file, 'import_2')).toEqual({ imported: 0, skipped: 2 });
    expect(dedupeTransactions(await all(db))).toHaveLength(2);
  });
});

describe('future-dated and coming transactions', () => {
  test('a later date or the bank flag means pending', () => {
    expect(isPending({ date: '2026-03-06' }, DAY)).toBe(true);
    expect(isPending({ date: DAY, coming: 1 }, DAY)).toBe(true);
    expect(isPending({ date: `${DAY} 00:00:00` }, DAY)).toBe(false);
  });

  test('pending rows are stored but left out of totals', async () => {
    const db = await makeDb();
    await syncPowensTransactions(db, ACCOUNT, [
      tx('1'),
      { id: '2', date: '2099-01-01', value: -100, original_wording: 'PRLV SEPA TEST' },
      { id: '3', date: DAY, value: -20, original_wording: 'CB LIBRAIRIE TEST', coming: true },
    ]);
    expect(await all(db)).toHaveLength(3);
    expect(await countedTotal(db)).toBe(-4.5);
  });
});
