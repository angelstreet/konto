import { formatDay } from '../../calendar/dates';
import { useCalendarText } from '../../calendar/useCalendarText';
import type { CalendarEvent } from '../../calendar/types';
import EventRow from './EventRow';

export default function AgendaView({ events, onEvent }: { events: CalendarEvent[]; onEvent: (e: CalendarEvent) => void }) {
  const { t, locale } = useCalendarText();
  const days = [...new Set(events.map(e => e.date))];
  if (!days.length) return <div className="card p-6 text-sm text-muted text-center">{t('calendar_empty')}</div>;
  return (
    <div className="card px-4 py-2">
      {days.map(day => (
        <section key={day} className="py-2 border-b border-border/60 last:border-0">
          <h2 className="text-xs text-muted first-letter:uppercase">{formatDay(day, locale, { weekday: 'long', day: 'numeric', month: 'long' })}</h2>
          {events.filter(e => e.date === day).map(e => <EventRow key={e.key} event={e} onClick={() => onEvent(e)} />)}
        </section>
      ))}
    </div>
  );
}
