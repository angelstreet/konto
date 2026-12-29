import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';

process.env.TURSO_DATABASE_URL = ':memory:';
process.env.DB_ENCRYPTION_KEY = 'ef'.repeat(32);
delete process.env.CLERK_SECRET_KEY;

let db: any;
let app: Hono;
type Rows = { company: number; account: number; wallet: number; transaction: number; income: number; invoice: number; asset: number; loan: number; free: number };
let mine: Rows;
let theirs: Rows;
let me = 0;
let other = 0;
let caller: { apiKeyUserId?: number; apiKeyScope?: string } = {};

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
  const asset = await insert("INSERT INTO assets (user_id, type, name) VALUES (?, 'real_estate', 'Bien Test')", [user]);
  const loan = await insert("INSERT INTO bank_accounts (user_id, company_id, name, type, balance) VALUES (?, ?, 'Prêt Test', 'loan', -777)", [user, company]);
  const business = await insert("INSERT INTO bank_accounts (user_id, company_id, name, type) VALUES (?, ?, 'Compte Pro Test', 'checking')", [user, company]);
  const free = await insert("INSERT INTO transactions (bank_account_id, date, amount, label) VALUES (?, '2025-03-04', -55.5, 'FOURNISSEUR TEST')", [business]);
  return { company, account, wallet, transaction, income, invoice, asset, loan, free };
};

beforeAll(async () => {
  const database = await import('../../backend/src/db');
  db = database.default;
  await database.initDatabase();
  await database.migrateDatabase();
  const { getUserId } = await import('../../backend/src/shared');
  app = new Hono();
  app.use('*', async (c: any, next) => { Object.assign(c, caller); await next(); });
  app.get('/whoami', async (c) => c.json(await getUserId(c)));
  for (const name of ['patrimoine', 'crypto', 'drive', 'investments', 'loans', 'users', 'api_v1']) app.route('', (await import(`../../backend/src/routes/${name}.ts`)).default);
  me = await (await app.request('/whoami')).json() as number;
  other = await insert("INSERT INTO users (email, name) VALUES ('other@example.test', 'Other')", []);
  // Theirs come first, so a query that forgets the user finds them first.
  theirs = await seed(other);
  mine = await seed(me);
}, 60_000);
afterEach(() => { caller = {}; vi.unstubAllGlobals(); });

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

describe('lists and totals', () => {
  it("export only the caller's transactions", async () => {
    const { transactions } = await (await call('GET', '/api/export')).json() as any;
    const ids = transactions.map((t: any) => t.id);
    expect(ids).toEqual(expect.arrayContaining([mine.transaction, mine.free]));
    expect(ids).not.toContain(theirs.transaction);
    expect(ids).not.toContain(theirs.free);
  });

  it("show nothing for another user's company", async () => {
    const list = (company: number) => call('GET', `/api/invoices/transactions?company_id=${company}&year=2025`).then((r) => r.json()) as Promise<any[]>;
    expect((await list(mine.company)).map((t) => t.id)).toEqual([mine.free]);
    expect(await list(theirs.company)).toEqual([]);
    const stats = (company: number) => call('GET', `/api/invoices/stats?company_id=${company}&year=2025`).then((r) => r.json());
    expect(await stats(mine.company)).toMatchObject({ total: 1 });
    expect(await stats(theirs.company)).toMatchObject({ total: 0 });
    expect((await call('POST', '/api/invoices/scan', { company_id: theirs.company })).status).toBe(400);
    const id = await insert("INSERT INTO invoice_cache (user_id, company_id, drive_file_id, filename, amount_ht, date) VALUES (?, ?, 'debug', 'debug.pdf', 55.5, '2025-03-04')", [me, theirs.company]);
    const [debug] = await (await call('GET', `/api/invoices/debug?company_id=${theirs.company}`)).json() as any[];
    expect(debug.nearest_transactions).toEqual([]);
    await db.execute({ sql: 'DELETE FROM invoice_cache WHERE id = ?', args: [id] });
  });

  it('hide what an old bad link points at', async () => {
    await db.execute({ sql: 'UPDATE assets SET linked_loan_account_id = ? WHERE id = ?', args: [theirs.loan, mine.asset] });
    await db.execute({ sql: 'UPDATE invoice_cache SET transaction_id = ? WHERE id = ?', args: [theirs.transaction, mine.invoice] });
    await db.execute({ sql: 'UPDATE bank_accounts SET balance = -424242 WHERE id = ?', args: [theirs.loan] });
    expect(await (await call('GET', '/api/dashboard')).text()).not.toContain('424242');
    expect(await (await call('GET', '/api/report/patrimoine')).text()).not.toContain('424242');
    const invoices = await (await call('GET', '/api/invoices')).json() as any[];
    expect(invoices.find((i) => i.id === mine.invoice)).toMatchObject({ tx_label: null, tx_amount: null });
    await db.execute({ sql: 'UPDATE assets SET linked_loan_account_id = NULL WHERE id = ?', args: [mine.asset] });
    await db.execute({ sql: 'UPDATE invoice_cache SET transaction_id = ? WHERE id = ?', args: [mine.transaction, mine.invoice] });
  });
});

