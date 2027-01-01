import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { Browser, Page } from 'puppeteer';
import { launchBrowser, url } from './helpers.js';

describe('Sandbox demo mode', () => {
  let browser: Browser;
  let page: Page;
  const pageErrors: string[] = [];

  beforeAll(async () => {
    browser = await launchBrowser();
    page = await browser.newPage();
    page.on('pageerror', (err) => pageErrors.push(err.message));
  });

  afterAll(async () => {
    await browser.close();
  });

  it('activates demo mode from URL and keeps sandbox flags', async () => {
    await page.goto(`${url()}?demo=1`, { waitUntil: 'networkidle2' });

    await page.waitForFunction(
      () => localStorage.getItem('konto_sandbox') === 'true' && document.body.innerText.includes('Demo'),
      { timeout: 10_000 },
    );

    const flags = await page.evaluate(() => ({
      sandbox: localStorage.getItem('konto_sandbox'),
      auth: localStorage.getItem('konto_auth'),
    }));
    expect(flags.sandbox).toBe('true');
    expect(flags.auth).toBe('true');
  });

  it('renders property detail and portfolio cashflow without crashing', async () => {
    await page.goto(url('assets?demo=1'), { waitUntil: 'networkidle2' });
    await page.waitForFunction(
      () => document.body.innerText.includes('Appartement Noisy-le-Grand'),
      { timeout: 10_000 },
    );

    const payload = await page.evaluate(async () => {
      const cashflow = await fetch('/konto/api/assets/1/cashflow?period=12m').then((r) => r.json());
      const summary = await fetch('/konto/api/assets/cashflow/summary?period=12m').then((r) => r.json());
      return {
        hasActual: !!cashflow?.actual && typeof cashflow.actual.income === 'number',
        hasSummary: !!summary?.all && Array.isArray(summary.all.assets),
      };
    });
    expect(payload.hasActual).toBe(true);
    expect(payload.hasSummary).toBe(true);

    await page.evaluate(() => {
      const target = [...document.querySelectorAll('button, [role="button"]')]
        .find((el) => (el.textContent || '').includes('Appartement Noisy-le-Grand'));
      (target as HTMLElement | undefined)?.click();
    });
    await new Promise((resolve) => setTimeout(resolve, 800));

    const crashes = pageErrors.filter((m) => m.includes('income') || m.includes('undefined'));
    expect(crashes).toEqual([]);
  });

  it('renders property arbitrage without crashing', async () => {
    await page.goto(url('property-arbitrage?asset=1&demo=1'), { waitUntil: 'networkidle2' });
    await page.waitForFunction(
      () => document.body.innerText.includes('Vendre ou garder'),
      { timeout: 10_000 },
    );

    const arbitrage = await page.evaluate(async () => {
      const data = await fetch('/konto/api/properties/1/arbitrage').then((r) => r.json());
      return {
        hasDefaults: typeof data?.defaults?.annual_cost === 'number',
        hasProperty: data?.property?.id === 1,
      };
    });
    expect(arbitrage.hasDefaults).toBe(true);
    expect(arbitrage.hasProperty).toBe(true);

    const crashes = pageErrors.filter((m) => m.includes('annual_cost') || m.includes('defaults'));
    expect(crashes).toEqual([]);
  });

  it('keeps professional budget analytics separate from personal ones', async () => {
    await page.goto(url('analysis?demo=1'), { waitUntil: 'networkidle2' });
    await page.waitForFunction(() => document.body.innerText.includes('Budget'), { timeout: 10_000 });

    const scopes = await page.evaluate(async () => {
      const now = new Date();
      const period = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
      const get = (q: string) => fetch(`/konto/api/analytics?period=${period}&${q}`).then((r) => r.json());
      const personal = await get('usage=personal');
      const pro = await get('usage=professional');
      const oneCompany = await get('usage=professional&company_id=2');
      const recurring = await fetch('/konto/api/recurring?usage=professional&company_id=2').then((r) => r.json());
      return {
        personalIncome: personal.totalIncome,
        proIncome: pro.totalIncome,
        oneCompanyIncome: oneCompany.totalIncome,
        personalCategories: personal.topCategories.map((c: any) => c.category),
        proCategories: pro.topCategories.map((c: any) => c.category),
        oneCompanyCategories: oneCompany.topCategories.map((c: any) => c.category),
        recurring: recurring.series.map((s: any) => s.display_name),
      };
    });

    expect(scopes.proIncome).not.toBe(scopes.personalIncome);
    expect(scopes.oneCompanyIncome).not.toBe(scopes.proIncome);
    expect(scopes.personalCategories).toContain('alimentation');
    expect(scopes.proCategories).not.toContain('alimentation');
    expect(scopes.proCategories.some((c: string) => ['salaire', 'services', 'logiciels pro'].includes(c))).toBe(true);
    expect(scopes.oneCompanyCategories.some((c: string) => ['salaire', 'logiciels pro'].includes(c))).toBe(true);
    expect(scopes.oneCompanyCategories).not.toContain('prêt');
    expect(scopes.recurring).toEqual(expect.arrayContaining(['URSSAF', 'AWS']));
    expect(scopes.recurring.join(' ')).not.toContain('Netflix');
    expect(scopes.recurring.join(' ')).not.toContain('EDF');
    expect(scopes.recurring.join(' ')).not.toContain('Prêt appartement');
  });

  it('returns stable analytics/dashboard shape and avoids known crashes', async () => {
    await page.goto(url('analysis?demo=1'), { waitUntil: 'networkidle2' });
    await page.waitForFunction(() => document.body.innerText.includes('Budget'), { timeout: 10_000 });

    const shape = await page.evaluate(async () => {
      const now = new Date();
      const period = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
      const analytics = await fetch(`/konto/api/analytics?period=${period}`).then((r) => r.json());
      const dashboard = await fetch('/konto/api/dashboard?usage=professional').then((r) => r.json());
      return {
        analyticsOk:
          typeof analytics.totalIncome === 'number' &&
          typeof analytics.totalExpenses === 'number' &&
          typeof analytics.savingsRate === 'number' &&
          Array.isArray(analytics.topCategories) &&
          Array.isArray(analytics.trends),
        dashboardOk: !!dashboard?.financial?.accountsByType,
      };
    });

    expect(shape.analyticsOk).toBe(true);
    expect(shape.dashboardOk).toBe(true);

    const crashLike = pageErrors.some((m) =>
      m.includes('toLocaleString') || m.includes('accountsByType') || m.includes('Cannot read properties of undefined'),
    );
    expect(crashLike).toBe(false);
  });

  it('keeps a way back when the saved filter is a company without any account', async () => {
    await page.goto(`${url()}?demo=1`, { waitUntil: 'networkidle2' });
    await page.evaluate(async () => {
      const res = await fetch('/konto/api/companies', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'EMPTY SAS' }),
      });
      localStorage.setItem('konto_scope', String((await res.json()).id));
      sessionStorage.removeItem('konto_api_cache'); // still lists the companies without the new one
    });
    await page.goto(url(), { waitUntil: 'networkidle2' }); // `?demo=1` would reset the demo data
    await page.waitForFunction(() => document.body.innerText.includes('EMPTY SAS'), { timeout: 10_000 });

    const button = await page.waitForSelector('::-p-xpath(//button[contains(., "Voir tous les comptes") or contains(., "Show all accounts")])', { timeout: 10_000 });
    await button!.click();
    await page.waitForFunction(() => !!document.querySelector('a[href$="/loans"].card'), { timeout: 10_000 });
    expect(await page.evaluate(() => localStorage.getItem('konto_scope'))).toBe('all');
  });

  it('does not filter the other pages when a company is picked on the tax page', async () => {
    await page.goto(url('fiscal?demo=1'), { waitUntil: 'networkidle2' });
    await page.evaluate(() => localStorage.setItem('konto_scope', 'all'));
    await page.reload({ waitUntil: 'networkidle2' });
    await page.waitForSelector('select option[value="2"]', { timeout: 10_000 });
    const picker = 'select:has(option[value="personal"])';
    await page.select(picker, '2');
    await page.reload({ waitUntil: 'networkidle2' });
    await page.waitForFunction(
      (sel) => (document.querySelector(sel) as HTMLSelectElement | null)?.value === '2', { timeout: 10_000 }, picker,
    );
    expect(await page.evaluate(() => localStorage.getItem('konto_scope'))).toBe('all');
  });
});
