import type { AccountRow, AssetRow, InsightScope } from './types.js';

const NAMED_SCOPES: readonly unknown[] = ['all', 'personal', 'pro'];

/** The scope a request or a stored row names, or null. A company comes as its id. */
export function parseScope(value: unknown): InsightScope | null {
  if (NAMED_SCOPES.includes(value)) return value as InsightScope;
  const id = typeof value === 'string' && /^[1-9]\d*$/.test(value) ? Number(value) : value;
  return typeof id === 'number' && Number.isSafeInteger(id) && id > 0 ? id : null;
}

/** Filtered as the other pages filter: "Pro" is every professional account, linked to a company or not. */
export function accountInScope(account: AccountRow, scope: InsightScope): boolean {
  if (scope === 'all') return true;
  if (typeof scope === 'number') return account.company_id === scope;
  return (account.usage === 'professional') === (scope === 'pro');
}

export function assetInScope(asset: AssetRow, scope: InsightScope): boolean {
  if (scope === 'all') return true;
  if (typeof scope === 'number') return asset.company_id === scope;
  return (asset.usage === 'professional' || asset.company_id != null) === (scope === 'pro');
}
