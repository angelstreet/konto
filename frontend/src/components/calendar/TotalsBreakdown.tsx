import { useCalendarText } from '../../calendar/useCalendarText';
import type { CalendarTotals } from '../../calendar/types';

export default function TotalsBreakdown({ totals }: { totals: CalendarTotals }) {
  const { t, money, mask } = useCalendarText();
  const line = (label: string, value: string, className = '') => (
    <div className="flex items-center justify-between gap-3 py-2 border-b border-border/60 last:border-0">
      <span className="text-sm text-muted">{label}</span>
      <span className={`num ${className}`}>{value}</span>
    </div>
  );
  return (
    <div>
      {line(t('calendar_income'), money(totals.income), `text-[#8fe3ab] ${mask}`)}
      {line(t('calendar_expenses'), money(totals.expenses), mask)}
      {line(t('calendar_net'), money(totals.net), `${totals.net < 0 ? 'text-[#fca5a5]' : 'text-[#8fe3ab]'} ${mask}`)}
      {line(t('calendar_upcoming'), String(totals.upcoming))}
    </div>
  );
}
