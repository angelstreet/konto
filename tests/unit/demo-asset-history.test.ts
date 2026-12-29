import { describe, expect, test } from 'vitest';
import { demoAssetHistory } from '../../frontend/src/demo/assetHistory';
import { CRYPTO_EUR, generateDemoData } from '../../frontend/src/demo/data';

const NOW = new Date(2026, 11, 29, 12, 0, 0);
const data = generateDemoData(NOW);
const get = (query: string, days = 365) => demoAssetHistory(data, new URLSearchParams(query), days, NOW);
const total = (crypto: boolean) => data.accounts
  .filter((a: any) => a.type === 'investment' && (a.subtype === 'crypto') === crypto)
  .reduce((sum: number, a: any) => sum + a.balance * (crypto ? CRYPTO_EUR[a.currency] : 1), 0);

describe('demo history of crypto and funds', () => {
  test.each([['crypto', true], ['funds', false]])('%s ends on the value shown on the page', (name, crypto) => {
    const { history } = get(`asset_class=${name}&usage=personal`);
    expect(history).toHaveLength(366);
    expect(history[365]).toMatchObject({ date: '2026-12-29' });
    expect(history[365].value).toBeCloseTo(total(crypto as boolean), 1);
  });

  test.each(['crypto', 'funds'])('%s moves like a market, not a flat line', name => {
    const values = get(`asset_class=${name}`).history.map(p => p.value);
    expect(Math.max(...values) / Math.min(...values)).toBeGreaterThan(1.08);
    expect(values.filter((v, i) => i && v < values[i - 1]).length).toBeGreaterThan(40);
    expect(Math.min(...values)).toBeGreaterThan(0);
  });

  test('a day has the same value whatever the period', () => {
    const year = get('asset_class=crypto').history;
    expect(get('asset_class=crypto', 30).history).toEqual(year.slice(-31));
  });

  test('a company without investments has no curve', () => {
    expect(get('asset_class=crypto&company_id=1')).toEqual({ history: [], baselineDate: null });
  });
});
