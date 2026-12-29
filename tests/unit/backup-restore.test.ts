import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  splitSqlStatements,
  classifyStatement,
  orderTablesByReferences,
  dumpDatabase,
  restoreSql,
} = require('../../scripts/backup-sql.cjs');
const { createClient } = require('../../node_modules/@libsql/client/lib-cjs/node.js');

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'konto-backup-test-'));
}

function localClient(dir, name) {
  return createClient({ url: `file:${path.join(dir, name)}` });
}

const SOURCE_SCHEMA = `
  CREATE TABLE users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE
  );
  CREATE TABLE companies (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    name TEXT NOT NULL
  );
  CREATE TABLE bank_accounts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER REFERENCES users(id),
    company_id INTEGER REFERENCES companies(id),
    name TEXT NOT NULL
  );
  CREATE TABLE invoices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    company_id INTEGER NOT NULL REFERENCES companies(id),
    label TEXT
  );
  CREATE TABLE transactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    bank_account_id INTEGER NOT NULL REFERENCES bank_accounts(id),
    invoice_id INTEGER REFERENCES invoices(id),
    label TEXT
  );
  CREATE TABLE assets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT
  );
  CREATE TABLE asset_costs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    asset_id INTEGER NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
    amount REAL
  );
`;

const SOURCE_DATA = `
  INSERT INTO users (id, email) VALUES (1, 'a@example.test');
  INSERT INTO companies (id, user_id, name) VALUES (1, 1, 'Example Co');
  INSERT INTO bank_accounts (id, user_id, company_id, name) VALUES (1, 1, 1, 'Checking');
  INSERT INTO invoices (id, company_id, label) VALUES (1, 1, 'INV-1');
  INSERT INTO transactions (id, bank_account_id, invoice_id, label)
    VALUES (1, 1, 1, 'hello; ''quoted'' -- not a comment /* nope */
second line');
  INSERT INTO assets (id, name) VALUES (1, 'House');
  INSERT INTO asset_costs (id, asset_id, amount) VALUES (1, 1, 42.5);
`;

describe('orderTablesByReferences', () => {
  it('puts parents before children and breaks ties alphabetically', () => {
    const order = orderTablesByReferences(
      ['asset_costs', 'assets', 'bank_accounts', 'companies', 'invoices', 'transactions', 'users'],
      {
        users: [],
        companies: ['users'],
        bank_accounts: ['users', 'companies'],
        invoices: ['companies'],
        transactions: ['bank_accounts', 'invoices'],
        assets: [],
        asset_costs: ['assets'],
      }
    );
    expect(order.indexOf('users')).toBeLessThan(order.indexOf('companies'));
    expect(order.indexOf('companies')).toBeLessThan(order.indexOf('bank_accounts'));
    expect(order.indexOf('companies')).toBeLessThan(order.indexOf('invoices'));
    expect(order.indexOf('bank_accounts')).toBeLessThan(order.indexOf('transactions'));
    expect(order.indexOf('invoices')).toBeLessThan(order.indexOf('transactions'));
    expect(order.indexOf('assets')).toBeLessThan(order.indexOf('asset_costs'));
    expect(order).toEqual([
      'assets',
      'users',
      'asset_costs',
      'companies',
      'bank_accounts',
      'invoices',
      'transactions',
    ]);
  });

  it('ignores self references and references to unknown tables', () => {
    const order = orderTablesByReferences(['a', 'b'], { a: ['a', 'missing'], b: ['a'] });
    expect(order).toEqual(['a', 'b']);
  });
});

