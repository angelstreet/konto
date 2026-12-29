import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { CalendarActions } from '../../calendar/actions';
import type { CalendarEvent } from '../../calendar/types';
import { INPUT, PRIMARY, parseAmount } from './fields';

/** Changes the date or amount of one deadline, not of its template. */
export default function DeadlineForm({ event, actions, onSaved }: { event: CalendarEvent; actions: CalendarActions; onSaved: () => void }) {
  const { t } = useTranslation();
  const [date, setDate] = useState(event.date);
  const [amount, setAmount] = useState(event.amount == null ? '' : String(Math.abs(event.amount)));
  const [failed, setFailed] = useState(false);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    actions.mark(event.key, { date, amount: parseAmount(amount) }).then(onSaved, () => setFailed(true));
  };
  return (
    <form onSubmit={submit} className="mt-3 grid grid-cols-2 gap-2">
      <label className="text-xs text-muted">{t('calendar_date')}
        <input type="date" required value={date} onChange={e => setDate(e.target.value)} className={`${INPUT} mt-1`} />
      </label>
      <label className="text-xs text-muted">{t('calendar_amount')} (€)
        <input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} className={`${INPUT} mt-1`} />
      </label>
      <button type="submit" className={`${PRIMARY} col-span-2`}>{t('calendar_save')}</button>
      {failed && <p className="col-span-2 text-sm text-[#fca5a5]">{t('calendar_save_failed')}</p>}
    </form>
  );
}
