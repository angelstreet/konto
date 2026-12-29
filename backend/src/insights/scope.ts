import type { AccountRow, AssetRow, InsightScope } from './types.js';

/**
 * Konto has no separate holding entity: Holding is the professional side, i.e.
 * the companies and SCIs, filtered as the other pages filter "Pro".
 */
export function accountInScope(account: AccountRow, scope: InsightScope): boolean {
  if (scope === 'all') return true;
  return (account.usage === 'professional') === (scope === 'holding');
}

export function assetInScope(asset: AssetRow, scope: InsightScope): boolean {
  if (scope === 'all') return true;
  return (asset.usage === 'professional' || asset.company_id != null) === (scope === 'holding');
}
