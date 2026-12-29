import { useState } from 'react';
import { CalendarDays, List, Plus } from 'lucide-react';
import { NO_FILTERS } from '../calendar/constants';
import { shiftMonth, todayMonth } from '../calendar/dates';
import { filterEvents, monthTotals } from '../calendar/totals';
import { useCalendar } from '../calendar/useCalendar';
import { useCalendarText } from '../calendar/useCalendarText';
import type { CalendarView } from '../calendar/types';
import AgendaView from '../components/calendar/AgendaView';
import CalendarHeader from '../components/calendar/CalendarHeader';
import CalendarPanel, { type Panel } from '../components/calendar/CalendarPanel';
import FiltersButton from '../components/calendar/FiltersButton';
import MonthGrid from '../components/calendar/MonthGrid';
import { isoDate } from '../demo/data';

export default function FinancialCalendar() {
  const { t } = useCalendarText();
  const [month, setMonth] = useState(todayMonth);
  const [view, setView] = useState<CalendarView>('month');
  const [filters, setFilters] = useState(NO_FILTERS);
  const [panel, setPanel] = useState<Panel | null>(null);
  const { data, loading, failed, reload, actions } = useCalendar(month);

  const today = data?.today ?? isoDate(new Date());
  const events = filterEvents(data?.events ?? [], filters);
  const entities = data?.entities ?? [];
  const totals = monthTotals(events, today);
  const AltIcon = view === 'month' ? List : CalendarDays;

  return (
    <div className="max-w-5xl mx-auto space-y-4">
      <CalendarHeader month={month} net={data ? totals.net : null}
        onShift={delta => setMonth(m => shiftMonth(m, delta))} onToday={() => setMonth(todayMonth())}
        onNet={() => setPanel({ type: 'totals' })}>
        <button className="icon-btn" onClick={() => setView(view === 'month' ? 'agenda' : 'month')}
          aria-label={t(view === 'month' ? 'calendar_agenda' : 'calendar_month')} title={t(view === 'month' ? 'calendar_agenda' : 'calendar_month')}>
          <AltIcon size={18} />
        </button>
        <FiltersButton entities={entities} filters={filters} onChange={setFilters} />
        <button className="icon-btn" onClick={() => setPanel({ type: 'add' })} aria-label={t('calendar_add')} title={t('calendar_add')}>
          <Plus size={18} />
        </button>
      </CalendarHeader>

      {failed && <div className="card p-4 text-sm text-[#fca5a5]">{t('calendar_load_failed')}</div>}
      {loading && <div className="text-sm text-muted">{t('loading')}</div>}
      {data && (view === 'month'
        ? <MonthGrid month={month} today={today} events={events}
          onDay={day => setPanel({ type: 'day', day })} onEvent={e => setPanel({ type: 'event', key: e.key })} />
        : <AgendaView events={events} onEvent={e => setPanel({ type: 'event', key: e.key })} />)}

      {panel && (
        <CalendarPanel panel={panel} events={events} entities={entities} totals={totals}
          defaultDate={today.startsWith(month) ? today : `${month}-01`}
          actions={actions} onOpen={setPanel} onSaved={reload} />
      )}
    </div>
  );
}
