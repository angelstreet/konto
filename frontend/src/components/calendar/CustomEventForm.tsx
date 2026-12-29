import { useState, type FormEvent } from 'react';
import { useCalendarText } from '../../calendar/useCalendarText';
import type { CalendarActions } from '../../calendar/actions';
import type { CalendarEntity, CalendarEvent } from '../../calendar/types';
import { INPUT, PRIMARY, parseAmount } from './fields';

interface Props {
  entities: CalendarEntity[];
  event?: CalendarEvent;
  defaultDate?: string;
  actions: CalendarActions;
  onSaved: () => void;
}

export default function CustomEventForm({ entities, event, defaultDate, actions, onSaved }: Props) {
  const { t, entity } = useCalendarText();
  const [title, setTitle] = useState(event?.title ?? '');
  const [date, setDate] = useState(event?.date ?? defaultDate ?? '');
  const [amount, setAmount] = useState(event?.amount == null ? '' : String(Math.abs(event.amount)));
  const [income, setIncome] = useState((event?.amount ?? 0) > 0);
  const [owner, setOwner] = useState(event?.entity ?? 'personal');
  const [failed, setFailed] = useState(false);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const value = parseAmount(amount);
    actions.saveEvent({
      title, date,
      amount: value == null ? null : (income ? 1 : -1) * Math.abs(value),
      company_id: owner.startsWith('company:') ? Number(owner.slice(8)) : null,
    }, event?.customId).then(onSaved, () => setFailed(true));
  };

  return (
    <form onSubmit={submit} className="space-y-2">
      <input required maxLength={120} placeholder={t('calendar_event_title')} aria-label={t('calendar_event_title')}
        value={title} onChange={e => setTitle(e.target.value)} className={INPUT} />
      <input type="date" required aria-label={t('calendar_date')} value={date} onChange={e => setDate(e.target.value)} className={INPUT} />
      <div className="grid grid-cols-2 gap-2">
        <input inputMode="decimal" placeholder={`${t('calendar_amount')} (€)`} aria-label={t('calendar_amount')}
          value={amount} onChange={e => setAmount(e.target.value)} className={INPUT} />
        <select aria-label={t('calendar_direction')} value={income ? 'in' : 'out'} onChange={e => setIncome(e.target.value === 'in')} className={INPUT}>
          <option value="out">{t('calendar_expense')}</option>
          <option value="in">{t('calendar_revenue')}</option>
        </select>
      </div>
      {entities.length > 1 && (
        <select aria-label={t('calendar_entity')} value={owner} onChange={e => setOwner(e.target.value)} className={INPUT}>
          {entities.map(e => <option key={e.id} value={e.id}>{entity(e)}</option>)}
        </select>
      )}
      <button type="submit" className={`${PRIMARY} w-full`}>{t('calendar_save')}</button>
      {failed && <p className="text-sm text-[#fca5a5]">{t('calendar_save_failed')}</p>}
    </form>
  );
}
