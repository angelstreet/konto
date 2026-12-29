import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';

process.env.TURSO_DATABASE_URL = ':memory:';
process.env.DB_ENCRYPTION_KEY = 'ef'.repeat(32);
delete process.env.CLERK_SECRET_KEY;

let db: any;
let app: Hono;
type Rows = { company: number; account: number; wallet: number; transaction: number; income: number; invoice: number };
let mine: Rows;
let theirs: Rows;

const call = (method: string, path: string, body?: unknown) => app.request(path, {
  method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
});
const insert = async (sql: string, args: unknown[]) => Number((await db.execute({ sql, args })).lastInsertRowid);
const row = async (table: string, id: number) => (await db.execute({ sql: `SELECT * FROM ${table} WHERE id = ?`, args: [id] })).rows[0];
const seed = async (user: number): Promise<Rows> => {
  const company = await insert("INSERT INTO companies (user_id, name) VALUES (?, 'Société Test')", [user]);
  const account = await insert("INSERT INTO bank_accounts (user_id, name, type, balance) VALUES (?, 'Compte Test', 'checking', 100)", [user]);
  const wallet = await insert("INSERT INTO bank_accounts (user_id, provider, name, type, balance, blockchain_network, blockchain_address) VALUES (?, 'blockchain', 'Wallet Test', 'investment', 1, 'bitcoin', 'test-address')", [user]);
  const transaction = await insert("INSERT INTO transactions (bank_account_id, date, amount, label) VALUES (?, '2026-01-02', -42, 'CARTE TEST')", [account]);
  const income = await insert("INSERT INTO income_entries (user_id, year, employer, gross_annual) VALUES (?, 2025, 'Employeur Test', 1000)", [user]);
  const invoice = await insert("INSERT INTO invoice_cache (user_id, transaction_id, drive_file_id, filename) VALUES (?, ?, ?, 'test.pdf')", [user, transaction, `file-${user}`]);
  return { company, account, wallet, transaction, income, invoice };
};

beforeAll(async () => {
  const database = await import('../../backend/src/db');
  db = database.default;
  await database.initDatabase();
  await database.migrateDatabase();
  const { getUserId } = await import('../../backend/src/shared');
  app = new Hono();
  app.get('/whoami', async (c) => c.json(await getUserId(c)));
  for (const name of ['patrimoine', 'crypto', 'drive']) app.route('', (await import(`../../backend/src/routes/${name}.ts`)).default);
  mine = await seed(await (await app.request('/whoami')).json() as number);
  theirs = await seed(await insert("INSERT INTO users (email, name) VALUES ('other@example.test', 'Other')", []));
}, 60_000);
afterEach(() => vi.unstubAllGlobals());

const entry = { year: 2025, employer: 'Changed', gross_annual: 2 };

describe("another user's rows", () => {
  const cases: [string, string, () => string, () => unknown, () => [string, number]][] = [
    ['set a balance', 'POST', () => `/api/accounts/${theirs.account}/update-balance`, () => ({ balance: 5 }), () => ['bank_accounts', theirs.account]],
    ['sync a wallet', 'POST', () => `/api/accounts/${theirs.wallet}/sync-blockchain`, () => undefined, () => ['bank_accounts', theirs.wallet]],
    ['edit an income', 'PUT', () => `/api/income/${theirs.income}`, () => entry, () => ['income_entries', theirs.income]],
    ['delete an income', 'DELETE', () => `/api/income/${theirs.income}`, () => undefined, () => ['income_entries', theirs.income]],
    ['match an invoice', 'POST', () => `/api/invoices/${theirs.invoice}/match`, () => ({ transaction_id: mine.transaction }), () => ['invoice_cache', theirs.invoice]],
    ['unmatch an invoice', 'POST', () => `/api/invoices/${theirs.invoice}/unmatch`, () => undefined, () => ['invoice_cache', theirs.invoice]],
    ['delete an invoice', 'DELETE', () => `/api/invoices/${theirs.invoice}`, () => undefined, () => ['invoice_cache', theirs.invoice]],
  ];
  it.each(cases)('cannot %s', async (_name, method, path, body, target) => {
    const fetched = vi.fn(async () => new Response('', { status: 503 }));
    vi.stubGlobal('fetch', fetched);
    const before = await row(...target());
    const res = await call(method, path(), body());
    expect(res.status).toBe(404);
    expect(await row(...target())).toEqual(before);
    expect(fetched).not.toHaveBeenCalled();
  });

  it("cannot be linked to the caller's own rows", async () => {
    expect((await call('POST', `/api/invoices/${mine.invoice}/match`, { transaction_id: theirs.transaction })).status).toBe(400);
    expect((await call('PUT', `/api/income/${mine.income}`, { ...entry, company_id: theirs.company })).status).toBe(400);
    expect((await call('POST', '/api/income', { ...entry, company_id: theirs.company })).status).toBe(400);
    expect((await row('invoice_cache', mine.invoice)).transaction_id).toBe(mine.transaction);
    expect((await row('income_entries', mine.income)).employer).toBe('Employeur Test');
  });
});

describe("the caller's own rows", () => {
  it('can still be changed', async () => {
    const res = await call('POST', `/api/accounts/${mine.account}/update-balance`, { balance: 5 });
    expect([res.status, (await res.json() as any).balance]).toEqual([200, 5]);
    expect((await call('POST', `/api/invoices/${mine.invoice}/unmatch`)).status).toBe(200);
    expect((await row('invoice_cache', mine.invoice)).transaction_id).toBeNull();
    expect((await call('POST', `/api/invoices/${mine.invoice}/match`, { transaction_id: mine.transaction })).status).toBe(200);
    expect((await row('invoice_cache', mine.invoice)).transaction_id).toBe(mine.transaction);
    expect((await call('DELETE', `/api/invoices/${mine.invoice}`)).status).toBe(200);
    expect((await call('PUT', `/api/income/${mine.income}`, { ...entry, company_id: mine.company })).status).toBe(200);
    expect(await row('income_entries', mine.income)).toMatchObject({ employer: 'Changed', company_id: mine.company });
    expect((await call('DELETE', `/api/income/${mine.income}`)).status).toBe(200);
    expect(await row('income_entries', mine.income)).toBeUndefined();
  });
});
