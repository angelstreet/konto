import { CATEGORY_COLORS, LATE_COLOR, MAX_PER_DAY, gridRank } from '../../calendar/constants';
import { formatDay, monthCells } from '../../calendar/dates';
import { useCalendarText } from '../../calendar/useCalendarText';
import type { CalendarEvent } from '../../calendar/types';

interface Props {
  month: string;
  today: string;
  events: CalendarEvent[];
  onDay: (day: string) => void;
  onEvent: (event: CalendarEvent) => void;
}

export default function MonthGrid({ month, today, events, onDay, onEvent }: Props) {
  const { t, locale, title } = useCalendarText();
  const color = (e: CalendarEvent) => (e.status === 'late' ? LATE_COLOR : CATEGORY_COLORS[e.category]);
  // 2024-01-01 was a Monday.
  const weekdays = Array.from({ length: 7 }, (_, i) => formatDay(`2024-01-0${i + 1}`, locale, { weekday: 'short' }).replace('.', ''));

  return (
    <div className="card overflow-hidden">
      <div className="grid grid-cols-7 border-b border-border">
        {weekdays.map(d => <div key={d} className="py-2 text-center text-[11px] text-muted uppercase">{d}</div>)}
      </div>
      <div className="grid grid-cols-7">
        {monthCells(month).map((day, i) => {
          if (!day) return <div key={i} className="border-b border-r border-border/60" />;
          const list = events.filter(e => e.date === day).sort((a, b) => gridRank(a) - gridRank(b));
          const more = list.length - MAX_PER_DAY;
          return (
            <div key={day} onClick={() => list.length && onDay(day)}
              className={`min-w-0 min-h-[58px] sm:min-h-[92px] p-1 sm:p-1.5 border-b border-r border-border/60 ${list.length ? 'cursor-pointer hover:bg-white/[0.03]' : ''}`}>
              <button disabled={!list.length} aria-label={`${formatDay(day, locale, { day: 'numeric', month: 'long' })}, ${t('calendar_events_count', { count: list.length })}`}
                className={`text-xs w-6 h-6 rounded-full grid place-items-center ${day === today ? 'bg-accent-500 text-black font-semibold' : 'text-muted'}`}>
                {Number(day.slice(8))}
              </button>
              {/* Phones: dots. Larger screens: one short line each. */}
              <div className="flex flex-wrap items-center gap-1 mt-1 sm:hidden">
                {list.slice(0, MAX_PER_DAY).map(e => <span key={e.key} className="w-1.5 h-1.5 rounded-full" style={{ background: color(e) }} />)}
                {more > 0 && <span className="text-[10px] text-muted">+{more}</span>}
              </div>
              <div className="hidden sm:block mt-1 space-y-0.5">
                {list.slice(0, MAX_PER_DAY).map(e => (
                  <button key={e.key} onClick={ev => { ev.stopPropagation(); onEvent(e); }}
                    className={`w-full flex items-center gap-1.5 text-left text-[11px] leading-4 hover:text-white ${e.status === 'late' ? 'text-[#fca5a5]' : 'text-white/75'}`}>
                    <span className="w-1.5 h-1.5 rounded-full flex-shrink-0" style={{ background: color(e) }} />
                    <span className="truncate">{title(e)}</span>
                  </button>
                ))}
                {more > 0 && <span className="text-[10px] text-muted">+{more}</span>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
