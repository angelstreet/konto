import { CATEGORY_COLORS, LATE_COLOR } from '../../calendar/constants';
import { useCalendarText } from '../../calendar/useCalendarText';
import type { CalendarEvent } from '../../calendar/types';
import StatusPill from './StatusPill';

export default function EventRow({ event, onClick }: { event: CalendarEvent; onClick: () => void }) {
  const { title, money, mask } = useCalendarText();
  return (
    <button onClick={onClick} className="w-full flex items-center gap-3 py-2.5 text-left hover:bg-white/[0.03]">
      <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ background: event.status === 'late' ? LATE_COLOR : CATEGORY_COLORS[event.category] }} />
      <span className="flex-1 min-w-0 truncate text-sm">{title(event)}</span>
      {event.amount != null && <span className={`num text-sm ${event.amount > 0 ? 'text-[#8fe3ab]' : ''} ${mask}`}>{money(event.amount)}</span>}
      <StatusPill status={event.status} />
    </button>
  );
}
