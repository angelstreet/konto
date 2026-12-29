import type { InsightScope, Topic } from './types';

export const SCOPE_OPTIONS: { value: InsightScope; labelKey: string }[] = [
  { value: 'personal', labelKey: 'ai_insights_scope_personal' },
  { value: 'holding', labelKey: 'ai_insights_scope_holding' },
  { value: 'all', labelKey: 'ai_insights_scope_all' },
];

/** The same scope on the other pages' filter. */
export const PAGE_SCOPE = { personal: 'personal', holding: 'pro', all: 'all' } as const;

export const MONTHS_OFFERED = 12;

export interface SourceLink { path: string; labelKey: string; byMonth?: boolean; category?: string }

export const SOURCES: Record<Topic, SourceLink[]> = {
  net_worth: [{ path: '/accounts', labelKey: 'ai_insights_see_accounts' }],
  spending: [{ path: '/transactions', labelKey: 'ai_insights_see_transactions', byMonth: true }],
  rental: [
    { path: '/transactions', labelKey: 'ai_insights_see_rents', byMonth: true, category: 'loyer' },
    { path: '/assets', labelKey: 'ai_insights_see_bookings' },
  ],
  portfolio: [{ path: '/actions-fonds', labelKey: 'ai_insights_see_investments' }],
  unusual: [{ path: '/transactions', labelKey: 'ai_insights_see_transactions', byMonth: true }],
};
