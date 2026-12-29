import type { Topic } from './types';

export const MONTHS_OFFERED = 12;
export const YEARS_OFFERED = 3;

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
