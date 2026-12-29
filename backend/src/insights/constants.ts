import type { InsightScope } from './types.js';

export const SCOPES: readonly InsightScope[] = ['personal', 'holding', 'all'];

/** Accounts whose debits and credits count as spending and income. */
export const CASH_ACCOUNT_TYPES = new Set(['checking', 'savings']);
/** Account types the net worth counts, as on the Patrimoine page. */
export const NET_WORTH_ACCOUNT_TYPES = new Set(['checking', 'savings', 'investment', 'loan']);
/** Money moved into investments is not spent. */
export const NOT_SPENDING = new Set(['investissement']);
export const RENT_CATEGORIES = new Set(['loyer', 'hébergement']);
export const RENTED_USAGES = new Set(['rented_long', 'rented_short']);
export const SYNCED_PROVIDERS = new Set(['powens', 'coinbase', 'binance']);

export const TRANSFER_LABEL = /(?<![\p{L}])(VIR|VIRT|VIREMENT|VRT|TRANSFERT|TRANSFER)(?![\p{L}])/iu;
export const TRANSFER_MAX_DAYS = 3;

export const HISTORY_MONTHS = 6;
export const UNUSUAL_MIN_SAMPLES = 3;
export const UNUSUAL_RATIO = 2;
export const UNUSUAL_MIN_EXCESS = 100;
export const UNUSUAL_MAX = 5;

/** Under this share of the previous value, a change reads as stable. */
export const STABLE_RATIO = 0.005;
export const SNAPSHOT_MAX_AGE_DAYS = 31;
export const STALE_SYNC_DAYS = 3;

export const PROVIDER_TIMEOUT_MS = 60_000;
export const MAX_LINE_CHARS = 220;
export const HISTORY_LIMIT = 20;