describe('splitSqlStatements / classifyStatement', () => {
  it('keeps semicolons inside strings and comments', () => {
    const sql = `
      -- comment; with; semicolons
      INSERT INTO t (label) VALUES ('a;b');
      /* block; comment */
      INSERT INTO t (label) VALUES ('it''s; fine');
    `;
    const stmts = splitSqlStatements(sql);
    expect(stmts).toHaveLength(2);
    expect(classifyStatement(stmts[0])).toEqual({ kind: 'insert', table: 't' });
    expect(classifyStatement(stmts[1])).toEqual({ kind: 'insert', table: 't' });
    expect(stmts[1]).toContain("'it''s; fine'");
  });

  it('keeps a trigger body (with CASE ... END) as one statement', () => {
    const sql = `
      CREATE TRIGGER trg AFTER UPDATE ON x BEGIN
        UPDATE y SET z = CASE WHEN NEW.z = 1 THEN 'a;b' ELSE 'c' END;
        DELETE FROM y WHERE z = 'END;';
      END;
      INSERT INTO x VALUES (1);
    `;
    const stmts = splitSqlStatements(sql);
    expect(stmts).toHaveLength(2);
    expect(classifyStatement(stmts[0])).toEqual({ kind: 'trigger', table: null });
    expect(classifyStatement(stmts[1])).toEqual({ kind: 'insert', table: 'x' });
  });

  it('classifies schema statements and skips sqlite_sequence', () => {
    expect(classifyStatement('CREATE TABLE "users" (id INTEGER)')).toEqual({
      kind: 'table',
      table: 'users',
    });
    expect(classifyStatement('CREATE UNIQUE INDEX idx_x ON users(email)')).toEqual({
      kind: 'index',
      table: null,
    });
    expect(classifyStatement('CREATE VIEW v AS SELECT * FROM users')).toEqual({
      kind: 'view',
      table: null,
    });
    expect(classifyStatement('CREATE TABLE sqlite_sequence(name,seq)')).toEqual({
      kind: 'empty',
      table: null,
    });
    expect(classifyStatement('INSERT INTO "main"."users" (id) VALUES (1)')).toEqual({
      kind: 'insert',
      table: 'users',
    });
  });
});

