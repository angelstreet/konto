export type {
  CalendarCategory, CalendarEntity, CalendarEvent, CalendarResponse, CalendarStatus, DeadlineTemplate,
} from '../../../backend/src/calendar/types';

export type CalendarView = 'month' | 'agenda';

/** What is switched off: everything shows by default. */
export interface CalendarFilters {
  entities: string[];
  categories: string[];
}

export interface CalendarTotals {
  income: number;
  expenses: number;
  net: number;
  upcoming: number;
}
