import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { Browser, Page } from 'puppeteer';
import { launchBrowser, dualScreenshot, url } from './helpers.js';

describe('Loans pages (sandbox)', () => {
  let browser: Browser;
  let page: Page;

  beforeAll(async () => {
    browser = await launchBrowser();
    page = await browser.newPage();
    await page.goto(`${url()}?demo=1`, { waitUntil: 'networkidle2' });
    await page.evaluate(() => {
      localStorage.setItem('konto_scope', 'all');
      sessionStorage.removeItem('konto_logged_out');
    });
  });

  afterAll(async () => {
    await browser.close();
  });

  it('renders loans overview and opens details', async () => {
    await page.goto(url('loans'), { waitUntil: 'networkidle2' });
    await page.waitForFunction(() => document.body.innerText.includes('Emprunts') || document.body.innerText.includes('Loans'), { timeout: 10_000 });
    await dualScreenshot(page, 'loans-overview');

    const hasRows = await page.evaluate(() => {
      return document.querySelectorAll('tbody tr').length > 0 || document.body.innerText.includes('Prêt');
    });
    expect(hasRows).toBe(true);

    await page.goto(url('loans/8'), { waitUntil: 'networkidle2' });
    await page.waitForFunction(
      () => document.body.innerText.includes('Aperçu') && document.body.innerText.includes('Projection annuelle'),
      { timeout: 10_000 },
    );
    await dualScreenshot(page, 'loan-detail');

    const hasTabs = await page.evaluate(() => {
      const txt = document.body.innerText;
      return txt.includes('Aperçu') && txt.includes('Analyse') && txt.includes('Paramètres');
    });
    expect(hasTabs).toBe(true);

    await page.evaluate(() => {
      const btn = Array.from(document.querySelectorAll('[role="tab"]')).find(b => b.textContent?.includes('Analyse'));
      (btn as HTMLElement | undefined)?.click();
    });
    await page.waitForFunction(() => document.body.innerText.includes('Échéances passées'), { timeout: 5_000 });
    await dualScreenshot(page, 'loan-detail-analyse');

    await page.evaluate(() => {
      const btn = Array.from(document.querySelectorAll('[role="tab"]')).find(b => b.textContent?.includes('Paramètres'));
      (btn as HTMLElement | undefined)?.click();
    });
    await page.waitForFunction(
      () => document.body.innerText.includes('Informations du prêt') && document.body.innerText.includes('Offre de prêt (PDF)'),
      { timeout: 5_000 },
    );
    await dualScreenshot(page, 'loan-detail-parametres');
  });
});