describe('backup and restore round trip', () => {
  it('dumps ordered SQL and restores every row into an empty database', async () => {
    const dir = tempDir();
    const src = localClient(dir, 'src.db');
    const dst = localClient(dir, 'dst.db');
    try {
      await src.executeMultiple(SOURCE_SCHEMA + SOURCE_DATA);
      await src.execute('CREATE UNIQUE INDEX idx_bank_accounts_name ON bank_accounts(name)');
      await src.execute('CREATE INDEX idx_transactions_invoice ON transactions(invoice_id)');
      await src.execute('CREATE TABLE audit_notes (note TEXT)');
      await src.execute(`
        CREATE TRIGGER trg_audit AFTER INSERT ON transactions BEGIN
          INSERT INTO audit_notes (note) VALUES (NEW.label);
        END
      `);

      const dump = await dumpDatabase(src);

      // Schema phase, then data, then indexes/triggers.
      expect(dump.indexOf('CREATE TABLE users')).toBeGreaterThan(-1);
      expect(dump.indexOf('CREATE TABLE users')).toBeLessThan(dump.indexOf('CREATE TABLE companies'));
      expect(dump.indexOf('CREATE TABLE companies')).toBeLessThan(dump.indexOf('CREATE TABLE bank_accounts'));
      expect(dump.indexOf('CREATE TABLE assets')).toBeLessThan(dump.indexOf('CREATE TABLE asset_costs'));
      const lastTable = Math.max(
        dump.indexOf('CREATE TABLE users'),
        dump.indexOf('CREATE TABLE companies'),
        dump.indexOf('CREATE TABLE bank_accounts'),
        dump.indexOf('CREATE TABLE invoices'),
        dump.indexOf('CREATE TABLE transactions'),
        dump.indexOf('CREATE TABLE assets'),
        dump.indexOf('CREATE TABLE asset_costs'),
        dump.indexOf('CREATE TABLE audit_notes')
      );
      const firstInsert = dump.indexOf('INSERT INTO');
      expect(firstInsert).toBeGreaterThan(lastTable);
      expect(dump.indexOf('INSERT INTO "users"')).toBeLessThan(dump.indexOf('INSERT INTO "bank_accounts"'));
      expect(dump.indexOf('INSERT INTO "assets"')).toBeLessThan(dump.indexOf('INSERT INTO "asset_costs"'));
      expect(dump.indexOf('INSERT INTO "bank_accounts"')).toBeLessThan(dump.indexOf('INSERT INTO "transactions"'));
      const lastInsert = dump.indexOf('INSERT INTO "asset_costs"');
      const triggerPos = dump.indexOf('CREATE TRIGGER trg_audit');
      expect(dump.indexOf('CREATE UNIQUE INDEX idx_bank_accounts_name')).toBeGreaterThan(lastInsert);
      expect(dump.indexOf('CREATE INDEX idx_transactions_invoice')).toBeGreaterThan(lastInsert);
      expect(dump.indexOf('CREATE UNIQUE INDEX idx_bank_accounts_name')).toBeLessThan(triggerPos);
      expect(dump.indexOf('CREATE INDEX idx_transactions_invoice')).toBeLessThan(triggerPos);
      expect(triggerPos).toBeGreaterThan(lastInsert);
      expect(dump).not.toContain('sqlite_sequence');

      const stats = await restoreSql(dst, dump, { log: () => {} });
      expect(stats.errors).toBe(0);
      expect(stats.skipped).toBe(0);

      for (const [table, expected] of [
        ['users', 1],
        ['companies', 1],
        ['bank_accounts', 1],
        ['invoices', 1],
        ['transactions', 1],
        ['assets', 1],
        ['asset_costs', 1],
        ['audit_notes', 0],
      ] as const) {
        const r = await dst.execute(`SELECT COUNT(*) AS n FROM "${table}"`);
        expect(Number(r.rows[0].n), table).toBe(expected);
      }

      const tx = await dst.execute('SELECT label FROM transactions WHERE id = 1');
      const expectedLabel = "hello; 'quoted' -- not a comment /* nope */\nsecond line";
      expect(tx.rows[0].label).toBe(expectedLabel);

      const idx = await dst.execute(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_%' ORDER BY name"
      );
      expect(idx.rows.map((r: any) => r.name)).toEqual([
        'idx_bank_accounts_name',
        'idx_transactions_invoice',
      ]);

      // Trigger was created after the data insert, so it did not fire during
      // the restore, and it still works afterwards.
      await dst.execute(
        "INSERT INTO transactions (id, bank_account_id, invoice_id, label) VALUES (2, 1, 1, 'NEW;ROW')"
      );
      const notes = await dst.execute('SELECT note FROM audit_notes');
      expect(notes.rows.map((r: any) => r.note)).toEqual(['NEW;ROW']);

      // Append mode: a second restore skips every existing row without errors.
      const again = await restoreSql(dst, dump, { log: () => {} });
      expect(again.errors).toBe(0);
      expect(again.skipped).toBeGreaterThan(0);
      const count = await dst.execute('SELECT COUNT(*) AS n FROM transactions');
      expect(Number(count.rows[0].n)).toBe(2);
    } finally {
      await src.close();
      await dst.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('restores an old, unordered backup file in one pass', async () => {
    const dir = tempDir();
    const dst = localClient(dir, 'dst.db');
    try {
      // Shape of backups written before the ordering fix: schema and data
      // sorted alphabetically, index before its table, sqlite_sequence row,
      // child rows before parent rows.
      const oldDump = `
        CREATE TABLE asset_costs (id INTEGER PRIMARY KEY AUTOINCREMENT, asset_id INTEGER NOT NULL REFERENCES assets(id) ON DELETE CASCADE, amount REAL);
        CREATE TABLE assets (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT);
        CREATE TABLE bank_accounts (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER REFERENCES users(id), name TEXT NOT NULL);
        CREATE INDEX idx_bank_accounts_name ON bank_accounts(name);
        CREATE TABLE companies (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id), name TEXT NOT NULL);
        CREATE INDEX idx_transactions_label ON transactions(label);
        CREATE TABLE transactions (id INTEGER PRIMARY KEY AUTOINCREMENT, bank_account_id INTEGER NOT NULL REFERENCES bank_accounts(id), label TEXT);
        CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL UNIQUE);
        CREATE TABLE sqlite_sequence(name,seq);
        INSERT INTO "asset_costs" ("id","asset_id","amount") VALUES (1,1,5);
        INSERT INTO "assets" ("id","name") VALUES (1,'House');
        INSERT INTO "bank_accounts" ("id","user_id","name") VALUES (1,1,'Checking');
        INSERT INTO "companies" ("id","user_id","name") VALUES (1,1,'Example Co');
        INSERT INTO "transactions" ("id","bank_account_id","label") VALUES (1,1,'Old; row');
        INSERT INTO "users" ("id","email") VALUES (1,'a@example.test');
      `;
      const stats = await restoreSql(dst, oldDump, { log: () => {} });
      expect(stats.errors).toBe(0);
      expect(stats.skipped).toBe(0);

      const r = await dst.execute(`
        SELECT
          (SELECT COUNT(*) FROM users) AS users,
          (SELECT COUNT(*) FROM companies) AS companies,
          (SELECT COUNT(*) FROM bank_accounts) AS accounts,
          (SELECT COUNT(*) FROM assets) AS assets,
          (SELECT COUNT(*) FROM asset_costs) AS costs,
          (SELECT COUNT(*) FROM transactions) AS txs
      `);
      const row = r.rows[0] as any;
      expect(Number(row.users)).toBe(1);
      expect(Number(row.companies)).toBe(1);
      expect(Number(row.accounts)).toBe(1);
      expect(Number(row.assets)).toBe(1);
      expect(Number(row.costs)).toBe(1);
      expect(Number(row.txs)).toBe(1);
      const tx = await dst.execute('SELECT label FROM transactions WHERE id = 1');
      expect(tx.rows[0].label).toBe('Old; row');
      const idx = await dst.execute(
        "SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'index' AND name = 'idx_transactions_label'"
      );
      expect(Number(idx.rows[0].n)).toBe(1);
    } finally {
      await dst.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('reads the whole dump inside one read transaction (consistent snapshot)', async () => {
    const dir = tempDir();
    const real = localClient(dir, 'src.db');
    try {
      await real.executeMultiple(`
        CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT);
        CREATE TABLE companies (id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES users(id));
        INSERT INTO users VALUES (1, 'a@example.test');
        INSERT INTO companies VALUES (1, 1);
      `);
      let transactionCalls = 0;
      let transactionMode: string | undefined;
      let directExecute = 0;
      const wrapped = {
        async transaction(mode?: string) {
          transactionCalls++;
          transactionMode = mode;
          return real.transaction(mode as any);
        },
        execute(...args: any[]) {
          directExecute++;
          return (real as any).execute(...args);
        },
      };
      const dump = await dumpDatabase(wrapped);
      expect(transactionCalls).toBe(1);
      expect(transactionMode).toBe('read');
      expect(directExecute).toBe(0);
      expect(dump).toContain('INSERT INTO "users"');
      expect(dump).toContain('INSERT INTO "companies"');
    } finally {
      await real.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('reports a failed CREATE UNIQUE INDEX as an error, not a skipped duplicate', async () => {
    const dir = tempDir();
    const dst = localClient(dir, 'dst.db');
    try {
      await dst.execute('CREATE TABLE t (id INTEGER PRIMARY KEY, code TEXT)');
      await dst.execute("INSERT INTO t VALUES (1, 'dup'), (2, 'dup')");
      const dump = `
        CREATE TABLE t (id INTEGER PRIMARY KEY, code TEXT);
        CREATE UNIQUE INDEX idx_t_code ON t(code);
      `;
      const stats = await restoreSql(dst, dump, { log: () => {} });
      expect(stats.errors).toBe(1);
      const idx = await dst.execute(
        "SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'index' AND name = 'idx_t_code'"
      );
      expect(Number(idx.rows[0].n)).toBe(0);
    } finally {
      await dst.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('reports foreign key violations as errors instead of skipping rows', async () => {
    const dir = tempDir();
    const dst = localClient(dir, 'dst.db');
    try {
      const dump = `
        CREATE TABLE parent (id INTEGER PRIMARY KEY);
        CREATE TABLE child (id INTEGER PRIMARY KEY, parent_id INTEGER REFERENCES parent(id));
        INSERT INTO child (id, parent_id) VALUES (1, 999);
      `;
      const stats = await restoreSql(dst, dump, { log: () => {} });
      expect(stats.errors).toBe(1);
      const r = await dst.execute('SELECT COUNT(*) AS n FROM child');
      expect(Number(r.rows[0].n)).toBe(0);
    } finally {
      await dst.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
