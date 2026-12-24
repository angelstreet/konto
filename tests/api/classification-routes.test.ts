import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Self-contained API tests: temp libsql file + synthetic fixtures, no real data.

let app: any;
let db: any;
let dbMod: any;
let tempDir: string;
let userA: number;
let userB: number;
let accPersonalA: number;
let accProA: number;
let accPersonalB: number;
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

async function seedAccount(userId: number, usage: string, name: string): Promise<number> {
  const res = await db.execute({
    sql: `INSERT INTO bank_accounts (user_id, provider, name, usage, type, balance)
          VALUES (?, 'test', ?, ?, 'checking', 1000)`,
    args: [userId, name, usage],
  });
  return Number(res.lastInsertRowid);
}

async function seedTx(accountId: number, date: string, amount: number, label: string, txHash: string | null, extra: { counterparty_key?: string | null } = {}): Promise<number> {
  const res = await db.execute({
    sql: `INSERT INTO transactions (bank_account_id, date, amount, label, category, tx_hash, counterparty_key)
          VALUES (?, ?, ?, ?, NULL, ?, ?)`,
    args: [accountId, date, amount, label, txHash, extra.counterparty_key ?? null],
  });
  return Number(res.lastInsertRowid);
}

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'konto-classification-'));
  process.env.TURSO_DATABASE_URL = `file:${join(tempDir, 'test.db')}`;
  delete process.env.TURSO_AUTH_TOKEN;

  dbMod = await import('../../backend/src/db.js');
  db = dbMod.default;
  await dbMod.initDatabase();
  await dbMod.migrateDatabase();

  userA = await dbMod.ensureUser('test-user-a');
  userB = await dbMod.ensureUser('test-user-b');

  accPersonalA = await seedAccount(userA, 'personal', 'Perso A');
  accProA = await seedAccount(userA, 'professional', 'Pro A');
  accPersonalB = await seedAccount(userB, 'personal', 'Perso B');

  // User A personal: recurring fixed Netflix (3 months)
  txIds.netflix1 = await seedTx(accPersonalA, '2026-10-10', -9.99, 'PRLV SEPA NETFLIX', 'a_net_1');
  await seedTx(accPersonalA, '2026-11-10', -9.99, 'PRLV SEPA NETFLIX', 'a_net_2');
  await seedTx(accPersonalA, '2026-12-10', -9.99, 'PRLV SEPA NETFLIX', 'a_net_3');

  // Recurring variable EDF (3 months)
  await seedTx(accPersonalA, '2026-10-05', -60, 'PRLV SEPA EDF CLI 12345678', 'a_edf_1');
  await seedTx(accPersonalA, '2026-11-05', -70, 'PRLV SEPA EDF CLI 12345678', 'a_edf_2');
  await seedTx(accPersonalA, '2026-12-05', -65, 'PRLV SEPA EDF CLI 12345678', 'a_edf_3');

  // Classification fixtures
  txIds.pret = await seedTx(accPersonalA, '2026-09-01', -100, 'PRLV SEPA ECHEANCE PRET 00123456789', 'a_pret');
  txIds.ms = await seedTx(accPersonalA, '2026-09-02', -20, 'PAIEMENT CB MICROSOFT 365', 'a_ms');
  txIds.ass = await seedTx(accPersonalA, '2026-09-03', -22, 'PRLV SEPA ASSURANCE HABITATION', 'a_ass');
  txIds.picardie = await seedTx(accPersonalA, '2026-09-04', -30, 'PAIEMENT CB PICARDIE', 'a_pic');
  txIds.sgt = await seedTx(accPersonalA, '2026-09-05', -15, 'PRLV SEPA FACT SGT', 'a_sgt');
  txIds.copro = await seedTx(accPersonalA, '2026-09-06', -200, 'PRLV SEPA CHARGES COPRO', 'a_copro');
  await seedTx(accPersonalA, '2026-09-07', -180, 'TAXE HABITATION 2026', 'a_taxe_hab');
  await seedTx(accPersonalA, '2026-09-08', -90, 'PRÉLÈVEMENT ÉLECTRICITÉ DIRECT', 'a_elec_acc');
  await seedTx(accPersonalA, '2026-09-09', -45, 'PRLV SEPA CA BRIE-PICARDIE ADI CONTRAT 445566', 'a_adi');
  await seedTx(accPersonalA, '2026-09-10', -20, 'PAIEMENT CB CURSOR', 'a_cursor');

  // Read-side dedupe group: same account/date/amount, one hashless + matching label
  await seedTx(accPersonalA, '2026-08-15', -45.5, 'PRLV SEPA SPOTIFY', 'dup_hash_1');
  await seedTx(accPersonalA, '2026-08-15', -45.5, 'PRLV SEPA SPOTIFY', null);
  await seedTx(accPersonalA, '2026-08-15', -45.5, 'PRLV SEPA SPOTIFY', 'dup_hash_2');
  // Same date/amount but different merchants with hashes: both kept
  await seedTx(accPersonalA, '2026-08-16', -12, 'PAIEMENT CB CAFE BLEU', 'cafe1');
  await seedTx(accPersonalA, '2026-08-16', -12, 'PAIEMENT CB CAFE ROUGE', 'cafe2');

  // Override + apply-to-counterparty fixture
  txIds.boutique1 = await seedTx(accPersonalA, '2026-09-08', -33, 'PAIEMENT CB BOUTIQUE INCONNUE', 'bout1');
  txIds.boutique2 = await seedTx(accPersonalA, '2026-09-09', -44, 'PAIEMENT CB BOUTIQUE INCONNUE', 'bout2');

  // User A professional: recurring Slack + OpenAI SaaS
  await seedTx(accProA, '2026-10-01', -8, 'PRLV SEPA SLACK', 'pro_slack_1');
  await seedTx(accProA, '2026-11-01', -8, 'PRLV SEPA SLACK', 'pro_slack_2');
  await seedTx(accProA, '2026-12-01', -8, 'PRLV SEPA SLACK', 'pro_slack_3');
  await seedTx(accProA, '2026-09-10', -29, 'PAIEMENT CB OPENAI', 'pro_openai');

  // User B fixtures (isolation checks)
  await seedTx(accPersonalB, '2026-10-02', -5, 'PRLV SEPA EDF', 'b_edf_1');
  await seedTx(accPersonalB, '2026-11-02', -5, 'PRLV SEPA EDF', 'b_edf_2');
  await seedTx(accPersonalB, '2026-12-02', -5, 'PRLV SEPA EDF', 'b_edf_3');

  const { Hono } = await import('hono');
  const classificationRoutes = (await import('../../backend/src/routes/classification.js')).default;
  const transactionsRoutes = (await import('../../backend/src/routes/transactions.js')).default;
  const analyticsRoutes = (await import('../../backend/src/routes/analytics.js')).default;

  app = new Hono();
  app.use('*', async (c: any, next: any) => {
    const user = c.req.header('x-test-user');
    if (user) (c as any).clerkUserId = user;
    await next();
  });
  app.route('', classificationRoutes);
  app.route('', transactionsRoutes);
  app.route('', analyticsRoutes);
});

