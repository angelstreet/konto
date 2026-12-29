import { useTranslation } from 'react-i18next';
import { useAmountVisibility } from '../AmountVisibilityContext';
import { formatCurrencyAmount } from '../lib/money';
import type { CalendarEntity, CalendarEvent } from './types';

/** Names and figures of the calendar, in the chosen language. */
export function useCalendarText() {
  const { t, i18n } = useTranslation();
  const { hideAmounts } = useAmountVisibility();
  const locale = i18n.language?.startsWith('en') ? 'en-GB' : 'fr-FR';
  return {
    t,
    locale,
    mask: hideAmounts ? 'amount-masked' : '',
    title: (e: Pick<CalendarEvent, 'title' | 'templateKey'>) => e.title || t(`calendar_tpl_${e.templateKey}`),
    money: (amount: number | null) =>
      (amount == null ? '—' : formatCurrencyAmount(amount, 'EUR', { signDisplay: 'exceptZero' }, locale)),
    entity: (entity?: CalendarEntity) => {
      if (!entity || entity.kind === 'personal') return t('calendar_personal');
      return entity.kind === 'holding' ? `${entity.name} (holding)` : String(entity.name);
    },
  };
}
