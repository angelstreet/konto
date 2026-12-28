import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Self-contained API tests for unknown loan details (issue #27).
// Temp libsql file + synthetic fixtures only; never touches production.

let app: any;
let db: any;
let inferAndPersistLoanDetails: (userId: number) => Promise<void>;
let upsertPowensLoanDetails: (userId: number, bankAccountId: number, fields: any) => Promise<void>;
let tempDir: string;
let user: number;

async function req(path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers || {});
  headers.set('x-test-user', 'loan-unknown-user');
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  const res = await app.request(path, { ...init, headers });
  const text = await res.text();
  let body: any = null;
  try { body = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, body, text };
}

async function seedLoan(balance: number, name: string): Promise<number> {
  const res = await db.execute({
    sql: `INSERT INTO bank_accounts (user_id, provider, name, bank_name, type, usage, balance)
          VALUES (?, 'test', ?, 'Test Bank', 'loan', 'personal', ?)`,
    args: [user, name, balance],
  });
  return Number(res.lastInsertRowid);
}

async function seedDetails(loanId: number, fields: Record<string, any>) {
  const cols = ['user_id', 'bank_account_id', ...Object.keys(fields)];
  const vals = [user, loanId, ...Object.values(fields)];
  await db.execute({
    sql: `INSERT INTO loan_details (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
    args: vals,
  });
}

async function seedLoanDetails(balance: number, name: string, fields: Record<string, any>): Promise<number> {
  const id = await seedLoan(balance, name);
  await seedDetails(id, fields);
  return id;
}

async function seedInstallmentTx(loanId: number, monthsAgoList: number[], amount = 300) {
  const now = new Date();
  for (const monthsAgo of monthsAgoList) {
    const d = new Date(now.getFullYear(), now.getMonth() - monthsAgo, 5);
    const iso = d.toISOString().slice(0, 10);
    await db.execute({
      sql: `INSERT INTO transactions (bank_account_id, date, amount, label, tx_hash)
            VALUES (?, ?, ?, 'PRLV ECHEANCE PRET', ?)`,
      args: [loanId, iso, -amount, `${loanId}-${iso}`],
    });
  }
}

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'konto-loans-unknown-'));
  process.env.TURSO_DATABASE_URL = `file:${join(tempDir, 'test.db')}`;
  delete process.env.TURSO_AUTH_TOKEN;

  const dbMod = await import('../../backend/src/db.js');
  db = dbMod.default;
  await dbMod.initDatabase();
  await dbMod.migrateDatabase();
  user = await dbMod.ensureUser('loan-unknown-user');

  const loansRoutes = (await import('../../backend/src/routes/loans.js')).default;
  const apiV1Routes = (await import('../../backend/src/routes/api_v1.js')).default;
  const patrimoineRoutes = (await import('../../backend/src/routes/patrimoine.js')).default;
  const loanDetailsMod = await import('../../backend/src/loanDetails.js');
  ({ inferAndPersistLoanDetails } = await import('../../backend/src/routes/loans.js'));
  ({ upsertPowensLoanDetails } = loanDetailsMod);

  const { Hono } = await import('hono');
  app = new Hono();
  app.use('*', async (c: any, next: any) => {
    const u = c.req.header('x-test-user');
    if (u) (c as any).clerkUserId = u;
    await next();
  });
  app.route('', loansRoutes);
  app.route('', apiV1Routes);
  app.route('', patrimoineRoutes);
});

afterAll(() => {
  try { rmSync(tempDir, { recursive: true, force: true }); } catch { /* ignore */ }
});

describe('unknown principal and rate', () => {
  let unknownLoan: number;
  let knownLoan: number;

  beforeAll(async () => {
    unknownLoan = await seedLoanDetails(-8000, 'Unknown Loan', {
      source: 'powens', monthly_payment: 200, installments_paid: 4,
    });
    knownLoan = await seedLoanDetails(-60000, 'Known Loan', {
      source: 'powens', principal_amount: 100000, interest_rate: 2.5,
      start_date: '2020-01-01', end_date: '2030-01-01', duration_months: 120,
      monthly_payment: 900, insurance_monthly: 30, installments_paid: 24,
    });
  });

  it('returns repaid_pct null and repaid_capital null when principal is unknown', async () => {
    const list = await req('/api/loans');
    expect(list.status).toBe(200);
    const loan = list.body.loans.find((l: any) => l.loan_id === unknownLoan);
    expect(loan.principal_amount).toBeNull();
    expect(loan.repaid_pct).toBeNull();
    expect(loan.repaid_capital).toBeNull();
    expect(loan.interest_rate).toBeNull();
    expect(loan.monthly_breakdown.capital).toBeNull();
    expect(loan.monthly_breakdown.interest).toBeNull();
    expect(loan.installments_paid).toBe(4);
  });

  it('detail totals stay null instead of implying 0 % repaid', async () => {
    const res = await req(`/api/loans/${unknownLoan}`);
    expect(res.status).toBe(200);
    expect(res.text).not.toContain('NaN');
    expect(res.body.loan.repaid_pct).toBeNull();
    expect(res.body.loan.interest_rate).toBeNull();
    expect(res.body.monthly_breakdown.interest).toBeNull();
    expect(res.body.monthly_breakdown.capital).toBeNull();
    expect(res.body.totals.capital_total).toBeNull();
    expect(res.body.totals.loan_cost).toBeNull();
    expect(res.body.totals.repaid_total).toBeNull();
    expect(res.body.totals.repaid_capital).toBeNull();
    expect(res.body.totals.remaining_pct).toBeNull();
  });

  it('computes repaid_pct from a user-entered principal', async () => {
    const list = await req('/api/loans');
    const loan = list.body.loans.find((l: any) => l.loan_id === knownLoan);
    expect(loan.principal_amount).toBe(100000);
    expect(loan.repaid_pct).toBe(40);
    expect(loan.repaid_capital).toBe(40000);
    expect(loan.interest_rate).toBe(2.5);
  });

  it('excludes unknown rates from summary.avg_rate and sums only known breakdown parts', async () => {
    const res = await req('/api/loans?scope=all');
    // All loans for this user include the unknown one; avg_rate must only weight known rates.
    const known = res.body.loans.filter((l: any) => l.principal_amount != null || l.interest_rate != null);
    expect(known.length).toBeGreaterThan(0);
    expect(res.body.summary.avg_rate).toBe(2.5);
    // monthly interest only from the known loan: 60000 * 2.5% / 12 = 125
    expect(res.body.summary.monthly_breakdown.interest).toBe(125);
  });

  it('returns null summary averages when no loan has a known rate', async () => {
    const otherUser = await (await import('../../backend/src/db.js')).ensureUser('loan-unknown-user-b');
    await db.execute({
      sql: `INSERT INTO bank_accounts (user_id, provider, name, type, usage, balance)
            VALUES (?, 'test', 'Lonely Unknown', 'loan', 'personal', -5000)`,
      args: [otherUser],
    });
    const res = await app.request('/api/loans', { headers: { 'x-test-user': 'loan-unknown-user-b' } });
    const body = await res.json();
    expect(body.summary.avg_rate).toBeNull();
    expect(body.summary.monthly_breakdown.capital).toBeNull();
    expect(body.summary.monthly_breakdown.interest).toBeNull();
    expect(body.loans[0].repaid_pct).toBeNull();
  });

  it('user PATCH marks the loan manual and inference/Powens never overwrite it', async () => {
    const patch = await req(`/api/loans/${unknownLoan}`, {
      method: 'PATCH',
      body: JSON.stringify({ principal_amount: 12000, interest_rate: 4.2, start_date: '2022-01-01' }),
    });
    expect(patch.status).toBe(200);

    let row = (await db.execute({ sql: 'SELECT * FROM loan_details WHERE bank_account_id = ?', args: [unknownLoan] })).rows[0] as any;
    expect(row.source).toBe('manual');
    expect(Number(row.principal_amount)).toBe(12000);
    expect(Number(row.interest_rate)).toBe(4.2);

    const detail = await req(`/api/loans/${unknownLoan}`);
    expect(detail.body.loan.interest_rate).toBe(4.2);
    // (12000 - 8000) / 12000 = 33.33 %
    expect(detail.body.loan.repaid_pct).toBe(33.33);

    await inferAndPersistLoanDetails(user);
    await upsertPowensLoanDetails(user, unknownLoan, {
      principal_amount: 99999, interest_rate: 9.9, start_date: '1999-01-01', end_date: '2099-01-01',
    });

    row = (await db.execute({ sql: 'SELECT * FROM loan_details WHERE bank_account_id = ?', args: [unknownLoan] })).rows[0] as any;
    expect(row.source).toBe('manual');
    expect(Number(row.principal_amount)).toBe(12000);
    expect(Number(row.interest_rate)).toBe(4.2);
    expect(row.start_date).toBe('2022-01-01');
  });

  it('Powens upsert fills null fields but never overwrites stored values', async () => {
    const loanId = await seedLoanDetails(-40000, 'Powens Loan', {
      source: 'powens', principal_amount: 50000,
    });
    await upsertPowensLoanDetails(user, loanId, {
      principal_amount: 70000, interest_rate: 2.0, start_date: '2021-03-01', monthly_payment: 450,
    });
    const row = (await db.execute({ sql: 'SELECT * FROM loan_details WHERE bank_account_id = ?', args: [loanId] })).rows[0] as any;
    expect(Number(row.principal_amount)).toBe(50000);
    expect(Number(row.interest_rate)).toBe(2.0);
    expect(row.start_date).toBe('2021-03-01');
    expect(Number(row.monthly_payment)).toBe(450);
    expect(row.source).toBe('powens');
  });

  it('Powens upsert replaces legacy guessed fields on inferred rows', async () => {
    const loanId = await seedLoanDetails(-9000, 'Legacy Guessed', {
      source: 'estimated', principal_amount: 9000, start_date: '2026-12-01',
      end_date: '2036-12-01', duration_months: 120, interest_rate: 3.1,
    });
    await upsertPowensLoanDetails(user, loanId, {
      principal_amount: 15000, interest_rate: null, start_date: null,
    });
    const row = (await db.execute({ sql: 'SELECT * FROM loan_details WHERE bank_account_id = ?', args: [loanId] })).rows[0] as any;
    expect(Number(row.principal_amount)).toBe(15000);
    expect(row.interest_rate).toBeNull();
    expect(row.start_date).toBeNull();
    expect(row.end_date).toBeNull();
    expect(row.source).toBe('powens');
  });
});

describe('inference no longer fabricates original loan details', () => {
  it('persists only transaction-observed facts, never market rate / remaining principal / sync date', async () => {
    const otherUser = await (await import('../../backend/src/db.js')).ensureUser('loan-inference-user');
    await db.execute({
      sql: `INSERT INTO market_rates (duration, avg_rate) VALUES (10, 3.10) ON CONFLICT(duration) DO UPDATE SET avg_rate = 3.10`,
      args: [],
    });
    const acc = await db.execute({
      sql: `INSERT INTO bank_accounts (user_id, provider, name, type, usage, balance)
            VALUES (?, 'powens', 'Inference Loan', 'loan', 'personal', -9000)`,
      args: [otherUser],
    });
    const loanId = Number(acc.lastInsertRowid);
    await seedInstallmentTx(loanId, [3, 2, 1], 300);

    await inferAndPersistLoanDetails(otherUser);

    const row = (await db.execute({ sql: 'SELECT * FROM loan_details WHERE bank_account_id = ?', args: [loanId] })).rows[0] as any;
    expect(row).toBeTruthy();
    expect(row.principal_amount).toBeNull();
    expect(row.start_date).toBeNull();
    expect(row.end_date).toBeNull();
    expect(row.duration_months).toBeNull();
    expect(row.interest_rate).toBeNull();
    expect(row.insurance_monthly).toBeNull();
    expect(row.fees_total).toBeNull();
    expect(Number(row.installments_paid)).toBe(3);
    expect(Number(row.monthly_payment)).toBe(300);

    const res = await app.request('/api/loans', { headers: { 'x-test-user': 'loan-inferred-user-check' } });
    expect(res.status).toBe(200);
    const detail = await app.request(`/api/loans/${loanId}`, { headers: { 'x-test-user': 'loan-inference-user' } });
    const body = await detail.json();
    expect(body.loan.principal_amount).toBeUndefined();
    expect(body.loan.repaid_pct).toBeNull();
    expect(body.loan.interest_rate).toBeNull();
    expect(body.totals.remaining_pct).toBeNull();

    const list = await (await app.request('/api/loans', { headers: { 'x-test-user': 'loan-inference-user' } })).json();
    const loan = list.loans.find((l: any) => l.loan_id === loanId);
    expect(loan.principal_amount).toBeNull();
    expect(loan.repaid_pct).toBeNull();
    expect(loan.repaid_capital).toBeNull();
    expect(loan.interest_rate).toBeNull();
    expect(loan.start_date).toBeNull();
    expect(loan.duration_months).toBeNull();
    expect(list.summary.avg_rate).toBeNull();
  });

  it('does not create fabricated details for a loan without transactions', async () => {
    const otherUser = await (await import('../../backend/src/db.js')).ensureUser('loan-inference-empty');
    const acc = await db.execute({
      sql: `INSERT INTO bank_accounts (user_id, provider, name, type, usage, balance)
            VALUES (?, 'powens', 'No Tx Loan', 'loan', 'personal', -12000)`,
      args: [otherUser],
    });
    const loanId = Number(acc.lastInsertRowid);
    await inferAndPersistLoanDetails(otherUser);
    const row = (await db.execute({ sql: 'SELECT * FROM loan_details WHERE bank_account_id = ?', args: [loanId] })).rows[0] as any;
    expect(row?.principal_amount ?? null).toBeNull();
    expect(row?.interest_rate ?? null).toBeNull();
    expect(row?.start_date ?? null).toBeNull();
  });
});

describe('legacy inferred values are not displayed as real', () => {
  it('hides guessed principal, dates, duration and rate from list, detail and export', async () => {
    const otherUser = await (await import('../../backend/src/db.js')).ensureUser('loan-legacy-user');
    const acc = await db.execute({
      sql: `INSERT INTO bank_accounts (user_id, provider, name, bank_name, type, usage, balance)
            VALUES (?, 'powens', 'Legacy Inferred Cart', 'Bank', 'loan', 'personal', -70000)`,
      args: [otherUser],
    });
    const loanId = Number(acc.lastInsertRowid);
    await db.execute({
      sql: `INSERT INTO loan_details
              (user_id, bank_account_id, loan_type, principal_amount, start_date, end_date,
               duration_months, installments_paid, interest_rate, monthly_payment,
               insurance_monthly, fees_total, source)
            VALUES (?, ?, 'amortizing', 70000, '2026-12-01', '2036-12-01', 120, 5, 3.1, 500, 0, 0, 'inferred')`,
      args: [otherUser, loanId],
    });

    const headers = { 'x-test-user': 'loan-legacy-user' };
    const list = await (await app.request('/api/loans', { headers })).json();
    const loan = list.loans.find((l: any) => l.loan_id === loanId);
    expect(loan.principal_amount).toBeNull();
    expect(loan.repaid_pct).toBeNull();
    expect(loan.repaid_capital).toBeNull();
    expect(loan.interest_rate).toBeNull();
    expect(loan.start_date).toBeNull();
    expect(loan.end_date).toBeNull();
    expect(loan.duration_months).toBeNull();
    expect(loan.insurance_monthly).toBeNull();
    expect(loan.installments_paid).toBe(5);
    expect(list.summary.avg_rate).toBeNull();

    const detailRes = await app.request(`/api/loans/${loanId}`, { headers });
    const detailText = await detailRes.text();
    expect(detailText).not.toContain('NaN');
    const detail = JSON.parse(detailText);
    expect(detail.loan.repaid_pct).toBeNull();
    expect(detail.loan.interest_rate).toBeNull();
    expect(detail.loan.start_date).toBeNull();
    expect(detail.totals.remaining_pct).toBeNull();
    expect(detail.totals.repaid_total).toBeNull();
    expect(detail.totals.capital_total).toBeNull();

    const csv = await (await app.request('/api/loans/export.csv', { headers })).text();
    expect(csv).not.toContain('NaN');
    const lines = csv.split('\n');
    expect(lines[0]).toBe('loan_id,name,bank,remaining,monthly_payment,interest_rate,end_date,principal_amount');
    const cells = lines.find((l) => l.startsWith(`${loanId},`))!.split(',');
    expect(cells[1]).toBe('Legacy Inferred Cart');
    expect(cells[3]).toBe('70000');
    expect(cells[4]).toBe('500');
    expect(cells[5]).toBe('');
    expect(cells[6]).toBe('');
    expect(cells[7]).toBe('');
  });
});

describe('manual loan creation with unknown fields', () => {
  it('POST minimal loan and export handle nulls without errors', async () => {
    const created = await req('/api/loans', {
      method: 'POST',
      body: JSON.stringify({ name: 'Manual Minimal', remaining: 2500 }),
    });
    expect(created.status).toBe(200);
    expect(created.body.ok).toBe(true);
    const loanId = created.body.loan_id;

    const detail = await req(`/api/loans/${loanId}`);
    expect(detail.status).toBe(200);
    expect(detail.text).not.toContain('NaN');
    expect(detail.body.loan.repaid_pct).toBeNull();
    expect(detail.body.loan.interest_rate).toBeNull();
    expect(detail.body.totals.remaining_pct).toBeNull();

    const csv = await req('/api/loans/export.csv');
    expect(csv.status).toBe(200);
    expect(csv.text).not.toContain('NaN');
    expect(csv.text).not.toContain('undefined');

    // Backend rejects nothing and crash-free for PATCH clearing fields
    const cleared = await req(`/api/loans/${loanId}`, {
      method: 'PATCH',
      body: JSON.stringify({ principal_amount: 5000, interest_rate: 1.5 }),
    });
    expect(cleared.status).toBe(200);
    const after = await req(`/api/loans/${loanId}`);
    expect(after.body.loan.interest_rate).toBe(1.5);
    expect(after.body.loan.repaid_pct).toBe(50);
  });
});

describe('partial edit of a legacy inferred loan', () => {
  it('editing only interest_rate clears unsubmitted guessed fields and keeps them hidden', async () => {
    const otherUser = await (await import('../../backend/src/db.js')).ensureUser('loan-partial-edit');
    const acc = await db.execute({
      sql: `INSERT INTO bank_accounts (user_id, provider, name, type, usage, balance)
            VALUES (?, 'powens', 'Legacy Partial', 'loan', 'personal', -70000)`,
      args: [otherUser],
    });
    const loanId = Number(acc.lastInsertRowid);
    await db.execute({
      sql: `INSERT INTO loan_details
              (user_id, bank_account_id, loan_type, principal_amount, start_date, end_date,
               duration_months, installments_paid, interest_rate, monthly_payment,
               insurance_monthly, fees_total, source)
            VALUES (?, ?, 'amortizing', 70000, '2026-12-01', '2036-12-01', 120, 5, 3.1, 500, 0, 0, 'inferred')`,
      args: [otherUser, loanId],
    });

    const headers = { 'x-test-user': 'loan-partial-edit' };
    const patch = await app.request(`/api/loans/${loanId}`, {
      method: 'PATCH',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ interest_rate: 4.5 }),
    });
    expect(patch.status).toBe(200);

    const row = (await db.execute({ sql: 'SELECT * FROM loan_details WHERE bank_account_id = ?', args: [loanId] })).rows[0] as any;
    expect(row.source).toBe('manual');
    expect(Number(row.interest_rate)).toBe(4.5);
    expect(row.principal_amount).toBeNull();
    expect(row.start_date).toBeNull();
    expect(row.end_date).toBeNull();
    expect(row.duration_months).toBeNull();
    expect(row.insurance_monthly).toBeNull();
    expect(row.fees_total).toBeNull();
    // observed transaction fields are kept
    expect(Number(row.monthly_payment)).toBe(500);
    expect(Number(row.installments_paid)).toBe(5);

    const detail = await (await app.request(`/api/loans/${loanId}`, { headers })).json();
    expect(detail.loan.repaid_pct).toBeNull();
    expect(detail.loan.principal_amount).toBeUndefined();
    expect(detail.loan.start_date).toBeNull();
    expect(detail.loan.interest_rate).toBe(4.5);
    expect(detail.totals.remaining_pct).toBeNull();

    const list = await (await app.request('/api/loans', { headers })).json();
    const loan = list.loans.find((l: any) => l.loan_id === loanId);
    expect(loan.principal_amount).toBeNull();
    expect(loan.start_date).toBeNull();
    expect(loan.repaid_pct).toBeNull();
    expect(loan.interest_rate).toBe(4.5);
  });
});

describe('other read endpoints hide legacy inferred guesses', () => {
  it('loan detail linked assets include long-term rent and exclude one-off revenues from monthly cashflow', async () => {
    const otherUser = await (await import('../../backend/src/db.js')).ensureUser('loan-linked-assets-user');
    const acc = await db.execute({
      sql: `INSERT INTO bank_accounts (user_id, provider, name, bank_name, type, usage, balance)
            VALUES (?, 'powens', 'Linked Assets Loan', 'Bank', 'loan', 'personal', -80000)`,
      args: [otherUser],
    });
    const loanId = Number(acc.lastInsertRowid);
    const rented = await db.execute({
      sql: `INSERT INTO assets
              (user_id, type, name, purchase_price, current_value, property_usage, monthly_rent, linked_loan_account_id)
            VALUES (?, 'real_estate', 'Rented Flat', 100000, 150000, 'rented_long', 900, ?)`,
      args: [otherUser, loanId],
    });
    const rentedId = Number(rented.lastInsertRowid);
    for (const [label, amount, frequency] of [
      ['garage', 60, 'monthly'],
      ['charges recovered', 240, 'yearly'],
      ['one-off sale', 4000, 'one_time'],
    ] as const) {
      await db.execute({
        sql: 'INSERT INTO asset_revenues (asset_id, label, amount, frequency) VALUES (?, ?, ?, ?)',
        args: [rentedId, label, amount, frequency],
      });
    }
    await db.execute({
      sql: "INSERT INTO asset_costs (asset_id, label, amount, frequency) VALUES (?, 'Taxe foncière', 1200, 'yearly')",
      args: [rentedId],
    });
    await db.execute({
      sql: "INSERT INTO asset_costs (asset_id, label, amount, frequency) VALUES (?, 'Travaux', 5000, 'one_time')",
      args: [rentedId],
    });

    const principalHome = await db.execute({
      sql: `INSERT INTO assets
              (user_id, type, name, purchase_price, current_value, property_usage, monthly_rent, linked_loan_account_id)
            VALUES (?, 'real_estate', 'Primary Home', 200000, 220000, 'principal', 700, ?)`,
      args: [otherUser, loanId],
    });
    await db.execute({
      sql: "INSERT INTO asset_revenues (asset_id, label, amount, frequency) VALUES (?, 'One-off', 3000, 'one_time')",
      args: [Number(principalHome.lastInsertRowid)],
    });

    const res = await app.request(`/api/loans/${loanId}`, { headers: { 'x-test-user': 'loan-linked-assets-user' } });
    expect(res.status).toBe(200);
    const body = await res.json();
    const byName = Object.fromEntries(body.linked_assets.map((a: any) => [a.name, a]));
    expect(byName['Rented Flat'].monthly_revenues).toBeCloseTo(900 + 60 + 240 / 12);
    expect(byName['Rented Flat'].monthly_costs).toBeCloseTo(1200 / 12);
    expect(byName['Primary Home'].monthly_revenues).toBe(0);
  });

  it('loan detail returns computed duration and keeps stored installed count distinct from inference', async () => {
    const otherUser = await (await import('../../backend/src/db.js')).ensureUser('loan-detail-duration-user');
    const acc = await db.execute({
      sql: `INSERT INTO bank_accounts (user_id, provider, name, bank_name, type, usage, balance)
            VALUES (?, 'powens', 'Duration Loan', 'Bank', 'loan', 'personal', -90000)`,
      args: [otherUser],
    });
    const loanId = Number(acc.lastInsertRowid);
    await db.execute({
      sql: `INSERT INTO loan_details
              (user_id, bank_account_id, loan_type, principal_amount, start_date, end_date,
               duration_months, installments_paid, interest_rate, monthly_payment, source)
            VALUES (?, ?, 'amortizing', 100000, '2020-01-01', '2030-01-15', 120, NULL, 2, 900, 'manual')`,
      args: [otherUser, loanId],
    });

    const res = await app.request(`/api/loans/${loanId}`, { headers: { 'x-test-user': 'loan-detail-duration-user' } });
    expect(res.status).toBe(200);
    const body = await res.json();
    // Stored duration_months drives instalments, rather than re-rounding dates by days
    // (the date span below is 120.5 months by day count, 120 by month count).
    expect(body.loan.duration_months).toBe(120);
    expect(body.loan.installments_paid_stored).toBeNull();
    expect(body.loan.installments_paid).toBe(12);
  });

  it('/api/v1/loans and patrimoine arbitrage do not leak guessed rate, principal or dates', async () => {
    const otherUser = await (await import('../../backend/src/db.js')).ensureUser('loan-leak-user');
    const acc = await db.execute({
      sql: `INSERT INTO bank_accounts (user_id, provider, name, type, usage, balance)
            VALUES (?, 'powens', 'Legacy Leak', 'loan', 'personal', -70000)`,
      args: [otherUser],
    });
    const loanId = Number(acc.lastInsertRowid);
    await db.execute({
      sql: `INSERT INTO loan_details
              (user_id, bank_account_id, loan_type, principal_amount, start_date, end_date,
               duration_months, installments_paid, interest_rate, monthly_payment,
               insurance_monthly, fees_total, source)
            VALUES (?, ?, 'amortizing', 70000, '2026-12-01', '2036-12-01', 120, 5, 3.1, 500, 0, 0, 'inferred')`,
      args: [otherUser, loanId],
    });
    const asset = await db.execute({
      sql: `INSERT INTO assets (user_id, type, name, purchase_price, current_value, linked_loan_account_id)
            VALUES (?, 'real_estate', 'Maison Legacy', 150000, 200000, ?)`,
      args: [otherUser, loanId],
    });
    const assetId = Number(asset.lastInsertRowid);

    const headers = { 'x-test-user': 'loan-leak-user' };
    const v1Res = await app.request('/api/v1/loans', { headers });
    expect(v1Res.status).toBe(200);
    const v1Text = await v1Res.text();
    expect(v1Text).not.toContain('3.1');
    const v1 = JSON.parse(v1Text);
    expect(v1.loans).toHaveLength(1);
    expect(v1.loans[0].rate).toBeNull();
    expect(v1.loans[0].start_date).toBeNull();
    expect(v1.loans[0].end_date).toBeNull();
    expect(v1.loans[0].duration_months).toBeNull();
    expect(v1.loans[0].insurance_monthly).toBeNull();

    const arbRes = await app.request(`/api/properties/${assetId}/arbitrage`, { headers });
    expect(arbRes.status).toBe(200);
    const arb = await arbRes.json();
    expect(arb.loan).toBeTruthy();
    expect(arb.loan.rate).not.toBe(3.1);
    expect(arb.loan.estimated).toBe(true);
  });
});