afterAll(() => {
  try { rmSync(tempDir, { recursive: true, force: true }); } catch { /* ignore */ }
});

describe('GET /api/transactions — classification, dedupe, filters', () => {
  it('returns computed categories for synthetic labels', async () => {
    const res = await req('/api/transactions?limit=500');
    expect(res.status).toBe(200);
    const byLabel = new Map<string, any>();
    for (const tx of res.body.transactions) {
      if (!byLabel.has(tx.label)) byLabel.set(tx.label, tx);
    }
    expect(byLabel.get('PRLV SEPA ECHEANCE PRET 00123456789').category).toBe('prêt');
    expect(byLabel.get('PAIEMENT CB MICROSOFT 365').category).toBe('logiciels pro');
    expect(byLabel.get('PRLV SEPA ASSURANCE HABITATION').category).toBe('assurance');
    expect(byLabel.get('PRLV SEPA FACT SGT').category).toBe('frais bancaires');
    expect(byLabel.get('PRLV SEPA CHARGES COPRO').category).toBe('charges/syndic');
    expect(byLabel.get('PAIEMENT CB PICARDIE').category).not.toBe('alimentation');
    expect(byLabel.get('PRLV SEPA EDF CLI 12345678').category).toBe('électricité');
    expect(byLabel.get('TAXE HABITATION 2026').category).toBe('impôts');
    expect(byLabel.get('PRÉLÈVEMENT ÉLECTRICITÉ DIRECT').category).toBe('électricité');
    expect(byLabel.get('PRLV SEPA CA BRIE-PICARDIE ADI CONTRAT 445566').category).toBe('assurance emprunteur');
    expect(byLabel.get('PAIEMENT CB CURSOR').category).toBe('logiciels pro');
  });

  it('collapses duplicate rows read-side without deleting them', async () => {
    const spotify = await req('/api/transactions?search=SPOTIFY&limit=100');
    expect(spotify.body.total).toBe(1);
    const cafe = await req('/api/transactions?search=CAFE&limit=100');
    expect(cafe.body.total).toBe(2);

    const count = await db.execute({
      sql: "SELECT COUNT(*) as cnt FROM transactions WHERE label = 'PRLV SEPA SPOTIFY'",
      args: [],
    });
    expect(Number((count.rows[0] as any).cnt)).toBe(3);
  });

  it('filters by category and by uncategorized', async () => {
    const elec = await req(`/api/transactions?category=${encodeURIComponent('électricité')}&limit=100`);
    expect(elec.status).toBe(200);
    expect(elec.body.total).toBe(4);
    expect(elec.body.transactions.every((t: any) => t.category === 'électricité')).toBe(true);

    const uncat = await req('/api/transactions?category=uncategorized&limit=100');
    expect(uncat.body.total).toBeGreaterThanOrEqual(1);
    expect(uncat.body.transactions.every((t: any) => t.category === 'autre')).toBe(true);
    expect(uncat.body.transactions.some((t: any) => t.label === 'PAIEMENT CB PICARDIE')).toBe(true);
  });

  it('marks recurring transactions with a badge', async () => {
    const res = await req('/api/transactions?search=NETFLIX&limit=100');
    expect(res.body.total).toBe(3);
    expect(res.body.transactions.every((t: any) => t.is_recurring === true)).toBe(true);
    expect(res.body.transactions[0].recurring_cadence).toBe('monthly');
  });
});

