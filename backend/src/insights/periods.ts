import type { Periods } from './types.js';

const pad = (n: number) => String(n).padStart(2, '0');
const daysIn = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** `month` moved by `delta` months, as YYYY-MM. */
export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + delta, 1)).toISOString().slice(0, 7);
}

/** Today in France, where the app is used, whatever the server's clock zone. */
export function todayInParis(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(now);
}

/** A month (YYYY-MM) or a year (YYYY), begun already. */
export function isValidPeriod(value: unknown, today: string): value is string {
  return typeof value === 'string' && /^20\d{2}(-(0[1-9]|1[0-2]))?$/.test(value) && value <= today.slice(0, value.length);
}

/**
 * The month or year against the one before it. One still running is compared
 * with the same days of the previous one (all of it when that is shorter).
 */
export function equivalentPeriods(period: string, today: string): Periods {
  return period.length === 4 ? yearPeriods(period, today) : monthPeriods(period, today);
}

function yearPeriods(year: string, today: string): Periods {
  const before = Number(year) - 1;
  const end = year === today.slice(0, 4) ? today.slice(5, 10) : '12-31';
  return {
    current: { from: `${year}-01-01`, to: `${year}-${end}` },
    previous: { from: `${before}-01-01`, to: `${before}-${end === '02-29' ? '02-28' : end}` },
  };
}

function monthPeriods(month: string, today: string): Periods {
  const running = month === today.slice(0, 7);
  const before = shiftMonth(month, -1);
  const length = (m: string) => daysIn(Number(m.slice(0, 4)), Number(m.slice(5)));
  const day = running ? Number(today.slice(8, 10)) : length(month);
  return {
    current: { from: `${month}-01`, to: `${month}-${pad(day)}` },
    previous: { from: `${before}-01`, to: `${before}-${pad(running ? Math.min(day, length(before)) : length(before))}` },
  };
}
