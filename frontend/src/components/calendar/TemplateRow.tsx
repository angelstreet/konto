import { useState, type FormEvent } from 'react';
import { formatDay } from '../../calendar/dates';
import { useCalendarText } from '../../calendar/useCalendarText';
import type { DeadlineTemplate } from '../../calendar/types';
import { INPUT, PRIMARY, parseAmount } from './fields';

interface Props {
  template: DeadlineTemplate;
  open: boolean;
  onToggle: () => void;
  onSave: (template: DeadlineTemplate) => Promise<unknown>;
}

export default function TemplateRow({ template, open, onToggle, onSave }: Props) {
  const { t, locale } = useCalendarText();
  const [enabled, setEnabled] = useState(template.enabled);
  const [day, setDay] = useState(String(template.day));
  const [months, setMonths] = useState(template.months);
  const [amount, setAmount] = useState(template.amount == null ? '' : String(template.amount));
  const [failed, setFailed] = useState(false);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSave({ ...template, enabled, day: Number(day), months, amount: parseAmount(amount) }).catch(() => setFailed(true));
  };

  return (
    <div className="border-b border-border/60">
      <button onClick={onToggle} aria-expanded={open} className="w-full flex items-center justify-between gap-3 py-2 text-sm text-left">
        <span>{template.label || t(`calendar_tpl_${template.key}`)}</span>
        {!template.enabled && <span className="text-[11px] text-muted">{t('calendar_disabled')}</span>}
      </button>
      {open && (
        <form onSubmit={submit} className="pb-3 space-y-2">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={enabled} onChange={e => setEnabled(e.target.checked)} className="accent-accent-500 w-4 h-4" />
            {t('calendar_enabled')}
          </label>
          <div className="flex flex-wrap gap-1">
            {Array.from({ length: 12 }, (_, i) => i + 1).map(m => (
              <button key={m} type="button" aria-pressed={months.includes(m)}
                onClick={() => setMonths(months.includes(m) ? months.filter(x => x !== m) : [...months, m].sort((a, b) => a - b))}
                className={`text-xs w-11 py-1 rounded-full border ${months.includes(m) ? 'border-accent-500 text-accent-400' : 'border-border text-muted'}`}>
                {formatDay(`2024-${String(m).padStart(2, '0')}-01`, locale, { month: 'short' })}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className="text-xs text-muted">{t('calendar_day_of_month')}
              <input type="number" min={1} max={31} required value={day} onChange={e => setDay(e.target.value)} className={`${INPUT} mt-1`} />
            </label>
            <label className="text-xs text-muted">{t('calendar_amount')} (€)
              <input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} className={`${INPUT} mt-1`} />
            </label>
          </div>
          <button type="submit" disabled={!months.length} className={`${PRIMARY} w-full disabled:opacity-40`}>{t('calendar_save')}</button>
          {failed && <p className="text-sm text-[#fca5a5]">{t('calendar_save_failed')}</p>}
        </form>
      )}
    </div>
  );
}