describe('category rules CRUD and scoping', () => {
  let ruleId: number;

  it('seeds system rules per user', async () => {
    const res = await req('/api/category-rules');
    expect(res.status).toBe(200);
    const system = res.body.rules.filter((r: any) => r.source === 'system');
    expect(system.length).toBeGreaterThan(15);
  });

  it('creates, lists, updates and deletes a user rule', async () => {
    const created = await req('/api/category-rules', 'test-user-a', {
      method: 'POST',
      body: JSON.stringify({ pattern: 'BOUTIQUE TEST', match_type: 'contains', category: 'services', scope: 'personal', priority: 120 }),
    });
    expect(created.status).toBe(200);
    ruleId = created.body.rule.id;
    expect(created.body.rule.source).toBe('user');

    const list = await req('/api/category-rules');
    expect(list.body.rules.some((r: any) => r.id === ruleId)).toBe(true);

    const patched = await req(`/api/category-rules/${ruleId}`, 'test-user-a', {
      method: 'PATCH',
      body: JSON.stringify({ category: 'shopping' }),
    });
    expect(patched.status).toBe(200);
    expect(patched.body.rule.category).toBe('shopping');

    // User B cannot see or delete user A's rule
    const listB = await req('/api/category-rules', 'test-user-b');
    expect(listB.body.rules.some((r: any) => r.id === ruleId)).toBe(false);
    const deleteB = await req(`/api/category-rules/${ruleId}`, 'test-user-b', { method: 'DELETE' });
    expect(deleteB.status).toBe(404);

    const deleted = await req(`/api/category-rules/${ruleId}`, 'test-user-a', { method: 'DELETE' });
    expect(deleted.status).toBe(200);
    const listAfter = await req('/api/category-rules');
    expect(listAfter.body.rules.some((r: any) => r.id === ruleId)).toBe(false);
  });

  it('rejects invalid regex patterns', async () => {
    const res = await req('/api/category-rules', 'test-user-a', {
      method: 'POST',
      body: JSON.stringify({ pattern: '([', match_type: 'regex', category: 'shopping' }),
    });
    expect(res.status).toBe(400);
  });
});

