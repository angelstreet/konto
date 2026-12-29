import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { resetDemoInsights } from '../../frontend/src/demo/insights';
import { DEMO_GENERATION_DELAY_MS } from '../../frontend/src/demo/insightsConstants';
import { footer, sourceUrl } from '../../frontend/src/lib/insights/format';

const store = new Map<string, string>();
const network = vi.fn();

describe('demo AI insights', () => {
  let call: (path: string, method?: string, body?: unknown) => Promise<any>;
  const month = new Date().toISOString().slice(0, 7);
  const list = () => call(`/insights?scope=all&month=${month}`);
  const generate = () => call('/insights', 'POST', { scope: 'all', month });

  beforeAll(async () => {
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, String(v)); },
      removeItem: (k: string) => { store.delete(k); },
    });
    vi.stubGlobal('window', { fetch: network, location: { origin: 'http://demo.test' } });
    const { enableSandbox } = await import('../../frontend/src/sandbox');
    enableSandbox();
    call = async (path, method = 'GET', body) => {
      const res = await window.fetch(`/konto/api${path}`, { method, body: body ? JSON.stringify(body) : undefined });
      return res.json();
    };
  });

  afterAll(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  test('shows nothing until Generate, then the recorded sample after a delay, without any network call', async () => {
    expect(await list()).toEqual({ generations: [] });

    vi.useFakeTimers();
    let answer: any;
    const pending = generate().then((body) => { answer = body; });
    await vi.advanceTimersByTimeAsync(DEMO_GENERATION_DELAY_MS - 1);
    expect(answer).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    await pending;
    vi.useRealTimers();

    expect(answer.generation.lines).toHaveLength(4);
    const text = footer(answer.generation, 'en', (key, options) => `${key} ${JSON.stringify(options ?? {})}`);
    expect(text).toContain('4.2\u00a0s');
    expect(text).toContain('"total":"812"');
    expect(text).toContain('claude-opus-5-6');
    expect((await list()).generations).toHaveLength(1);
    expect(network).not.toHaveBeenCalled();
  });

  test('covers a company over a whole year', async () => {
    const year = month.slice(0, 4);
    const { generation } = await call('/insights', 'POST', { scope: 1, month: year });
    expect(generation.periods.current.from).toBe(`${year}-01-01`);
    expect(generation.periods.previous.from).toBe(`${Number(year) - 1}-01-01`);
    expect(generation.figures.unusual[0].date).toBe(`${year}-01-01`);
    expect((await call(`/insights?scope=1&month=${year}`)).generations).toHaveLength(1);
    expect(sourceUrl({ path: '/transactions', labelKey: '', byMonth: true }, year)).toBe(`/transactions?year=${year}`);
  });

  test('opens empty again when the page is reopened', async () => {
    resetDemoInsights();
    expect(await list()).toEqual({ generations: [] });
  });
});
