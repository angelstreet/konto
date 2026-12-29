import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { formatDay } from '../../calendar/dates';
import { useCalendarText } from '../../calendar/useCalendarText';

interface Props {
  month: string;
  net: number | null;
  onShift: (delta: number) => void;
  onToday: () => void;
  onNet: () => void;
  children: ReactNode;
}

export default function CalendarHeader({ month, net, onShift, onToday, onNet, children }: Props) {
  const { t, locale, money, mask } = useCalendarText();
  return (
    <header className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">{t('calendar_title')}</h1>
        <div className="flex items-center gap-2">{children}</div>
      </div>
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1">
          <button onClick={() => onShift(-1)} aria-label={t('calendar_prev')} className="icon-btn"><ChevronLeft size={18} /></button>
          <span className="min-w-[9.5rem] text-center font-medium capitalize">
            {formatDay(`${month}-01`, locale, { month: 'long', year: 'numeric' })}
          </span>
          <button onClick={() => onShift(1)} aria-label={t('calendar_next')} className="icon-btn"><ChevronRight size={18} /></button>
          <button onClick={onToday} className="text-xs text-muted hover:text-white px-2">{t('calendar_today')}</button>
        </div>
        {net != null && (
          <button onClick={onNet} title={t('calendar_totals')} aria-label={t('calendar_totals')}
            className={`num text-lg ml-auto ${net < 0 ? 'text-[#fca5a5]' : 'text-[#8fe3ab]'}`}>
            <span className={mask}>{money(net)}</span>
          </button>
        )}
      </div>
    </header>
  );
}
