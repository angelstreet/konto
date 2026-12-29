/** What every event source shares: the data, and which bank movements are already spoken for. */
import { addDays, diffDays, toDay } from './dates.js';
import type { CalendarEntityId, CalendarInput, CalendarMark, CalendarTx } from './types.js';

export const entityOf = (companyId: number | null | undefined): CalendarEntityId =>
  companyId ? `company:${companyId}` : 'personal';

export interface ClaimQuery {
  date: string;
  window: { before: number; after: number };
  match: (tx: CalendarTx) => boolean;
}

export function createContext(input: CalendarInput) {
  const accounts = new Map(input.accounts.map(a => [a.id, a]));
  const claimed = new Set<number>();
  const marks = new Map<string, CalendarMark>(input.marks.map(m => [m.event_key, m]));
  const transactions = [...input.transactions].sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
  const entityOfTx = (tx: CalendarTx) => entityOf(accounts.get(tx.bank_account_id)?.company_id);

  /** First day each entity has bank history for. */
  const history = new Map<CalendarEntityId, string>();
  for (const tx of transactions) {
    if (!history.has(entityOfTx(tx))) history.set(entityOfTx(tx), toDay(tx.date));
  }

  return {
    input,
    accounts,
    claimed,
    marks,
    transactions,
    entityOfTx,
    covered: (entity: CalendarEntityId, date: string) => {
      const first = history.get(entity);
      return first !== undefined && first <= date;
    },
    /** The free movement closest to the due date, which nothing else can then use. */
    claim({ date, window, match }: ClaimQuery): CalendarTx | null {
      const from = addDays(date, -window.before);
      const to = addDays(date, window.after);
      let best: CalendarTx | null = null;
      for (const tx of transactions) {
        const day = toDay(tx.date);
        if (claimed.has(tx.id) || day < from || day > to || !match(tx)) continue;
        if (!best || Math.abs(diffDays(date, day)) < Math.abs(diffDays(date, toDay(best.date)))) best = tx;
      }
      if (best) claimed.add(best.id);
      return best;
    },
  };
}

export type CalendarContext = ReturnType<typeof createContext>;

export const closeTo = (a: number, b: number, ratio: number) => Math.abs(a - b) <= Math.max(0.5, Math.abs(b) * ratio);
