import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Self-contained API tests: temp libsql file + synthetic fixtures, no real data.

let app: any;
let db: any;
let tempDir: string;
let accPersonalA: number;
let accProA1: number;
let accProA2: number;
let accPersonalB: number;

async function req(path: string, user = 'scope-user-a') {
  const res = await app.request(path, { headers: { 'x-test-user': user } });
  let body: any = null;
  try { body = await res.json(); } catch { /* no body */ }
  return { status: res.status, body };
}

async function seedCompany(userId: number, name: string): Promise<number> {
  const res = await db.execute({
    sql: `INSERT INTO companies (user_id, name) VALUES (?, ?)`,
    args: [userId, name],
  });
  return Number(res.lastInsertRowid);
}

async function seedAccount(userId: number, usage: string, name: string, companyId: number | null = null): Promise<number> {
  const res = await db.execute({
    sql: `INSERT INTO bank_accounts (user_id, provider, name, usage, type, balance, company_id)
          VALUES (?, 'test', ?, ?, 'checking', 1000, ?)`,
    args: [userId, name, usage, companyId],
  });
  return Number(res.lastInsertRowid);
}

async function seedTx(accountId: number, date: string, amount: number, label: string, category: string, txHash: string): Promise<void> {
  await db.execute({
    sql: `INSERT INTO transactions (bank_account_id, date, amount, label, category, tx_hash)
          VALUES (?, ?, ?, ?, ?, ?)`,
    args: [accountId, date, amount, label, category, txHash],
  });
}

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'konto-analytics-scope-'));
  process.env.TURSO_DATABASE_URL = `file:${join(tempDir, 'test.db')}`;
  delete process.env.TURSO_AUTH_TOKEN;

  const dbMod = await import('../../backend/src/db.js');
  db = dbMod.default;
  await dbMod.initDatabase();
  await dbMod.migrateDatabase();

  const userA = await dbMod.ensureUser('scope-user-a');
  const userB = await dbMod.ensureUser('scope-user-b');

  const company1 = await seedCompany(userA, 'Societe Un');
  const company2 = await seedCompany(userA, 'Societe Deux');
  accPersonalA = await seedAccount(userA, 'personal', 'Perso A');
  accProA1 = await seedAccount(userA, 'professional', 'Pro A1', company1);
  accProA2 = await seedAccount(userA, 'professional', 'Pro A2', company2);
  accPersonalB = await seedAccount(userB, 'personal', 'Perso B');

  // Main analytics period: 2026-02.
  await seedTx(accPersonalA, '2026-02-05', 5000, 'SALAIRE ACME', 'salaire', 'a-perso-inc');
  await seedTx(accPersonalA, '2026-02-06', -1000, 'LOYER 1 RUE EXEMPLE', 'logement', 'a-perso-exp');
  await seedTx(accProA1, '2026-02-07', 3000, 'FACTURE CLIENT UN', 'ventes', 'a-pro1-inc');
  await seedTx(accProA1, '2026-02-08', -500, 'ABONNEMENT LOGICIEL UN', 'logiciels pro', 'a-pro1-exp');
  await seedTx(accProA2, '2026-02-09', 7000, 'FACTURE CLIENT DEUX', 'ventes', 'a-pro2-inc');
  await seedTx(accProA2, '2026-02-10', -1200, 'ABONNEMENT LOGICIEL DEUX', 'logiciels pro', 'a-pro2-exp');
  await seedTx(accPersonalB, '2026-02-11', 99999, 'REVENU AUTRE UTILISATEUR', 'salaire', 'b-perso-inc');
  await seedTx(accPersonalB, '2026-02-12', -88888, 'DEPENSE AUTRE UTILISATEUR', 'logement', 'b-perso-exp');

  // Three months of fixed recurring charges per scope (Oct-Dec 2026).
  for (const month of ['2026-10', '2026-11', '2026-12']) {
    await seedTx(accPersonalA, `${month}-03`, -9.99, 'PRLV SEPA NETFLIX', 'loisirs', `a-net-${month}`);
    await seedTx(accProA1, `${month}-04`, -20, 'PRLV SEPA OVH', 'logiciels pro', `a-ovh-${month}`);
    await seedTx(accProA2, `${month}-05`, -15, 'PRLV SEPA SLACK', 'logiciels pro', `a-slack-${month}`);
  }

  const { Hono } = await import('hono');
  const classificationRoutes = (await import('../../backend/src/routes/classification.js')).default;
  const analyticsRoutes = (await import('../../backend/src/routes/analytics.js')).default;

  app = new Hono();
  app.use('*', async (c: any, next: any) => {
    const user = c.req.header('x-test-user');
    if (user) (c as any).clerkUserId = user;
    await next();
  });
  app.route('', classificationRoutes);
  app.route('', analyticsRoutes);
});

afterAll(() => {
  try { rmSync(tempDir, { recursive: true, force: true }); } catch { /* ignore */ }
});

describe('GET /api/analytics — user and scope isolation', () => {
  it('limits personal analytics to the caller and personal accounts', async () => {
    const res = await req('/api/analytics?period=2026-02&usage=personal');
    expect(res.status).toBe(200);
    expect(res.body.totalIncome).toBe(5000);
    expect(res.body.totalExpenses).toBe(1000);
    expect(res.body.topCategories.map((c: any) => c.category)).toEqual(['logement']);
  });

  it('aggregates all professional companies for usage=professional', async () => {
    const res = await req('/api/analytics?period=2026-02&usage=professional');
    expect(res.status).toBe(200);
    expect(res.body.totalIncome).toBe(10000);
    expect(res.body.totalExpenses).toBe(1700);
  });

  it('combines usage=professional with company_id instead of dropping the company filter', async () => {
    const res = await req('/api/analytics?period=2026-02&usage=professional&company_id=2');
    expect(res.status).toBe(200);
    expect(res.body.totalIncome).toBe(7000);
    expect(res.body.totalExpenses).toBe(1200);
    expect(res.body.topCategories.map((c: any) => c.category)).toEqual(['logiciels pro']);
  });

  it('ignores unknown company ids instead of returning the whole ledger', async () => {
    const res = await req('/api/analytics?period=2026-02&usage=professional&company_id=999');
    expect(res.status).toBe(200);
    expect(res.body.totalIncome).toBe(0);
    expect(res.body.totalExpenses).toBe(0);
  });
});

describe('GET /api/recurring and /api/analysis/subscriptions — company scoping', () => {
  it('filters recurring series by company_id even when usage=professional is present', async () => {
    const res = await req('/api/recurring?usage=professional&company_id=2');
    expect(res.status).toBe(200);
    const labels = res.body.series.map((s: any) => s.display_name);
    expect(labels.some((l: string) => l.includes('SLACK'))).toBe(true);
    expect(labels.some((l: string) => l.includes('OVH'))).toBe(false);
    expect(labels.some((l: string) => l.includes('NETFLIX'))).toBe(false);
  });

  it('scopes analysis subscriptions to the requested company', async () => {
    const res = await req('/api/analysis/subscriptions?usage=professional&company_id=1');
    expect(res.status).toBe(200);
    const names = res.body.series.map((s: any) => s.display_name);
    expect(names.some((n: string) => n.includes('OVH'))).toBe(true);
    expect(names.some((n: string) => n.includes('SLACK'))).toBe(false);
    expect(names.some((n: string) => n.includes('NETFLIX'))).toBe(false);
  });
});
