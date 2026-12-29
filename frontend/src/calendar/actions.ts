import { API } from '../config';
import type { DeadlineTemplate, CalendarEntity } from './types';

type Fetch = (url: string, options?: RequestInit) => Promise<Response>;

export interface CustomEventInput {
  title: string;
  date: string;
  amount: number | null;
  company_id: number | null;
}

async function send<T = unknown>(fetcher: Fetch, path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetcher(`${API}${path}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
  if (!res.ok) throw new Error(`${res.status}`);
  return res.json() as Promise<T>;
}

export const calendarActions = (fetcher: Fetch) => ({
  mark: (key: string, fields: { done?: boolean; date?: string | null; amount?: number | null }) =>
    send(fetcher, '/calendar/marks', 'PUT', { key, ...fields }),
  saveEvent: (event: CustomEventInput, id?: number) =>
    send(fetcher, id ? `/calendar/events/${id}` : '/calendar/events', id ? 'PUT' : 'POST', event),
  deleteEvent: (id: number) => send(fetcher, `/calendar/events/${id}`, 'DELETE'),
  templates: () => send<{ templates: DeadlineTemplate[]; entities: CalendarEntity[] }>(fetcher, '/calendar/templates'),
  saveTemplate: (template: DeadlineTemplate) => send(fetcher, '/calendar/templates', 'PUT', template),
});

export type CalendarActions = ReturnType<typeof calendarActions>;
