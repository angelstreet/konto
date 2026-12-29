import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { Browser, Page } from 'puppeteer';
import { launchBrowser, login, url } from './helpers.js';

const FOOTER_MODEL = 'claude-opus-5-6';

describe('Demo AI insights', () => {
  let browser: Browser;
  let page: Page;

  beforeAll(async () => {
    browser = await launchBrowser();
    page = await browser.newPage();
    await login(page);
  });

  afterAll(async () => {
    await browser.close();
  });

  const text = () => page.evaluate(() => document.body.innerText);
  const generateButton = () => page.waitForSelector('::-p-xpath(//button[contains(., "Générer") or contains(., "Generate")])');

  it('opens empty, generates on click, and is empty again after a reload', async () => {
    await page.goto(url('analyses-ia'), { waitUntil: 'networkidle2' });
    const button = await generateButton();
    expect(await text()).not.toContain(FOOTER_MODEL);

    await button!.click({ count: 2 });
    expect(await text()).not.toContain(FOOTER_MODEL);
    await page.waitForFunction((model) => document.body.innerText.includes(model), { timeout: 10_000 }, FOOTER_MODEL);
    expect((await text()).split(FOOTER_MODEL)).toHaveLength(2);

    await page.reload({ waitUntil: 'networkidle2' });
    await generateButton();
    expect(await text()).not.toContain(FOOTER_MODEL);
  });
});