describe('PATCH /api/transactions/:id/category and counterparties', () => {
  it('sets an override and creates a user rule when apply_to_counterparty is true', async () => {
    const res = await req(`/api/transactions/${txIds.boutique1}/category`, 'test-user-a', {
      method: 'PATCH',
      body: JSON.stringify({ category: 'shopping', apply_to_counterparty: true }),
    });
    expect(res.status).toBe(200);
    expect(res.body.transaction.category_override).toBe('shopping');
    expect(res.body.rule).toBeTruthy();
    expect(res.body.rule.source).toBe('user');

    const list = await req('/api/transactions?search=BOUTIQUE&limit=100');
    expect(list.body.total).toBe(2);
    for (const tx of list.body.transactions) {
      expect(tx.category).toBe('shopping');
    }
    const second = list.body.transactions.find((t: any) => t.id === txIds.boutique2);
    expect(second.category_source).toBe('user_rule');

    const cps = await req('/api/counterparties');
    const cp = cps.body.counterparties.find((c: any) => c.normalized_key.includes('BOUTIQUE INCONNUE'));
    expect(cp).toBeTruthy();
    expect(cp.default_category).toBe('shopping');
    expect(cp.tx_count).toBe(2);
  });

  it('clears an override with null category', async () => {
    const res = await req(`/api/transactions/${txIds.boutique1}/category`, 'test-user-a', {
      method: 'PATCH',
      body: JSON.stringify({ category: null }),
    });
    expect(res.status).toBe(200);
    expect(res.body.transaction.category_override).toBeNull();
  });

  it('filters uncategorized counterparties', async () => {
    const res = await req('/api/counterparties?uncategorized=1');
    expect(res.status).toBe(200);
    expect(res.body.counterparties.length).toBeGreaterThanOrEqual(1);
    expect(res.body.counterparties.every((c: any) => c.uncategorized === true)).toBe(true);
    expect(res.body.counterparties.some((c: any) => c.normalized_key.includes('BOUTIQUE INCONNUE'))).toBe(false);
  });

  it('404s on a transaction from another user', async () => {
    const res = await req(`/api/transactions/${txIds.boutique1}/category`, 'test-user-b', {
      method: 'PATCH',
      body: JSON.stringify({ category: 'shopping' }),
    });
    expect(res.status).toBe(404);
  });
});

describe('GET /api/recurring and PATCH /api/recurring/:id', () => {
  it('returns personal recurring series with cadence, fixed/variable and next date', async () => {
    const res = await req('/api/recurring?scope=personal');
    expect(res.status).toBe(200);
    const netflix = res.body.series.find((s: any) => s.display_name === 'NETFLIX');
    const edf = res.body.series.find((s: any) => s.display_name === 'EDF');
    expect(netflix).toBeTruthy();
    expect(netflix.cadence).toBe('monthly');
    expect(netflix.expected_amount).toBe(9.99);
    expect(netflix.amount_varies).toBe(false);
    expect(netflix.next_expected).toBe('2027-01-10');
    expect(netflix.occurrences).toBe(3);
    expect(edf).toBeTruthy();
    expect(edf.expected_amount).toBe(65);
    expect(edf.amount_varies).toBe(true);
    expect(edf.next_expected).toBe('2027-01-05');
    expect(res.body.total_monthly).toBeGreaterThan(0);
    expect(res.body.count).toBeGreaterThanOrEqual(2);
    // Professional series are not in the personal scope
    expect(res.body.series.some((s: any) => s.display_name === 'SLACK')).toBe(false);
  });

  it('returns professional series with scope=pro and hides personal ones', async () => {
    const res = await req('/api/recurring?scope=pro');
    expect(res.status).toBe(200);
    expect(res.body.series.some((s: any) => s.display_name === 'SLACK')).toBe(true);
    expect(res.body.series.every((s: any) => s.usage === 'professional')).toBe(true);
  });

  it('scopes series to the authenticated user', async () => {
    const resA = await req('/api/recurring?scope=personal', 'test-user-a');
    const resB = await req('/api/recurring?scope=personal', 'test-user-b');
    const edfA = resA.body.series.find((s: any) => s.display_name === 'EDF');
    expect(edfA).toBeTruthy();
    expect(resB.body.series.some((s: any) => s.display_name === 'NETFLIX')).toBe(false);
    // User B cannot PATCH user A's series
    const patchB = await req(`/api/recurring/${edfA.id}`, 'test-user-b', {
      method: 'PATCH',
      body: JSON.stringify({ user_confirmed: true }),
    });
    expect(patchB.status).toBe(404);
  });

  it('confirms and edits a series, and the edit survives re-detection', async () => {
    const list = await req('/api/recurring?scope=personal');
    const netflix = list.body.series.find((s: any) => s.display_name === 'NETFLIX');
    const patch = await req(`/api/recurring/${netflix.id}`, 'test-user-a', {
      method: 'PATCH',
      body: JSON.stringify({ user_confirmed: true, expected_amount: 12.5, category: 'loisirs' }),
    });
    expect(patch.status).toBe(200);
    expect(patch.body.series.user_confirmed).toBe(true);
    expect(patch.body.series.expected_amount).toBe(12.5);

    const again = await req('/api/recurring?scope=personal');
    const refreshed = again.body.series.find((s: any) => s.id === netflix.id);
    expect(refreshed.user_confirmed).toBe(true);
    expect(refreshed.expected_amount).toBe(12.5);
  });

  it('rejects invalid cadence', async () => {
    const list = await req('/api/recurring?scope=personal');
    const id = list.body.series[0].id;
    const res = await req(`/api/recurring/${id}`, 'test-user-a', {
      method: 'PATCH',
      body: JSON.stringify({ cadence: 'weekly' }),
    });
    expect(res.status).toBe(400);
  });

  it('backs /api/analysis/subscriptions', async () => {
    const res = await req('/api/analysis/subscriptions?usage=personal');
    expect(res.status).toBe(200);
    expect(res.body.count).toBeGreaterThanOrEqual(2);
    expect(Array.isArray(res.body.subscriptions)).toBe(true);
    expect(res.body.totalMonthly).toBeLessThan(0);
    expect(res.body.subscriptions.some((s: any) => s.merchant === 'NETFLIX')).toBe(true);
  });
});

