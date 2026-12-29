import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import { CRYPTO_EUR, generateDemoData } from '../../frontend/src/demo/data';
import { euroBalance, routeDemoRequest } from '../../frontend/src/demo/routes';

const NOW = new Date(2026, 11, 29, 12, 0, 0);

function makeApi() {
  const data = generateDemoData(NOW);
  const call = (path: string, method = 'GET', input: any = {}, body?: any) => {
    const [route, query = ''] = path.split('?');
    return routeDemoRequest(route, query, method, input, body, data, NOW);
  };
  return { data, call };
}

const read = (rel: string) => readFileSync(resolve(process.cwd(), rel), 'utf8');

describe('demo determinism', () => {
  test('no random values drive demo pages', () => {
    for (const file of ['frontend/src/sandbox.ts', 'frontend/src/demo/data.ts', 'frontend/src/demo/routes.ts']) {
      expect(read(file), file).not.toMatch(/Math\.random/);
    }
  });

  test('generated demo API keys are stable for the same dataset', () => {
    const one = generateDemoData(NOW);
    const two = generateDemoData(NOW);
    const create = (data: any) => routeDemoRequest('/settings/api-keys', '', 'POST', { name: 'test' }, undefined, data, NOW);
    expect(create(one)).toMatchObject({ key: create(two).key });
  });
});

describe('crypto and PEA reconciliation in demo data', () => {
  test('wallets agree with crypto prices and positions to the euro', () => {
    const { data, call } = makeApi();
    const prices = call('/crypto/prices');
    expect(prices).toEqual(CRYPTO_EUR);

    const fx = call('/fx-rates').rates;
    for (const [symbol, eur] of Object.entries(CRYPTO_EUR)) {
      expect(fx[symbol]).toBeCloseTo(1 / eur, 10);
    }

    const expected: Record<number, number> = { 11: 51836.4, 12: 5842.2, 13: 3230 };
    let total = 0;
    for (const [id, value] of Object.entries(expected)) {
      const account = data.accounts.find((a: any) => a.id === Number(id));
      expect(account.subtype).toBe('crypto');
      expect(euroBalance(account)).toBeCloseTo(value, 2);
      // The EUR conversion through fx-rates is the same as the dashboard/accounts valuation.
      expect(account.balance / fx[account.currency]).toBeCloseTo(value, 2);
      const positions = data.investments.filter((i: any) => i.bank_account_id === Number(id));
      expect(positions).toHaveLength(1);
      expect(positions[0].quantity).toBeCloseTo(account.balance, 8);
      expect(positions[0].valuation).toBeCloseTo(value, 2);
      expect(positions[0].quantity).toBeGreaterThan(0);
      total += value;
    }
    expect(total).toBeCloseTo(60908.6, 2);

    const eth = data.accounts.find((a: any) => a.id === 12);
    expect(eth.balance).toBe(3.21);
    expect(eth.balance).not.toBe(0);
  });

  test('PEA securities plus uninvested cash equal the account balance', () => {
    const { data } = makeApi();
    const pea = data.accounts.find((a: any) => a.id === 5);
    const positions = data.investments.filter((i: any) => i.bank_account_id === 5);
    const securities = positions.reduce((s: number, i: any) => s + i.valuation, 0);
    expect(securities).toBe(17760);
    expect(pea.balance).toBe(18420.55);
    expect(Math.round((pea.balance - securities) * 100) / 100).toBe(660.55);
    // No fake cash line among the securities.
    expect(positions.some((i: any) => i.asset_type === 'cash' || i.name === 'Liquidités')).toBe(false);
  });
});
