import { describe, it, expect, beforeAll } from 'vitest';

let resolveTransactionAsset: any;

beforeAll(async () => {
  process.env.TURSO_DATABASE_URL = ':memory:';
  process.env.TURSO_AUTH_TOKEN = '';
  ({ resolveTransactionAsset } = await import('../../backend/src/classificationService.js'));
});

const ctx = {
  rules: [{
    id: 1,
    user_id: 1,
    pattern: 'AIRBNB',
    match_type: 'contains',
    category: 'loyer',
    scope: 'all',
    priority: 10,
    source: 'user',
    asset_id: 10,
  }],
  counterparties: new Map(),
};

const resolution = {
  assetNames: new Map<number, string>([[10, 'Asset A'], [20, 'Asset B']]),
  // A recurring series rule would also point the label to asset 10.
  seriesAssets: new Map<string, number>([['1|AIRBNB PAYMENTS', 10]]),
};

describe('resolveTransactionAsset manual overrides', () => {
  it('uses manual link override immediately, ahead of rules, series and stored asset', () => {
    const res = resolveTransactionAsset(
      {
        asset_id: 10,
        label: 'VIR AIRBNB PAYMENTS',
        counterparty_key: 'AIRBNB PAYMENTS',
        bank_account_id: 1,
        asset_override_present: 1,
        asset_override_asset_id: 20,
      },
      ctx,
      resolution,
    );
    expect(res).toEqual({ asset_id: 20, asset_name: 'Asset B', asset_source: 'direct' });
  });

  it('keeps an explicit unlink unlinked even when a rule or series matches', () => {
    const res = resolveTransactionAsset(
      {
        asset_id: 10,
        label: 'VIR AIRBNB PAYMENTS',
        counterparty_key: 'AIRBNB PAYMENTS',
        bank_account_id: 1,
        asset_override_present: 1,
        asset_override_asset_id: null,
      },
      ctx,
      resolution,
    );
    expect(res).toEqual({ asset_id: null, asset_name: null, asset_source: null });
  });

  it('falls back to rules/series only when no override exists', () => {
    const res = resolveTransactionAsset(
      {
        asset_id: null,
        label: 'VIR AIRBNB PAYMENTS',
        counterparty_key: 'AIRBNB PAYMENTS',
        bank_account_id: 1,
        asset_override_present: null,
        asset_override_asset_id: null,
      },
      ctx,
      resolution,
    );
    expect(res.asset_id).toBe(10);
    expect(res.asset_source).toBe('rule');
  });
});