describe('analysis categories and summary use the classifier', () => {
  it('GET /api/analysis/categories returns split categories', async () => {
    const res = await req('/api/analysis/categories?months=6&usage=personal');
    expect(res.status).toBe(200);
    const names = res.body.categories.map((c: any) => c.name);
    expect(names).toContain('électricité');
    expect(names).toContain('assurance');
    expect(names).toContain('prêt');
    expect(names).toContain('frais bancaires');
    expect(names).toContain('charges/syndic');
  });

  it('GET /api/analysis/summary reports top category and recurring count', async () => {
    const res = await req('/api/analysis/summary?usage=personal');
    expect(res.status).toBe(200);
    expect(res.body.budget).toBeTruthy();
    expect(res.body.subscriptions.count).toBeGreaterThanOrEqual(2);
    expect(res.body.subscriptions.monthly).toBeLessThan(0);
  });
});

describe('recurring status persistence, active totals and read-only list', () => {
  it('keeps paused status across GET /api/recurring and excludes it from totals', async () => {
    const before = await req('/api/recurring?scope=personal');
    const target = before.body.series.find((s: any) => s.display_name === 'EDF');
    expect(target).toBeTruthy();
    expect(target.status).toBe('active');

    const patch = await req(`/api/recurring/${target.id}`, 'test-user-a', {
      method: 'PATCH',
      body: JSON.stringify({ status: 'paused' }),
    });
    expect(patch.status).toBe(200);
    expect(patch.body.series.status).toBe('paused');

    const after1 = await req('/api/recurring?scope=personal');
    const paused1 = after1.body.series.find((s: any) => s.id === target.id);
    expect(paused1.status).toBe('paused');

    const after2 = await req('/api/recurring?scope=personal');
    const paused2 = after2.body.series.find((s: any) => s.id === target.id);
    expect(paused2.status).toBe('paused');
    expect(after2.body.total_monthly).toBeCloseTo(before.body.total_monthly - target.monthly_amount, 2);
    expect(after2.body.total_yearly).toBeCloseTo(before.body.total_yearly - target.yearly_amount, 2);
    expect(after2.body.count).toBe(before.body.count - 1);

    await req(`/api/recurring/${target.id}`, 'test-user-a', {
      method: 'PATCH',
      body: JSON.stringify({ status: 'active' }),
    });
  });

  it('excludes ignored series from total_monthly and total_yearly', async () => {
    const before = await req('/api/recurring?scope=personal');
    const target = before.body.series.find((s: any) => s.display_name === 'NETFLIX');
    expect(target).toBeTruthy();

    const patch = await req(`/api/recurring/${target.id}`, 'test-user-a', {
      method: 'PATCH',
      body: JSON.stringify({ status: 'ignored' }),
    });
    expect(patch.status).toBe(200);

    const after = await req('/api/recurring?scope=personal');
    expect(after.body.series.find((s: any) => s.id === target.id).status).toBe('ignored');
    expect(after.body.total_monthly).toBeCloseTo(before.body.total_monthly - target.monthly_amount, 2);
    expect(after.body.total_yearly).toBeCloseTo(before.body.total_yearly - target.yearly_amount, 2);
    expect(after.body.fixed_count).toBe(before.body.fixed_count - (target.amount_varies ? 0 : 1));
    expect(after.body.variable_count).toBe(before.body.variable_count - (target.amount_varies ? 1 : 0));

    await req(`/api/recurring/${target.id}`, 'test-user-a', {
      method: 'PATCH',
      body: JSON.stringify({ status: 'active' }),
    });
  });

  it('GET /api/transactions reads persisted recurring rows without running detection upserts', async () => {
    // New recurring trio inserted after detection has already persisted rows for user A.
    await seedTx(accPersonalA, '2026-10-15', -21, 'PRLV SEPA NOUVEAU SERVEUR', 'ns1');
    await seedTx(accPersonalA, '2026-11-15', -21, 'PRLV SEPA NOUVEAU SERVEUR', 'ns2');
    await seedTx(accPersonalA, '2026-12-15', -21, 'PRLV SEPA NOUVEAU SERVEUR', 'ns3');

    const before = await db.execute({
      sql: `SELECT COUNT(*) as cnt FROM recurring_series rs
            JOIN counterparties c ON c.id = rs.counterparty_id
            WHERE rs.user_id = ? AND c.normalized_key = 'NOUVEAU SERVEUR'`,
      args: [userA],
    });
    expect(Number((before.rows[0] as any).cnt)).toBe(0);

    const list = await req('/api/transactions?search=NOUVEAU SERVEUR&limit=10');
    expect(list.status).toBe(200);
    expect(list.body.total).toBe(3);

    const afterList = await db.execute({
      sql: `SELECT COUNT(*) as cnt FROM recurring_series rs
            JOIN counterparties c ON c.id = rs.counterparty_id
            WHERE rs.user_id = ? AND c.normalized_key = 'NOUVEAU SERVEUR'`,
      args: [userA],
    });
    expect(Number((afterList.rows[0] as any).cnt)).toBe(0);

    const recurring = await req('/api/recurring?scope=personal');
    expect(recurring.body.series.some((s: any) => s.display_name === 'NOUVEAU SERVEUR')).toBe(true);
  });
});

