import { isoDate } from '../demo/data';

export const todayMonth = () => isoDate(new Date()).slice(0, 7);

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number);
  return isoDate(new Date(y, m - 1 + delta, 1)).slice(0, 7);
}

export function monthBounds(month: string) {
  const [y, m] = month.split('-').map(Number);
  return { from: `${month}-01`, to: isoDate(new Date(y, m, 0)) };
}

/** The days of a Monday-first grid; null pads the first and last week. */
export function monthCells(month: string): (string | null)[] {
  const [y, m] = month.split('-').map(Number);
  const lead = (new Date(y, m - 1, 1).getDay() + 6) % 7;
  const days = new Date(y, m, 0).getDate();
  const cells = Array.from({ length: lead + days }, (_, i) =>
    (i < lead ? null : `${month}-${String(i - lead + 1).padStart(2, '0')}`));
  return [...cells, ...Array<null>((7 - (cells.length % 7)) % 7).fill(null)];
}

export const formatDay = (day: string, locale: string, options: Intl.DateTimeFormatOptions) =>
  new Date(`${day}T12:00:00`).toLocaleDateString(locale, options);
