import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Self-contained API tests for asset ROI linking (issue #18).
// Temp libsql file + synthetic fixtures only.

let app: any;
let db: any;
let dbMod: any;
let tempDir: string;
let userA: number;
let userB: number;
let accA: number;
let accB: number;
let loanAccA: number;
let assetHome: number;
let assetCar: number;
let assetFallback: number;
let assetB: number;
const txIds: Record<string, number> = {};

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

async function seedAsset(userId: number, fields: Record<string, any>): Promise<number> {
  const cols = ['user_id', ...Object.keys(fields)];
  const vals = [userId, ...Object.values(fields)];
  const res = await db.execute({
    sql: `INSERT INTO assets (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
    args: vals,
  });
  return Number(res.lastInsertRowid);
}

async function seedTx(accountId: number, date: string, amount: number, label: string, txHash: string, assetId: number | null = null): Promise<number> {
  const res = await db.execute({
    sql: `INSERT INTO transactions (bank_account_id, date, amount, label, category, tx_hash, asset_id)
          VALUES (?, ?, ?, ?, NULL, ?, ?)`,
    args: [accountId, date, amount, label, txHash, assetId],
  });
  return Number(res.lastInsertRowid);
}

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'konto-asset-roi-'));
  process.env.TURSO_DATABASE_URL = `file:${join(tempDir, 'test.db')}`;
  delete process.env.TURSO_AUTH_TOKEN;

  dbMod = await import('../../backend/src/db.js');
  db = dbMod.default;
  await dbMod.initDatabase();
  await dbMod.migrateDatabase();
  // Idempotent: a second migrate run must not throw or wipe data.
  await dbMod.migrateDatabase();

  userA = await dbMod.ensureUser('test-user-a');
  userB = await dbMod.ensureUser('test-user-b');

  accA = await seedAccount(userA, 'personal', 'Compte A');
  accB = await seedAccount(userB, 'personal', 'Compte B');
  loanAccA = await seedAccount(userA, 'personal', 'Pret Maison', 'loan');
  await db.execute({
    sql: `UPDATE bank_accounts SET balance = -100000 WHERE id = ?`,
    args: [loanAccA],
  });
  await db.execute({
    sql: `INSERT INTO loan_details
            (user_id, bank_account_id, loan_type, principal_amount, start_date, end_date,
             duration_months, interest_rate, monthly_payment, insurance_monthly, source)
          VALUES (?, ?, 'amortizing', 100000, '2024-01-01', '2044-01-01', 240, 2.0, 800, 50, 'manual')`,
    args: [userA, loanAccA],
  });

  assetHome = await seedAsset(userA, {
    type: 'real_estate', name: 'Maison Test', purchase_price: 150000,
    notary_fees: 10000, travaux: 5000, current_value: 240000,
    linked_loan_account_id: loanAccA, property_usage: 'principal',
  });
  assetCar = await seedAsset(userA, {
    type: 'vehicle', name: 'Voiture Test', purchase_price: 20000,
    notary_fees: 1000, travaux: 500, current_value: null,
  });
  assetFallback = await seedAsset(userA, {
    type: 'real_estate', name: 'Studio Test', purchase_price: 100000,
    notary_fees: 8000, travaux: 2000, current_value: null,
  });
  assetB = await seedAsset(userB, {
    type: 'real_estate', name: 'Maison B', current_value: 100000,
  });

  // Manual estimates on assetHome (must stay separate from actual totals)
  await db.execute({
    sql: `INSERT INTO asset_costs (asset_id, label, amount, frequency) VALUES (?, 'Taxe manuelle', 100, 'monthly')`,
    args: [assetHome],
  });
  await db.execute({
    sql: `INSERT INTO asset_costs (asset_id, label, amount, frequency) VALUES (?, 'Assurance manuelle', 600, 'yearly')`,
    args: [assetHome],
  });
  await db.execute({
    sql: `INSERT INTO asset_revenues (asset_id, label, amount, frequency) VALUES (?, 'Loyer manuel', 200, 'monthly')`,
    args: [assetHome],
  });

  // --- assetHome, November 2026 ---
  txIds.rent = await seedTx(accA, '2026-11-01', 1000, 'VIREMENT LOYER APPARTEMENT TEST', 'home_rent', assetHome);
  txIds.edf = await seedTx(accA, '2026-11-05', -200, 'PRLV SEPA EDF APPARTEMENT TEST', 'home_edf', assetHome);
  txIds.mortgage = await seedTx(accA, '2026-11-10', -100, 'PRLV SEPA ECHEANCE PRET MAISON TEST', 'home_mortgage', assetHome);
  // Recurring series fixture (3 monthly occurrences) — linked via the series
  txIds.streamOct = await seedTx(accA, '2026-10-12', -9.99, 'PRLV SEPA STREAMING ZETA', 'home_stream_oct');
  txIds.streamNov = await seedTx(accA, '2026-11-12', -9.99, 'PRLV SEPA STREAMING ZETA', 'home_stream_nov');
  txIds.streamDec = await seedTx(accA, '2026-12-12', -9.99, 'PRLV SEPA STREAMING ZETA', 'home_stream_dec');
  // Rule propagation fixture: outflow + inflow same counterparty
  txIds.boutiqueOut = await seedTx(accA, '2026-11-15', -40, 'PAIEMENT CB BOUTIQUE DUPONT', 'home_bout_out');
  txIds.boutiqueIn = await seedTx(accA, '2026-11-18', 15, 'PAIEMENT CB BOUTIQUE DUPONT', 'home_bout_in');
  // Unlinked noise in the same period
  await seedTx(accA, '2026-11-22', -999, 'PAIEMENT CB INCONNU HORS ASSET', 'noise_nov');

  // Older transaction for the 'all' vs '12m' period check
  txIds.old = await seedTx(accA, '2025-01-15', 500, 'VIREMENT LOYER APPARTEMENT TEST', 'home_old_rent', assetHome);

  // --- assetCar, November 2026 ---
  txIds.carGarage = await seedTx(accA, '2026-11-02', -500, 'GARAGE AUTO TEST', 'car_garage', assetCar);
  txIds.carParts = await seedTx(accA, '2026-11-03', 100, 'REVENTE PIECES AUTO TEST', 'car_parts', assetCar);
  // Explicit direct link overrides a series link: same streaming label, linked to car.
  txIds.streamCar = await seedTx(accA, '2026-12-12', -9.99, 'PRLV SEPA STREAMING ZETA', 'car_stream_dec', assetCar);

  // --- assetFallback (ROI on acquisition cost), November 2026 ---
  txIds.studioRent = await seedTx(accA, '2026-11-01', 1000, 'VIREMENT LOYER STUDIO TEST', 'studio_rent', assetFallback);

  // --- user B data ---
  await seedTx(accB, '2026-11-01', 300, 'VIREMENT LOYER B', 'b_rent', assetB);

  const { Hono } = await import('hono');
  const classificationRoutes = (await import('../../backend/src/routes/classification.js')).default;
  const transactionsRoutes = (await import('../../backend/src/routes/transactions.js')).default;
  const patrimoineRoutes = (await import('../../backend/src/routes/patrimoine.js')).default;

  app = new Hono();
  app.use('*', async (c: any, next: any) => {
    const user = c.req.header('x-test-user');
    if (user) (c as any).clerkUserId = user;
    await next();
  });
  app.route('', classificationRoutes);
  app.route('', transactionsRoutes);
  app.route('', patrimoineRoutes);

  // Persist the recurring series and link it to assetHome.
  const recurring = await req('/api/recurring?scope=personal');
  const series = recurring.body.series.find((s: any) => s.display_name.includes('STREAMING ZETA'));
  expect(series).toBeTruthy();
  txIds.seriesId = series.id;
  const linked = await req(`/api/recurring/${series.id}`, 'test-user-a', {
    method: 'PATCH',
    body: JSON.stringify({ asset_id: assetHome }),
  });
  expect(linked.status).toBe(200);
  expect(linked.body.series.asset_id).toBe(assetHome);
  expect(linked.body.series.asset_name).toBe('Maison Test');
});

afterAll(() => {
  try { rmSync(tempDir, { recursive: true, force: true }); } catch { /* ignore */ }
});

describe('migrations', () => {
  it('adds nullable asset_id columns and indexes to transactions, recurring_series and category_rules', async () => {
    for (const table of ['transactions', 'recurring_series', 'category_rules']) {
      const info = await db.execute({ sql: `PRAGMA table_info(${table})`, args: [] });
      const col = (info.rows as any[]).find((r) => r.name === 'asset_id');
      expect(col, `${table}.asset_id`).toBeTruthy();
      expect(Number(col.notnull)).toBe(0);
      const indexes = await db.execute({
        sql: `SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = ?`,
        args: [table],
      });
      expect((indexes.rows as any[]).some((r) => String(r.name).includes('asset'))).toBe(true);
    }
  });
});

describe('transaction asset linking and resolution', () => {
  it('exposes asset_id and asset_name on GET /api/transactions', async () => {
    const res = await req('/api/transactions?asset_id=' + assetHome + '&limit=500');
    expect(res.status).toBe(200);
    expect(res.body.transactions.length).toBeGreaterThanOrEqual(6);
    for (const tx of res.body.transactions) {
      expect(tx.asset_id).toBe(assetHome);
      expect(tx.asset_name).toBe('Maison Test');
    }
    const rent = res.body.transactions.find((t: any) => t.id === txIds.rent);
    expect(rent.asset_source).toBe('direct');
  });

  it('resolves the asset through the recurring series when no explicit link exists', async () => {
    const res = await req('/api/transactions?search=STREAMING&limit=100');
    const oct = res.body.transactions.find((t: any) => t.id === txIds.streamOct);
    const nov = res.body.transactions.find((t: any) => t.id === txIds.streamNov);
    const dec = res.body.transactions.find((t: any) => t.id === txIds.streamCar);
    expect(oct.asset_id).toBe(assetHome);
    expect(oct.asset_source).toBe('series');
    expect(nov.asset_id).toBe(assetHome);
    // Explicit direct link wins over the series link.
    expect(dec.asset_id).toBe(assetCar);
    expect(dec.asset_source).toBe('direct');
  });

  it('applies an asset rule to all matching counterparty transactions, inflows and outflows', async () => {
    const res = await req(`/api/transactions/${txIds.boutiqueOut}/category`, 'test-user-a', {
      method: 'PATCH',
      body: JSON.stringify({
        category: 'shopping',
        asset_id: assetHome,
        apply_to_counterparty: true,
      }),
    });
    expect(res.status).toBe(200);
    expect(res.body.transaction.asset_id).toBe(assetHome);
    expect(res.body.rule).toBeTruthy();
    expect(res.body.rule.asset_id).toBe(assetHome);

    const list = await req('/api/transactions?search=BOUTIQUE&limit=100');
    expect(list.body.total).toBe(2);
    for (const tx of list.body.transactions) {
      expect(tx.asset_id).toBe(assetHome);
      expect(tx.asset_name).toBe('Maison Test');
      expect(tx.category).toBe('shopping');
    }
    const inflow = list.body.transactions.find((t: any) => t.id === txIds.boutiqueIn);
    expect(inflow.amount).toBe(15);
    expect(inflow.asset_id).toBe(assetHome);
    expect(inflow.asset_source).toBe('rule');
    const outflow = list.body.transactions.find((t: any) => t.id === txIds.boutiqueOut);
    expect(outflow.asset_source).toBe('direct');
  });

  it('can set or clear the asset without changing the category', async () => {
    const before = await req('/api/transactions?search=' + encodeURIComponent('INCONNU HORS') + '&limit=10');
    const noise = before.body.transactions[0];
    expect(noise.category_override).toBeNull();
    const res = await req(`/api/transactions/${noise.id}/category`, 'test-user-a', {
      method: 'PATCH',
      body: JSON.stringify({ asset_id: assetCar }),
    });
    expect(res.status).toBe(200);
    expect(res.body.transaction.asset_id).toBe(assetCar);
    expect(res.body.transaction.asset_name).toBe('Voiture Test');
    expect(res.body.transaction.category_override).toBeNull();

    const unlink = await req(`/api/transactions/${noise.id}/category`, 'test-user-a', {
      method: 'PATCH',
      body: JSON.stringify({ asset_id: null }),
    });
    expect(unlink.status).toBe(200);
    expect(unlink.body.transaction.asset_id).toBeNull();
  });

  it('filters by asset_id and asset_id=none', async () => {
    const car = await req('/api/transactions?asset_id=' + assetCar + '&limit=100');
    expect(car.status).toBe(200);
    expect(car.body.transactions.length).toBe(3);
    expect(car.body.transactions.every((t: any) => t.asset_id === assetCar)).toBe(true);

    const none = await req('/api/transactions?asset_id=none&limit=500');
    expect(none.status).toBe(200);
    expect(none.body.total).toBeGreaterThanOrEqual(1);
    expect(none.body.transactions.every((t: any) => t.asset_id == null)).toBe(true);
  });

  it('404s when linking to an asset owned by another user', async () => {
    const link = await req(`/api/transactions/${txIds.edf}/category`, 'test-user-a', {
      method: 'PATCH',
      body: JSON.stringify({ asset_id: assetB }),
    });
    expect(link.status).toBe(404);

    const ruleLink = await req('/api/category-rules', 'test-user-a', {
      method: 'POST',
      body: JSON.stringify({ pattern: 'X', match_type: 'contains', category: 'shopping', asset_id: assetB }),
    });
    expect(ruleLink.status).toBe(404);
  });
});

describe('recurring series asset linking', () => {
  it('exposes asset_id/asset_name and keeps the link across detector refreshes', async () => {
    // Trigger repeated detections (auto-detected branch, no user_confirmed)
    for (let i = 0; i < 2; i++) {
      const res = await req('/api/recurring?scope=personal');
      const series = res.body.series.find((s: any) => s.id === txIds.seriesId);
      expect(series.asset_id).toBe(assetHome);
      expect(series.asset_name).toBe('Maison Test');
      expect(series.user_confirmed).toBe(false);
    }

    // Confirmed branch
    const confirm = await req(`/api/recurring/${txIds.seriesId}`, 'test-user-a', {
      method: 'PATCH',
      body: JSON.stringify({ user_confirmed: true }),
    });
    expect(confirm.status).toBe(200);
    expect(confirm.body.series.asset_id).toBe(assetHome);

    // Status change must not wipe the link
    const ignored = await req(`/api/recurring/${txIds.seriesId}`, 'test-user-a', {
      method: 'PATCH',
      body: JSON.stringify({ status: 'ignored' }),
    });
    expect(ignored.status).toBe(200);
    expect(ignored.body.series.asset_id).toBe(assetHome);

    const afterRefresh = await req('/api/recurring?scope=personal');
    const series = afterRefresh.body.series.find((s: any) => s.id === txIds.seriesId);
    expect(series.asset_id).toBe(assetHome);
    expect(series.asset_name).toBe('Maison Test');

    await req(`/api/recurring/${txIds.seriesId}`, 'test-user-a', {
      method: 'PATCH',
      body: JSON.stringify({ status: 'active' }),
    });
  });

  it('404s when another user patches a series or uses an asset they do not own', async () => {
    const crossUserSeries = await req(`/api/recurring/${txIds.seriesId}`, 'test-user-b', {
      method: 'PATCH',
      body: JSON.stringify({ asset_id: assetB }),
    });
    expect(crossUserSeries.status).toBe(404);

    const crossUserAsset = await req(`/api/recurring/${txIds.seriesId}`, 'test-user-a', {
      method: 'PATCH',
      body: JSON.stringify({ asset_id: assetB }),
    });
    expect(crossUserAsset.status).toBe(404);
  });
});

describe('GET /api/assets/:id/cashflow', () => {
  it('computes actual income, outcome, net cashflow, ROI and breakdowns for a period', async () => {
    const res = await req(`/api/assets/${assetHome}/cashflow?period=2026-11`);
    expect(res.status).toBe(200);
    const body = res.body;

    expect(body.period.key).toBe('2026-11');
    expect(body.period.months).toBe(1);

    // income 1000 + 15; outcome 200 + 100 + 9.99 + 40 = 349.99
    expect(body.actual.income).toBe(1015);
    expect(body.actual.outcome).toBe(349.99);
    expect(body.actual.net_cashflow).toBe(665.01);
    expect(body.actual.transaction_count).toBe(6);
    expect(body.income).toBe(1015);
    expect(body.outcome).toBe(349.99);
    expect(body.net_cashflow).toBe(665.01);

    expect(body.actual.annualized_income).toBe(12180);
    expect(body.actual.annualized_outcome).toBe(4199.88);
    expect(body.actual.annualized_net_cashflow).toBe(7980.12);
    expect(body.monthly.income).toBe(1015);
    expect(body.monthly.net_cashflow).toBe(665.01);

    // ROI = annualized net cashflow / current_value
    expect(body.roi.basis).toBe(240000);
    expect(body.roi.basis_source).toBe('current_value');
    expect(body.roi.ratio).toBeCloseTo(7980.12 / 240000, 4);
    expect(body.roi.percent).toBeCloseTo(3.33, 2);
    expect(body.actual_roi).toBeCloseTo(7980.12 / 240000, 4);
    expect(body.actual_roi_percent).toBeCloseTo(3.33, 2);

    // Manual estimates are separate and never added into actual totals
    expect(body.manual.included_in_actual_totals).toBe(false);
    expect(body.manual.monthly_costs).toBe(150);
    expect(body.manual.monthly_revenues).toBe(200);
    expect(body.manual.monthly_net).toBe(50);
    expect(body.manual.annual_costs).toBe(1800);
    expect(body.manual.costs.length).toBe(2);
    expect(body.manual.revenues.length).toBe(1);

    // Breakdowns add back up to the actual totals
    const sumIn = body.breakdown.by_category.reduce((s: number, c: any) => s + c.income, 0);
    const sumOut = body.breakdown.by_category.reduce((s: number, c: any) => s + c.outcome, 0);
    expect(sumIn).toBeCloseTo(1015, 2);
    expect(sumOut).toBeCloseTo(349.99, 2);
    const catLoyer = body.breakdown.by_category.find((c: any) => c.category === 'loyer');
    expect(catLoyer.income).toBe(1000);
    const catShopping = body.breakdown.by_category.find((c: any) => c.category === 'shopping');
    expect(catShopping.income).toBe(15);
    expect(catShopping.outcome).toBe(40);

    // Recurring breakdown and linked series
    const seriesBucket = body.breakdown.by_recurring.find((r: any) => r.recurring_id === txIds.seriesId);
    expect(seriesBucket).toBeTruthy();
    expect(seriesBucket.outcome).toBe(9.99);
    const linkedSeries = body.recurring.find((r: any) => r.id === txIds.seriesId);
    expect(linkedSeries.asset_id).toBe(assetHome);
    expect(linkedSeries.asset_name).toBe('Maison Test');
    expect(linkedSeries.period_outcome).toBe(9.99);

    // Linked transactions list: 6 rows, no duplicates even when linked several ways
    expect(body.transactions.length).toBe(6);
    const streamTx = body.transactions.find((t: any) => t.id === txIds.streamNov);
    expect(streamTx.asset_source).toBe('series');
    const boutOut = body.transactions.find((t: any) => t.id === txIds.boutiqueOut);
    expect(boutOut.asset_source).toBe('direct'); // explicit link wins over rule too
    const mortgageTx = body.transactions.find((t: any) => t.id === txIds.mortgage);
    expect(mortgageTx.is_mortgage).toBe(true);
  });

  it('keeps the linked loan separate and does not add it on top of mortgage transactions', async () => {
    const res = await req(`/api/assets/${assetHome}/cashflow?period=2026-11`);
    const { loan, actual } = res.body;
    expect(loan.linked).toBe(true);
    expect(loan.account_id).toBe(loanAccA);
    expect(loan.monthly_payment).toBe(800);
    expect(loan.insurance_monthly).toBe(50);
    expect(loan.monthly_total).toBe(850);
    expect(loan.annualized_total).toBe(10200);
    expect(loan.included_in_actual_totals).toBe(false);
    expect(loan.mortgage_transaction_count).toBe(1);
    expect(loan.mortgage_transactions_total).toBe(100);
    expect(loan.overlaps_linked_mortgage_transactions).toBe(true);
    // Actual outcome is the mortgage transaction once, never plus the 850 instalment.
    expect(actual.outcome).toBe(349.99);
  });

  it('reports cost of ownership for a vehicle using acquisition cost fallback', async () => {
    const res = await req(`/api/assets/${assetCar}/cashflow?period=2026-11`);
    expect(res.status).toBe(200);
    const body = res.body;
    expect(body.actual.income).toBe(100);
    expect(body.actual.outcome).toBe(500);
    expect(body.actual.net_cashflow).toBe(-400);
    expect(body.actual.annualized_net_cashflow).toBe(-4800);
    expect(body.roi.applicable).toBe(false);
    expect(body.roi.basis).toBe(21500);
    expect(body.roi.basis_source).toBe('acquisition_cost');
    expect(body.actual_roi).toBeNull();
    expect(body.total_outcome).toBe(500);
    expect(body.net_cost_of_ownership).toBe(400);
    expect(body.cost_of_ownership.total_outcome).toBe(500);
    expect(body.cost_of_ownership.total_income).toBe(100);
    expect(body.cost_of_ownership.net_cost_of_ownership).toBe(400);
    expect(body.cost_of_ownership.annualized_net_cost_of_ownership).toBe(4800);
  });

  it('falls back to purchase_price + notary_fees + travaux for real estate ROI', async () => {
    const res = await req(`/api/assets/${assetFallback}/cashflow?period=2026-11`);
    expect(res.status).toBe(200);
    expect(res.body.roi.applicable).toBe(true);
    expect(res.body.roi.basis).toBe(110000);
    expect(res.body.roi.basis_source).toBe('acquisition_cost');
    expect(res.body.roi.ratio).toBeCloseTo(12000 / 110000, 4);
    expect(res.body.roi.percent).toBeCloseTo(10.91, 2);
  });

  it('supports 12m, ytd, all and invalid periods', async () => {
    const all = await req(`/api/assets/${assetHome}/cashflow?period=all`);
    expect(all.status).toBe(200);
    const allTx = all.body.transactions.map((t: any) => t.id);
    expect(allTx).toContain(txIds.old);
    expect(allTx).toContain(txIds.rent);
    expect(all.body.period.months).toBeGreaterThanOrEqual(1);

    const ytd = await req(`/api/assets/${assetHome}/cashflow?period=ytd`);
    expect(ytd.status).toBe(200);
    expect(ytd.body.period.key).toBe('ytd');
    expect(ytd.body.period.from.endsWith('-01-01')).toBe(true);

    const m12 = await req(`/api/assets/${assetHome}/cashflow?period=12m`);
    expect(m12.status).toBe(200);
    expect(m12.body.period.months).toBe(12);

    const bad = await req(`/api/assets/${assetHome}/cashflow?period=not-a-period`);
    expect(bad.status).toBe(400);
  });

  it('isolates assets and cashflow by user', async () => {
    const cross = await req(`/api/assets/${assetHome}/cashflow`, 'test-user-b');
    expect(cross.status).toBe(404);

    const listB = await req('/api/assets', 'test-user-b');
    expect(listB.status).toBe(200);
    expect(listB.body.every((a: any) => a.user_id === userB)).toBe(true);
    expect(listB.body.some((a: any) => a.id === assetHome)).toBe(false);

    const getCross = await req(`/api/assets/${assetHome}`, 'test-user-b');
    expect(getCross.status).toBe(404);

    const patchCross = await req(`/api/assets/${assetHome}`, 'test-user-b', {
      method: 'PATCH',
      body: JSON.stringify({ name: 'Hacked' }),
    });
    expect(patchCross.status).toBe(404);

    const delCross = await req(`/api/assets/${assetHome}`, 'test-user-b', { method: 'DELETE' });
    expect(delCross.status).toBe(404);
  });
});
