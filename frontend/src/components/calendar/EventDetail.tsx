import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, RotateCcw } from 'lucide-react';
import { formatDay } from '../../calendar/dates';
import { useCalendarText } from '../../calendar/useCalendarText';
import type { CalendarActions } from '../../calendar/actions';
import type { CalendarEntity, CalendarEvent } from '../../calendar/types';
import StatusPill from './StatusPill';
import DeadlineForm from './DeadlineForm';
import CustomEventForm from './CustomEventForm';
import { PRIMARY } from './fields';

interface Props {
  event: CalendarEvent;
  entities: CalendarEntity[];
  actions: CalendarActions;
  onSaved: () => void;
  onTemplates: () => void;
}

export default function EventDetail({ event, entities, actions, onSaved, onTemplates }: Props) {
  const { t, locale, money, mask, entity } = useCalendarText();
  const [editing, setEditing] = useState(false);
  const [failed, setFailed] = useState(false);
  const run = (request: Promise<unknown>) => { setFailed(false); request.then(onSaved, () => setFailed(true)); };

  const settledByBank = !event.done && (event.status === 'paid' || event.status === 'received');
  const canMark = event.status !== 'info' && !settledByBank;
  const field = (label: string, value: React.ReactNode) => (
    <div className="flex justify-between gap-4 py-1.5 text-sm">
      <dt className="text-muted">{label}</dt><dd className="text-right min-w-0 break-words">{value}</dd>
    </div>
  );

  if (editing && event.category === 'custom') {
    return <CustomEventForm entities={entities} event={event} actions={actions} onSaved={onSaved} />;
  }

  return (
    <div>
      <dl>
        {field(t('calendar_date'), formatDay(event.date, locale, { day: 'numeric', month: 'long', year: 'numeric' }))}
        {event.category !== 'stay' && field(t('calendar_amount'), <span className={`num ${mask}`}>{money(event.amount)}</span>)}
        {field(t('calendar_entity'), entity(entities.find(e => e.id === event.entity)))}
        {field(t('calendar_category'), t(`calendar_cat_${event.category}`))}
        {field(t('calendar_source'), [t(`calendar_source_${event.category}`), event.detail].filter(Boolean).join(' · '))}
        {field(t('calendar_status'), <StatusPill status={event.status} />)}
      </dl>
      <p className="text-xs text-muted mt-2">{t(event.done ? 'calendar_help_done' : `calendar_help_${event.status}`)}</p>

      {editing && <DeadlineForm event={event} actions={actions} onSaved={onSaved} />}

      <div className="flex flex-wrap items-center gap-2 mt-4">
        {canMark && (
          <button className={event.done ? 'pill' : PRIMARY} onClick={() => run(actions.mark(event.key, { done: !event.done }))}>
            {event.done ? <RotateCcw size={16} /> : <Check size={16} />}
            {t(event.done ? 'calendar_undo_done' : 'calendar_mark_done')}
          </button>
        )}
        {(event.category === 'tax' || event.category === 'custom') && !editing && (
          <button className="pill" onClick={() => setEditing(true)}>{t('calendar_edit')}</button>
        )}
        {event.customId && (
          <button className="pill text-[#fca5a5]" onClick={() => run(actions.deleteEvent(event.customId!))}>{t('calendar_delete')}</button>
        )}
        {event.link && <Link to={event.link} className="pill">{t('calendar_open_source')}</Link>}
      </div>
      {event.category === 'tax' && (
        <button className="mt-3 text-xs text-muted underline hover:text-white" onClick={onTemplates}>{t('calendar_templates')}</button>
      )}
      {failed && <p className="mt-2 text-sm text-[#fca5a5]">{t('calendar_save_failed')}</p>}
    </div>
  );
}