describe('writes that name another row in the body', () => {
  it("refuse another user's loan, transaction or account", async () => {
    expect((await call('PATCH', `/api/assets/${mine.asset}`, { linked_loan_account_id: theirs.loan })).status).toBe(400);
    expect((await call('POST', '/api/assets', { type: 'real_estate', name: 'X', linked_loan_account_id: theirs.loan })).status).toBe(400);
    expect((await call('PATCH', `/api/loans/${theirs.loan}`, { monthly_payment: 1 })).status).toBe(404);
    expect((await db.execute({ sql: 'SELECT 1 FROM loan_details WHERE bank_account_id = ?', args: [theirs.loan] })).rows).toEqual([]);
    expect((await call('POST', '/api/invoices/link', { invoice_id: mine.invoice, transaction_id: theirs.transaction })).status).toBe(400);
    const form = new FormData();
    form.set('file', new File(['x'], 'x.pdf'));
    form.set('transaction_id', String(theirs.transaction));
    expect(await (await app.request('/api/invoices/upload', { method: 'POST', body: form })).json()).toEqual({ error: 'Unknown transaction' });
  });

  it("accept the caller's own", async () => {
    expect((await call('PATCH', `/api/assets/${mine.asset}`, { linked_loan_account_id: mine.loan })).status).toBe(200);
    expect((await call('PATCH', `/api/assets/${mine.asset}`, { linked_loan_account_id: null })).status).toBe(200);
    expect((await call('PATCH', `/api/loans/${mine.loan}`, { monthly_payment: 1 })).status).toBe(200);
    expect((await call('POST', '/api/invoices/link', { invoice_id: mine.invoice, transaction_id: mine.transaction })).status).toBe(200);
  });

  it("import only into the caller's accounts", async () => {
    const tx = (account: number, label: string) => ({ bank_account_id: account, date: '2024-01-01', amount: 1, label, category: null });
    const res = await call('POST', '/api/import', {
      version: 1, companies: [],
      bank_accounts: [{ company_id: theirs.company, provider: 'manual', provider_account_id: null, name: 'Import Test', custom_name: null, bank_name: null, account_number: null, iban: null, balance: 0, hidden: 0, last_sync: null, type: 'checking', usage: 'personal' }],
      transactions: [tx(theirs.account, 'IMPORT THEIRS'), tx(mine.account, 'IMPORT MINE')],
      assets: [{ type: 'other', name: 'Import Asset', purchase_price: null, purchase_date: null, current_value: null, current_value_date: null, photo_url: null, linked_loan_account_id: theirs.loan, notes: null }],
    });
    expect((await res.json() as any).imported).toMatchObject({ transactions: 1, assets: 1 });
    const labels = await db.execute("SELECT label FROM transactions WHERE label LIKE 'IMPORT%'");
    expect(labels.rows.map((r: any) => r.label)).toEqual(['IMPORT MINE']);
    expect((await db.execute("SELECT linked_loan_account_id l FROM assets WHERE name = 'Import Asset'")).rows[0].l).toBeNull();
    expect((await db.execute("SELECT company_id c FROM bank_accounts WHERE name = 'Import Test'")).rows[0].c).toBeNull();
  });
});

