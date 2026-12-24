import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Self-contained API tests for GET /api/assets/cashflow/summary (issue #22).
// Temp libsql file + synthetic fixtures only.

let app: any;
let db: any;
let dbMod: any;
let tempDir: string;
let userA: number;
let userB: number;
let userC: number;
let userD: number;
let compA: number;
let accA: number;
let loanAccA: number;
let loanAccPro: number;
let assetHome: number;
let assetNull: number;
let assetPro: number;
let assetCar: number;
let assetB: number;
let assetD: number;

async function req(path: string, user = 'test-user-a', init: RequestInit = {}) {
  const headers = new Headers(init.headers || {});
  headers.set('x-test-user', user);
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  const res = await app.request(path, { ...init, headers });
  let body: any = null;
  try { body = await res.json(); } catch { /* no body */ }
  return { status: res.status, body };
}

async function seedAccount(userId: number, usage: string, name: string, type = 'checking'): Promise<number> {
  const res = await db.execute({
    sql: `INSERT INTO bank_accounts (user_id, provider, name, usage, type, balance)
          VALUES (?, 'test', ?, ?, ?, 1000)`,
    args: [userId, name, usage, type],
  });
  return Number(res.lastInsertRowid);
}

async function seedLoanDetails(userId: number, accountId: number, monthly: number, insurance: number) {
  await db.execute({
    sql: `INSERT INTO loan_details
            (user_id, bank_account_id, loan_type, principal_amount, start_date, end_date,
             duration_months, interest_rate, monthly_payment, insurance_monthly, source)
          VALUES (?, ?, 'amortizing', 100000, '2024-01-01', '2044-01-01', 240, 2.0, ?, ?, 'manual')`,
    args: [userId, accountId, monthly, insurance],
  });
}

async function seedAsset(userId: number, fields: Record<string, any>): Promise<number> {
  const cols = ['user_id', ...Object.keys(fields)];
  const vals = [userId, ...Object.values(fields)];
  const res = await db.execute({
    sql: `INSERT INTO assets (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
    args: vals,
  });
  return Number(res.lastInsertRowid);
}

async function seedTx(
  accountId: number, date: string, amount: number, label: string,
  txHash: string, assetId: number | null = null, category: string | null = null,
): Promise<number> {
  const res = await db.execute({
    sql: `INSERT INTO transactions (bank_account_id, date, amount, label, category, tx_hash, asset_id)
          VALUES (?, ?, ?, ?, ?, ?, ?)`,
    args: [accountId, date, amount, label, category, txHash, assetId],
  });
  return Number(res.lastInsertRowid);
}

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'konto-assets-summary-'));
  process.env.TURSO_DATABASE_URL = `file:${join(tempDir, 'test.db')}`;
  delete process.env.TURSO_AUTH_TOKEN;

  dbMod = await import('../../backend/src/db.js');
  db = dbMod.default;
  await dbMod.initDatabase();
  await dbMod.migrateDatabase();

  userA = await dbMod.ensureUser('test-user-a');
  userB = await dbMod.ensureUser('test-user-b');
  userC = await dbMod.ensureUser('test-user-c');
  userD = await dbMod.ensureUser('test-user-d');

  const compRes = await db.execute({
    sql: `INSERT INTO companies (user_id, name) VALUES (?, 'SCI Pro Test')`,
    args: [userA],
  });
  compA = Number(compRes.lastInsertRowid);

  accA = await seedAccount(userA, 'personal', 'Compte A');
  const accB = await seedAccount(userB, 'personal', 'Compte B');
  const accD = await seedAccount(userD, 'personal', 'Compte D');

  loanAccA = await seedAccount(userA, 'personal', 'Pret Maison', 'loan');
  await seedLoanDetails(userA, loanAccA, 800, 50);
  loanAccPro = await seedAccount(userA, 'professional', 'Pret Pro', 'loan');
  await seedLoanDetails(userA, loanAccPro, 500, 0);

  assetHome = await seedAsset(userA, {
    type: 'real_estate', name: 'Maison Perso', purchase_price: 150000, notary_fees: 10000,
    travaux: 5000, current_value: 200000, linked_loan_account_id: loanAccA, usage: 'personal',
  });
  // usage left to default ('personal'), valuation falls back to purchase_price
  assetNull = await seedAsset(userA, {
    type: 'real_estate', name: 'Studio Defaut', purchase_price: 50000, current_value: null,
  });
  assetPro = await seedAsset(userA, {
    type: 'real_estate', name: 'Bureau Pro', current_value: 100000,
    linked_loan_account_id: loanAccPro, usage: 'professional', company_id: compA,
  });
  assetCar = await seedAsset(userA, {
    type: 'vehicle', name: 'Voiture A', purchase_price: 20000, current_value: 15000, usage: 'personal',
  });

  assetB = await seedAsset(userB, {
    type: 'real_estate', name: 'Maison B', current_value: 999999, usage: 'personal',
  });
  assetD = await seedAsset(userD, {
    type: 'real_estate', name: 'Maison D', current_value: 30000, usage: 'personal',
  });

  // --- user A, 2026-11 ---
  await seedTx(accA, '2026-11-01', 1000, 'VIREMENT LOYER MAISON PERSO', 'sum_home_tx_rent', assetHome);
  await seedTx(accA, '2026-11-10', -100, 'PRLV SEPA ECHEANCE PRET MAISON', 'sum_home_tx_mortgage', assetHome);
  await seedTx(accA, '2026-11-05', -200, 'PRLV SEPA EDF MAISON', 'sum_home_tx_edf', assetHome);
  await seedTx(accA, '2026-11-06', -50, 'CHARGES STUDIO', 'sum_null_tx_charges', assetNull);
  await seedTx(accA, '2026-11-01', 2000, 'VIREMENT LOYER PRO', 'sum_pro_tx_rent', assetPro);
  await seedTx(accA, '2026-11-07', -300, 'CHARGES BUREAU', 'sum_pro_tx_charges', assetPro);
  // Mortgage trace booked on the linked loan account, no label keyword
  await seedTx(loanAccPro, '2026-11-09', -400, 'PRELEVEMENT BANCAIRE', 'sum_pro_tx_mortgage', assetPro);
  await seedTx(accA, '2026-11-08', -100, 'GARAGE VOITURE', 'sum_car_tx_garage', assetCar);
  // Older linked transaction for the 'all' period check
  await seedTx(accA, '2025-02-10', 500, 'VIREMENT LOYER MAISON PERSO', 'sum_home_tx_old', assetHome);
  // Unlinked noise in the same period
  await seedTx(accA, '2026-11-20', -5000, 'INCONNU HORS ASSET', 'sum_noise');

  // --- user B data (must never appear for user A) ---
  await seedTx(accB, '2026-11-01', 777, 'VIREMENT LOYER B', 'sum_b_rent', assetB);

  // --- user D: only personal scope ---
  await seedTx(accD, '2026-11-01', -60, 'CHARGES D', 'sum_d_charges', assetD);

  const { Hono } = await import('hono');
  const patrimoineRoutes = (await import('../../backend/src/routes/patrimoine.js')).default;
  app = new Hono();
  app.use('*', async (c: any, next: any) => {
    const user = c.req.header('x-test-user');
    if (user) (c as any).clerkUserId = user;
    await next();
  });
  app.route('', patrimoineRoutes);
});

afterAll(() => {
  try { rmSync(tempDir, { recursive: true, force: true }); } catch { /* ignore */ }
});

describe('GET /api/assets/cashflow/summary', () => {
  it('returns the summary shape with Personal/Pro/All buckets for real estate and defaults to 12m', async () => {
    const res = await req('/api/assets/cashflow/summary');
    expect(res.status).toBe(200);
    const body = res.body;

    expect(body.period.key).toBe('12m');
    expect(body.period.months).toBe(12);
    expect(body.asset_type).toBe('real_estate');
    expect(body.all).toBeTruthy();
    expect(body.personal).toBeTruthy();
    expect(body.professional).toBeTruthy();

    for (const bucket of [body.personal, body.professional, body.all]) {
      for (const key of [
        'asset_count', 'total_valuation', 'actual_inflows', 'loan_outflows',
        'other_outflows', 'total_outflows', 'net_cashflow', 'annualized_net_cashflow',
        'actual_roi', 'actual_roi_pct', 'linked_mortgage_payments', 'assets',
      ]) {
        expect(bucket).toHaveProperty(key);
      }
      expect(Array.isArray(bucket.assets)).toBe(true);
      expect(bucket.linked_mortgage_payments).toHaveProperty('monthly_total');
      expect(bucket.linked_mortgage_payments).toHaveProperty('period_estimate');
      expect(bucket.linked_mortgage_payments).toHaveProperty('annualized_total');
      expect(bucket.linked_mortgage_payments).toHaveProperty('loan_count');
    }

    expect(body.personal.asset_count).toBe(2);
    expect(body.professional.asset_count).toBe(1);
    expect(body.all.asset_count).toBe(3);
    for (const line of body.all.assets) {
      expect(line).toHaveProperty('id');
      expect(line).toHaveProperty('name');
      expect(line).toHaveProperty('usage_scope');
      expect(line).toHaveProperty('actual_inflows');
      expect(line).toHaveProperty('loan_outflows');
      expect(line).toHaveProperty('other_outflows');
      expect(line).toHaveProperty('net_cashflow');
    }
  });

  it('computes income, loan vs other outflows, net cashflow, valuation and ROI per bucket', async () => {
    const { body } = await req('/api/assets/cashflow/summary?period=12m');

    // Personal: home (+1000, -100 loan, -200 other) + null-usage studio (0, -50 other)
    expect(body.personal.actual_inflows).toBe(1000);
    expect(body.personal.loan_outflows).toBe(100);
    expect(body.personal.other_outflows).toBe(250);
    expect(body.personal.total_outflows).toBe(350);
    expect(body.personal.net_cashflow).toBe(650);
    expect(body.personal.annualized_net_cashflow).toBe(650);
    expect(body.personal.total_valuation).toBe(250000); // 200000 + purchase_price fallback 50000
    expect(body.personal.actual_roi).toBeCloseTo(650 / 250000, 4);
    expect(body.personal.actual_roi_pct).toBeCloseTo((650 / 250000) * 100, 2);
    expect(body.personal.linked_mortgage_payments).toEqual({
      monthly_total: 850, period_estimate: 10200, annualized_total: 10200, loan_count: 1,
    });

    // Professional: bureau pro (+2000, -400 loan on linked loan account, -300 other)
    expect(body.professional.actual_inflows).toBe(2000);
    expect(body.professional.loan_outflows).toBe(400);
    expect(body.professional.other_outflows).toBe(300);
    expect(body.professional.total_outflows).toBe(700);
    expect(body.professional.net_cashflow).toBe(1300);
    expect(body.professional.total_valuation).toBe(100000);
    expect(body.professional.actual_roi).toBeCloseTo(1300 / 100000, 4);
    expect(body.professional.linked_mortgage_payments).toEqual({
      monthly_total: 500, period_estimate: 6000, annualized_total: 6000, loan_count: 1,
    });

    // All = personal + professional
    expect(body.all.actual_inflows).toBe(3000);
    expect(body.all.loan_outflows).toBe(500);
    expect(body.all.other_outflows).toBe(550);
    expect(body.all.total_outflows).toBe(1050);
    expect(body.all.net_cashflow).toBe(1950);
    expect(body.all.total_valuation).toBe(350000);
    expect(body.all.actual_roi).toBeCloseTo(1950 / 350000, 4);
    expect(body.all.linked_mortgage_payments).toEqual({
      monthly_total: 1350, period_estimate: 16200, annualized_total: 16200, loan_count: 2,
    });
  });

  it('keeps personal + professional == all and loan + other == total outflows', async () => {
    const { body } = await req('/api/assets/cashflow/summary?period=all');
    expect(body.personal.asset_count + body.professional.asset_count).toBe(body.all.asset_count);
    expect(body.personal.total_valuation + body.professional.total_valuation).toBeCloseTo(body.all.total_valuation, 2);
    expect(body.personal.actual_inflows + body.professional.actual_inflows).toBeCloseTo(body.all.actual_inflows, 2);
    expect(body.personal.loan_outflows + body.professional.loan_outflows).toBeCloseTo(body.all.loan_outflows, 2);
    expect(body.personal.other_outflows + body.professional.other_outflows).toBeCloseTo(body.all.other_outflows, 2);
    expect(body.personal.net_cashflow + body.professional.net_cashflow).toBeCloseTo(body.all.net_cashflow, 2);
    for (const b of [body.personal, body.professional, body.all]) {
      expect(b.loan_outflows + b.other_outflows).toBeCloseTo(b.total_outflows, 2);
      expect(b.actual_inflows - b.total_outflows).toBeCloseTo(b.net_cashflow, 2);
    }
  });

  it('supports 12m, ytd and all periods and rejects invalid periods', async () => {
    const m12 = await req('/api/assets/cashflow/summary?period=12m');
    expect(m12.status).toBe(200);
    expect(m12.body.period.key).toBe('12m');
    expect(m12.body.period.months).toBe(12);
    // The 2025 transaction is outside 12m
    expect(m12.body.personal.actual_inflows).toBe(1000);

    const ytd = await req('/api/assets/cashflow/summary?period=ytd');
    expect(ytd.status).toBe(200);
    expect(ytd.body.period.key).toBe('ytd');
    expect(ytd.body.period.from.endsWith('-01-01')).toBe(true);
    expect(ytd.body.personal.actual_inflows).toBe(1000);

    const all = await req('/api/assets/cashflow/summary?period=all');
    expect(all.status).toBe(200);
    expect(all.body.period.key).toBe('all');
    expect(all.body.period.from).toBeNull();
    expect(all.body.period.to).toBeNull();
    expect(all.body.period.months).toBeGreaterThanOrEqual(12);
    // The 2025 transaction is included in 'all'
    expect(all.body.personal.actual_inflows).toBe(1500);

    const bad = await req('/api/assets/cashflow/summary?period=not-a-period');
    expect(bad.status).toBe(400);
    expect(bad.body.error).toBe('invalid period');

    const badYm = await req('/api/assets/cashflow/summary?period=2026-11');
    expect(badYm.status).toBe(400);
  });

  it('supports asset_type=all and rejects invalid asset_type', async () => {
    const realEstate = await req('/api/assets/cashflow/summary?asset_type=real_estate');
    expect(realEstate.body.all.asset_count).toBe(3);

    const allAssets = await req('/api/assets/cashflow/summary?asset_type=all');
    expect(allAssets.status).toBe(200);
    expect(allAssets.body.asset_type).toBe('all');
    expect(allAssets.body.all.asset_count).toBe(4); // includes the vehicle
    expect(allAssets.body.personal.asset_count).toBe(3);
    expect(allAssets.body.personal.actual_inflows).toBe(1000);
    expect(allAssets.body.personal.other_outflows).toBe(350); // 250 + vehicle 100
    expect(allAssets.body.personal.net_cashflow).toBe(550);
    expect(allAssets.body.all.net_cashflow).toBe(1850);
    // ROI numerator and basis stay real estate only
    expect(allAssets.body.personal.actual_roi).toBeCloseTo(650 / 250000, 4);
    expect(allAssets.body.all.actual_roi).toBeCloseTo(1950 / 350000, 4);

    const bad = await req('/api/assets/cashflow/summary?asset_type=vehicle');
    expect(bad.status).toBe(400);
    expect(bad.body.error).toBe('invalid asset_type');
  });

  it('isolates assets, transactions and loan schedules by user', async () => {
    const a = await req('/api/assets/cashflow/summary?period=all', 'test-user-a');
    expect(a.body.all.assets.some((x: any) => x.id === assetB)).toBe(false);
    expect(a.body.personal.actual_inflows).toBe(1500); // not 1500 + 777

    const b = await req('/api/assets/cashflow/summary?period=all', 'test-user-b');
    expect(b.status).toBe(200);
    expect(b.body.all.asset_count).toBe(1);
    expect(b.body.all.total_valuation).toBe(999999);
    expect(b.body.personal.actual_inflows).toBe(777);
    expect(b.body.professional.asset_count).toBe(0);
    expect(b.body.personal.linked_mortgage_payments.loan_count).toBe(0);
    expect(b.body.all.assets.every((x: any) => x.id === assetB)).toBe(true);
  });

  it('returns zeroed buckets for a user with no data and single-scope empty buckets', async () => {
    const empty = await req('/api/assets/cashflow/summary', 'test-user-c');
    expect(empty.status).toBe(200);
    for (const b of [empty.body.all, empty.body.personal, empty.body.professional]) {
      expect(b.asset_count).toBe(0);
      expect(b.total_valuation).toBe(0);
      expect(b.actual_inflows).toBe(0);
      expect(b.loan_outflows).toBe(0);
      expect(b.other_outflows).toBe(0);
      expect(b.total_outflows).toBe(0);
      expect(b.net_cashflow).toBe(0);
      expect(b.annualized_net_cashflow).toBe(0);
      expect(b.actual_roi).toBeNull();
      expect(b.actual_roi_pct).toBeNull();
      expect(b.linked_mortgage_payments.loan_count).toBe(0);
      expect(b.assets).toEqual([]);
    }

    // user D has only personal assets -> professional bucket is empty, all == personal
    const d = await req('/api/assets/cashflow/summary?period=all', 'test-user-d');
    expect(d.status).toBe(200);
    expect(d.body.personal.asset_count).toBe(1);
    expect(d.body.personal.net_cashflow).toBe(-60);
    expect(d.body.professional.asset_count).toBe(0);
    expect(d.body.professional.actual_inflows).toBe(0);
    expect(d.body.professional.net_cashflow).toBe(0);
    expect(d.body.professional.actual_roi).toBeNull();
    expect(d.body.all.asset_count).toBe(1);
    expect(d.body.all.net_cashflow).toBe(-60);
  });

  it('does not collide with /api/assets/:id and keeps the per-asset cashflow route working', async () => {
    const asset = await req(`/api/assets/${assetHome}`);
    expect(asset.status).toBe(200);
    expect(asset.body.id).toBe(assetHome);
    expect(asset.body.name).toBe('Maison Perso');

    const summary = await req('/api/assets/cashflow/summary');
    expect(summary.status).toBe(200);
    expect(summary.body.personal).toBeTruthy();
    expect(summary.body.error).toBeUndefined();

    const perAsset = await req(`/api/assets/${assetHome}/cashflow?period=2026-11`);
    expect(perAsset.status).toBe(200);
    expect(perAsset.body.asset.id).toBe(assetHome);
    expect(perAsset.body.actual.income).toBe(1000);
    expect(perAsset.body.actual.outcome).toBe(300);

    const crossAsset = await req(`/api/assets/${assetHome}`, 'test-user-b');
    expect(crossAsset.status).toBe(404);
  });
});
