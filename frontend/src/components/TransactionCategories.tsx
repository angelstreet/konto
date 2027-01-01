import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowLeftRight } from 'lucide-react';
import type { CategorySummary, CategoryTotal } from '../../../backend/src/transactions/categorySummary.types';
import { useAmountVisibility } from '../AmountVisibilityContext';
import { useCategoryLabel } from '../categoryI18n';
import { usePreferences } from '../PreferencesContext';
import CategoryIcon from './CategoryIcon';

export type Direction = 'debit' | 'credit';

interface Props {
  summary: CategorySummary;
  /** The totals are still those of the filters before. */
  loading: boolean;
  direction: Direction;
  onDirection: (direction: Direction) => void;
  /** Selected category, or '' for all. */
  selected: string;
  onSelect: (category: string) => void;
}

const SHOWN_PHONE = 5;
const SHOWN_DESKTOP = 8;
const FALLBACK_COLOR = '#9ca3af';
// Transfers and uncategorized are both grey in the category list: side by side in the bar they would merge.
const colorOf = (entry: CategoryTotal) => (entry.category === 'virement' ? '#7c9cc9' : entry.color || FALLBACK_COLOR);

/** Where the money went, per category. Picking a category filters the list below. */
export default function TransactionCategories({ summary, loading, direction, onDirection, selected, onSelect }: Props) {
  const { t } = useTranslation();
  const categoryLabel = useCategoryLabel();
  const { formatCurrencyRounded } = usePreferences();
  const { hideAmounts } = useAmountVisibility();
  const [showAll, setShowAll] = useState(false);

  const entries = direction === 'debit' ? summary.expenses : summary.income;
  const total = direction === 'debit' ? summary.expenses_total : summary.income_total;
  const amount = (n: number, sign = '') => {
    const text = `${sign}${formatCurrencyRounded(n)}`;
    return hideAmounts ? <span className="amount-masked">{text}</span> : text;
  };
  const share = (n: number) => {
    const pct = total ? (n / total) * 100 : 0;
    return pct < 1 ? '<1 %' : `${Math.round(pct)} %`;
  };
  const change = ({ total: now, previous }: CategoryTotal) => {
    if (previous == null) return null;
    const diff = now - previous;
    return Math.abs(diff) < 1 ? '=' : amount(Math.abs(diff), diff > 0 ? '+' : '−');
  };
  // A category picked from a link or the filter must stay visible even when it is far down the list.
  const visibility = (index: number, category: string) => {
    if (showAll || category === selected || index < SHOWN_PHONE) return 'flex';
    return index < SHOWN_DESKTOP ? 'hidden md:flex' : 'hidden';
  };
  const tabs: Array<[Direction, string, number]> = [
    ['debit', t('expenses'), summary.expenses_total],
    ['credit', t('tx_overview_income'), summary.income_total],
  ];

  return (
    <section aria-label={t('tx_overview_title')} aria-busy={loading}
      className={`card p-3 md:p-4 mb-3 transition-opacity ${loading ? 'opacity-40 pointer-events-none' : ''}`}>
      <div className="flex border border-border rounded-full p-[3px] mb-3 md:max-w-md">
        {tabs.map(([key, label, sum]) => (
          <button
            key={key}
            type="button"
            aria-pressed={direction === key}
            onClick={() => onDirection(key)}
            className={`flex-auto sm:flex-1 min-h-[38px] px-1 rounded-full text-xs sm:text-[13px] whitespace-nowrap transition-colors ${
              direction === key ? 'bg-white/10 text-accent-400' : 'text-muted hover:text-white'
            }`}
          >
            {label} <span className="num sm:ml-1">{amount(sum)}</span>
          </button>
        ))}
      </div>

      {entries.length > 0 && (
        <div className="flex gap-0.5 h-3.5 md:h-4 rounded-full overflow-hidden mb-2" aria-hidden>
          {entries.map(entry => (
            <div
              key={entry.category}
              title={categoryLabel(entry.category)}
              onClick={() => onSelect(entry.category)}
              className={`min-w-[3px] cursor-pointer transition-opacity ${selected && selected !== entry.category ? 'opacity-30' : ''}`}
              style={{ flexGrow: entry.total, flexBasis: 0, backgroundColor: colorOf(entry) }}
            />
          ))}
        </div>
      )}

      <div className="md:grid md:grid-cols-2 md:gap-x-8">
        {entries.map((entry, index) => (
          <button
            key={entry.category}
            type="button"
            aria-pressed={selected === entry.category}
            onClick={() => onSelect(entry.category)}
            className={`${visibility(index, entry.category)} items-center gap-2.5 w-full h-11 px-1.5 rounded-lg text-sm text-left whitespace-nowrap transition-colors ${
              selected === entry.category ? 'bg-accent-500/15' : 'hover:bg-white/5'
            }`}
          >
            <CategoryIcon category={entry.category} size={16} color={colorOf(entry)} />
            <span className="flex-1 truncate" title={categoryLabel(entry.category)}>
              {categoryLabel(entry.category)}
              <span className="hidden md:inline text-xs text-muted ml-1.5">{entry.count}</span>
            </span>
            {entry.previous != null && (
              <span className="num hidden lg:inline text-xs text-muted" title={t('tx_overview_change')}>{change(entry)}</span>
            )}
            <span className="w-9 text-right text-xs text-muted">{share(entry.total)}</span>
            <span className="num min-w-[72px] text-right">{amount(entry.total)}</span>
          </button>
        ))}
      </div>

      {entries.length > SHOWN_PHONE && (
        <button
          type="button"
          onClick={() => setShowAll(!showAll)}
          className={`w-full h-11 text-[13px] text-accent-400 hover:text-accent-300 ${entries.length <= SHOWN_DESKTOP ? 'md:hidden' : ''}`}
        >
          {showAll ? t('tx_overview_show_less') : t('tx_overview_show_all')}
        </button>
      )}

      {summary.own_transfers > 0 && (
        <div className="flex items-center gap-2.5 px-1.5 pt-3 mt-1 border-t border-border text-xs text-muted" title={t('tx_overview_own_hint')}>
          <ArrowLeftRight size={16} aria-hidden />
          <span className="flex-1">{t('tx_overview_own')}</span>
          <span className="num">{amount(summary.own_transfers)}</span>
        </div>
      )}
    </section>
  );
}
