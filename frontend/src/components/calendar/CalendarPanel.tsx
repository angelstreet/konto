import { formatDay } from '../../calendar/dates';
import { useCalendarText } from '../../calendar/useCalendarText';
import type { CalendarActions } from '../../calendar/actions';
import type { CalendarEntity, CalendarEvent, CalendarTotals } from '../../calendar/types';
import Sheet from './Sheet';
import EventDetail from './EventDetail';
import EventRow from './EventRow';
import TotalsBreakdown from './TotalsBreakdown';
import CustomEventForm from './CustomEventForm';
import TemplatesEditor from './TemplatesEditor';

export type Panel =
  | { type: 'event'; key: string }
  | { type: 'day'; day: string }
  | { type: 'totals' }
  | { type: 'add' }
  | { type: 'templates' };

interface Props {
  panel: Panel;
  events: CalendarEvent[];
  entities: CalendarEntity[];
  totals: CalendarTotals;
  defaultDate: string;
  actions: CalendarActions;
  onOpen: (panel: Panel | null) => void;
  onSaved: () => void;
}

/** Everything that is one click away from the grid. */
export default function CalendarPanel({ panel, events, entities, totals, defaultDate, actions, onOpen, onSaved }: Props) {
  const { t, locale, title } = useCalendarText();
  const close = () => onOpen(null);
  const done = () => { onSaved(); close(); };

  if (panel.type === 'event') {
    const event = events.find(e => e.key === panel.key);
    if (!event) return null;
    return (
      <Sheet title={title(event)} onClose={close}>
        <EventDetail key={event.key} event={event} entities={entities} actions={actions} onSaved={done}
          onTemplates={() => onOpen({ type: 'templates' })} />
      </Sheet>
    );
  }
  if (panel.type === 'day') {
    return (
      <Sheet title={formatDay(panel.day, locale, { weekday: 'long', day: 'numeric', month: 'long' })} onClose={close}>
        {events.filter(e => e.date === panel.day).map(e => <EventRow key={e.key} event={e} onClick={() => onOpen({ type: 'event', key: e.key })} />)}
      </Sheet>
    );
  }
  if (panel.type === 'totals') {
    return <Sheet title={t('calendar_totals')} onClose={close}><TotalsBreakdown totals={totals} /></Sheet>;
  }
  if (panel.type === 'add') {
    return (
      <Sheet title={t('calendar_add')} onClose={close}>
        <CustomEventForm entities={entities} defaultDate={defaultDate} actions={actions} onSaved={done} />
        <button className="mt-3 text-xs text-muted underline hover:text-white" onClick={() => onOpen({ type: 'templates' })}>{t('calendar_templates')}</button>
      </Sheet>
    );
  }
  return <Sheet title={t('calendar_templates')} onClose={close}><TemplatesEditor actions={actions} onSaved={onSaved} /></Sheet>;
}
