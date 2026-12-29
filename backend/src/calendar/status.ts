import { LATE_GRACE_DAYS } from './constants.js';
import { addDays } from './dates.js';
import type { CalendarStatus } from './types.js';

export interface StatusInput {
  date: string;
  today: string;
  amount: number | null;
  /** Matched bank movement or done-mark. */
  settled: boolean;
  estimated?: boolean;
  /** False when nothing could show the payment (no bank history that far back). */
  canBeLate?: boolean;
  graceDays?: number;
}

export function eventStatus(e: StatusInput): CalendarStatus {
  if (e.settled) return (e.amount ?? 0) > 0 ? 'received' : 'paid';
  const lateAfter = addDays(e.date, e.graceDays ?? LATE_GRACE_DAYS);
  if (e.canBeLate !== false && lateAfter < e.today) return 'late';
  return e.estimated ? 'estimated' : 'planned';
}
