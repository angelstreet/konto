import { useTranslation } from 'react-i18next';
import { useCategoryLabel } from '../../categoryI18n';
import { euros, shortDate } from '../../lib/insights/format';
import type { UnusualExpense } from '../../lib/insights/types';

interface Props { expenses: UnusualExpense[]; hidden: boolean; onDismiss: (transactionId: number) => void }

export default function UnusualList({ expenses, hidden, onDismiss }: Props) {
  const { t, i18n } = useTranslation();
  const categoryLabel = useCategoryLabel();
  return (
    <ul className="space-y-2">
      {expenses.map((e) => (
        <li key={e.transaction_id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-border px-3 py-2">
          <div className="flex-1 min-w-[12rem]">
            <p className="break-words">{e.label || categoryLabel(e.category)}</p>
            <p className="text-xs text-muted">
              {shortDate(e.date, i18n.language)} · {categoryLabel(e.category)} · {t('ai_insights_usual', { amount: euros(e.usual, hidden) })}
            </p>
          </div>
          <span className="font-semibold">{euros(e.amount, hidden)}</span>
          <button onClick={() => onDismiss(e.transaction_id)} className="pill text-muted hover:text-white">{t('ai_insights_dismiss')}</button>
        </li>
      ))}
    </ul>
  );
}