describe('boosted classification coverage and system rule convergence', () => {
  it('classifies investment, interest and home-insurance labels through the API', async () => {
    const acc = await seedAccount(userB, 'personal', 'Coverage synthetic');
    const expected: Array<[string, string]> = [
      ['PRLV SEPA ACHAT CRYPTO', 'investissement'],
      ['PRLV SEPA ACHAT BTC', 'investissement'],
      ['PRLV SEPA ACHAT ETH', 'investissement'],
      ['PRLV SEPA ACHAT SOL', 'investissement'],
      ['PRLV SEPA ACHAT USDC', 'investissement'],
      ['PRLV SEPA ACHAT ACTIONS', 'investissement'],
      ['PRLV SEPA VERSEMENT PER', 'investissement'],
      ['PRLV SEPA VERSEMENT COMPTE TITRES', 'investissement'],
      ['PRLV SEPA VERSEMENT COMPTE TITRE ORDINAIRE', 'investissement'],
      ['PRLV SEPA VERSEMENT ESSENTIEL', 'investissement'],
      ["PRLV SEPA PAIEMENT D'INTÉRÊTS", 'investissement'],
      ["PRLV SEPA PAIEMENT D'INTERETS", 'investissement'],
      ['PRLV SEPA PAIEMENT DIVIDENDES', 'investissement'],
      ['PRLV SEPA HABITATION BQ000000', 'assurance'],
      ['PRLV SEPA ASSURANCE HABITATION', 'assurance'],
      ['PRLV SEPA TAXE HABITATION BQ000000', 'impôts'],
      ['PRLV SEPA INTERETS DEBITEURS', 'frais bancaires'],
    ];
    let i = 0;
    for (const [label] of expected) {
      i += 1;
      await seedTx(acc, '2026-09-20', -10 - i, label, `coverage_${i}`);
    }

    const res = await req('/api/transactions?limit=500', 'test-user-b');
    expect(res.status).toBe(200);
    const byLabel = new Map<string, any>();
    for (const tx of res.body.transactions) byLabel.set(tx.label, tx);
    for (const [label, category] of expected) {
      expect(byLabel.get(label)?.category, label).toBe(category);
    }
  });

  it('converges existing system rows on GET /api/category-rules while preserving user rules and asset links', async () => {
    const { SYSTEM_RULES } = await import('../../backend/src/categorizer.js');
    const syncUserId = await dbMod.ensureUser('test-user-sync');

    const assetRes = await db.execute({
      sql: `INSERT INTO assets (user_id, type, name) VALUES (?, 'other', 'Synthetic asset')`,
      args: [syncUserId],
    });
    const assetId = Number(assetRes.lastInsertRowid);

    // Simulate a user seeded with a previous SYSTEM_RULES set of the same size:
    // one changed rule (wrong category/priority, with an asset link), one stale
    // rule, and one current rule missing.
    const changedRule = SYSTEM_RULES[0];
    let changedRowId = 0;
    for (let idx = 0; idx < SYSTEM_RULES.length; idx += 1) {
      const rule = SYSTEM_RULES[idx];
      if (idx === SYSTEM_RULES.length - 1) continue; // leave one current rule missing
      const isChanged = idx === 0;
      const ins = await db.execute({
        sql: `INSERT INTO category_rules (user_id, pattern, match_type, category, scope, priority, source, asset_id)
              VALUES (?, ?, 'regex', ?, ?, ?, 'system', ?)`,
        args: [
          syncUserId,
          rule.pattern.source,
          isChanged ? 'shopping' : rule.category,
          rule.scope,
          isChanged ? 1 : rule.priority,
          isChanged ? assetId : null,
        ],
      });
      if (isChanged) changedRowId = Number(ins.lastInsertRowid);
    }
    await db.execute({
      sql: `INSERT INTO category_rules (user_id, pattern, match_type, category, scope, priority, source)
            VALUES (?, 'SYNTHETIC OBSOLETE SYSTEM RULE', 'regex', 'autre', 'all', 5, 'system')`,
      args: [syncUserId],
    });
    await db.execute({
      sql: `INSERT INTO category_rules (user_id, pattern, match_type, category, scope, priority, source)
            VALUES (?, 'SYNTHETIC USER RULE', 'contains', 'loisirs', 'personal', 123, 'user')`,
      args: [syncUserId],
    });

    const res = await req('/api/category-rules', 'test-user-sync');
    expect(res.status).toBe(200);

    const expectedPatterns = SYSTEM_RULES.map((r: any) => r.pattern.source).sort();
    const syncSystemRows = (rules: any[]) => rules.filter((r) => r.source === 'system');
    const system = syncSystemRows(res.body.rules);
    expect(system.map((r: any) => r.pattern).sort()).toEqual(expectedPatterns);
    expect(system).toHaveLength(SYSTEM_RULES.length);

    const changed = system.find((r: any) => r.pattern === changedRule.pattern.source);
    expect(changed.id).toBe(changedRowId);
    expect(changed.category).toBe(changedRule.category);
    expect(changed.priority).toBe(changedRule.priority);
    expect(changed.scope).toBe(changedRule.scope);
    expect(changed.match_type).toBe('regex');
    expect(changed.asset_id).toBe(assetId);

    expect(res.body.rules.some((r: any) => r.pattern === 'SYNTHETIC OBSOLETE SYSTEM RULE')).toBe(false);
    const userRules = res.body.rules.filter((r: any) => r.source === 'user');
    expect(userRules).toHaveLength(1);
    expect(userRules[0]).toMatchObject({
      pattern: 'SYNTHETIC USER RULE',
      match_type: 'contains',
      category: 'loisirs',
      scope: 'personal',
      priority: 123,
    });

    // Idempotent: a second sync leaves the same rows intact.
    const again = await req('/api/category-rules', 'test-user-sync');
    expect(syncSystemRows(again.body.rules).map((r: any) => r.pattern).sort()).toEqual(expectedPatterns);
    expect(again.body.rules.filter((r: any) => r.source === 'user')).toHaveLength(1);
    const changedAgain = again.body.rules.find((r: any) => r.pattern === changedRule.pattern.source && r.source === 'system');
    expect(changedAgain.id).toBe(changedRowId);
    expect(changedAgain.asset_id).toBe(assetId);
  });
});