describe('an invoice scan', () => {
  it("matches the caller's transactions only and hides its progress from others", async () => {
    const { encrypt } = await import('../../backend/src/crypto');
    await db.execute({ sql: "INSERT INTO drive_connections (user_id, access_token, token_expiry, status) VALUES (?, ?, '2099-01-01', 'active')", args: [me, encrypt('test')] });
    vi.stubGlobal('fetch', async (input: any) => String(input).includes('alt=media') ? new Response('not a pdf')
      : String(input).startsWith('https://www.googleapis.com/drive/v3/files?') ? Response.json({ files: [{ id: 'scan-file', name: '2025-03-04_FOURNISSEUR_55.50EUR.pdf', modifiedTime: '2025-03-04T00:00:00Z' }] })
      : new Response('', { status: 503 }));
    const { scan_id } = await (await call('POST', '/api/invoices/scan', {})).json() as any;
    const poll = () => call('GET', `/api/invoices/scan/${scan_id}`);
    await vi.waitFor(async () => expect((await (await poll()).json() as any).status).toBe('done'), { timeout: 15_000, interval: 50 });
    const saved = (await db.execute("SELECT * FROM invoice_cache WHERE drive_file_id = 'scan-file'")).rows[0];
    expect(saved.transaction_id).toBe(mine.free);
    caller = { apiKeyUserId: other };
    expect((await poll()).status).toBe(404);
  }, 20_000);
});

describe('routes that covered every user', () => {
  it('list only the caller', async () => {
    const users = await (await call('GET', '/api/users')).json() as any[];
    expect(users.map((u) => u.id)).toEqual([me]);
  });

  it('keep cross-user statistics to admins, old keys included', async () => {
    const paths = ['demographics', 'categories', 'investments', 'subscriptions'];
    const statuses = () => Promise.all(paths.map(async (p) => (await call('GET', `/api/v1/analytics/${p}`)).status));
    const create = async () => (await call('POST', '/api/settings/api-keys', { name: 'Test', scope: 'analytics' })).status;
    caller = { apiKeyUserId: other, apiKeyScope: 'analytics' };
    expect(await statuses()).toEqual([403, 403, 403, 403]);
    expect(await create()).toBe(403);
    await db.execute({ sql: "UPDATE users SET role = 'admin' WHERE id = ?", args: [other] });
    expect(await statuses()).toEqual([200, 200, 200, 200]);
    expect(await create()).toBe(200);
    await db.execute({ sql: "UPDATE users SET role = 'user' WHERE id = ?", args: [other] });
  });

  it("estimate only the caller's properties", async () => {
    vi.stubGlobal('fetch', async () => new Response('', { status: 503 }));
    await db.execute({ sql: "UPDATE assets SET citycode = '00000', surface = 10 WHERE id IN (?, ?)", args: [mine.asset, theirs.asset] });
    expect(await (await call('POST', '/api/estimation/refresh-all')).json()).toMatchObject({ scanned: 1 });
  });

  it('give each user their own row for a shared Coinbase account', async () => {
    const { encrypt } = await import('../../backend/src/crypto');
    const shared = await insert("INSERT INTO bank_accounts (user_id, provider, provider_account_id, name, balance) VALUES (?, 'coinbase', 'shared', 'Wallet', 1)", [other]);
    await insert("INSERT INTO coinbase_connections (user_id, access_token, refresh_token, expires_at, status) VALUES (?, ?, ?, '2099-01-01', 'active')", [me, encrypt('test'), encrypt('test')]);
    vi.stubGlobal('fetch', async () => Response.json({ data: [{ id: 'shared', name: 'Wallet', balance: { amount: '7', currency: 'BTC' } }] }));
    expect((await call('POST', '/api/coinbase/sync')).status).toBe(200);
    expect((await row('bank_accounts', shared)).balance).toBe(1);
    const own = await db.execute({ sql: "SELECT balance FROM bank_accounts WHERE provider_account_id = 'shared' AND user_id = ?", args: [me] });
    expect(own.rows.map((r: any) => r.balance)).toEqual([7]);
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
