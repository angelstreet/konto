import type { CalendarCategory, CalendarStatus } from './types';

export const CATEGORY_COLORS: Record<CalendarCategory, string> = {
  loan: '#93b4f5', subscription: '#c4a7f5', rent: '#6dd58c', charge: '#f0a36b', stay: '#a3a1a6',
  payout: '#5fd0c5', tax: '#f0c869', dividend: '#b5d86d', custom: '#e59ac6',
};
export const CATEGORIES = Object.keys(CATEGORY_COLORS) as CalendarCategory[];
export const LATE_COLOR = '#f87171';

export const STATUS_CLASSES: Record<CalendarStatus, string> = {
  planned: 'text-[#93b4f5] bg-[#93b4f5]/10',
  estimated: 'text-[#f0c869] bg-[#f0c869]/10',
  paid: 'text-[#8fe3ab] bg-[#6dd58c]/10',
  received: 'text-[#8fe3ab] bg-[#6dd58c]/10',
  late: 'text-[#fca5a5] bg-[#f87171]/10',
  info: 'text-muted bg-white/5',
};

/** What must not be hidden behind "+n" comes first in a day. */
export const gridRank = (e: { status: CalendarStatus; category: CalendarCategory }) =>
  (e.status === 'late' ? 0 : e.category === 'tax' || e.category === 'custom' ? 1 : e.category === 'stay' ? 3 : 2);

/** Events shown in one day of the grid before "+n". */
export const MAX_PER_DAY = 3;
export const NO_FILTERS = { entities: [] as string[], categories: [] as string[] };
