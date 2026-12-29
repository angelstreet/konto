import { useAmountVisibility } from '../AmountVisibilityContext';
import { usePreferences } from '../PreferencesContext';
import CategoryIcon from './CategoryIcon';

interface Category {
  name: string;
  color: string;
  total: number;
  count: number;
  pct: number;
}

interface Props {
  categories: Category[];
  totalExpense: number;
}

export default function CategoryBreakdown({ categories }: Props) {
  // Values are stored in EUR; render them in the user's display currency.
  const { formatCurrencyRounded: formatCurrency } = usePreferences();
  const { hideAmounts } = useAmountVisibility();
  const mask = (v: string) => hideAmounts ? <span className="amount-masked">{v}</span> : v;

  return (
    <div className="bg-surface rounded-xl border border-border p-4">
      <h3 className="text-sm font-medium text-muted uppercase tracking-wide mb-3">Détail par catégorie</h3>
      <div className="space-y-3">
        {categories.map((cat, i) => {
          const pct = cat.pct;
          return (
            <div key={i}>
              <div className="flex items-center justify-between mb-1">
                <div className="flex items-center gap-2 text-sm">
                  <CategoryIcon category={cat.name} size={16} color={cat.color} />
                  <span className="capitalize">{cat.name}</span>
                  <span className="text-xs text-muted">({cat.count})</span>
                </div>
                <div className="flex items-center gap-3 text-sm">
                  <span className="text-muted text-xs">{pct}%</span>
                  <span className="text-red-400 font-medium w-24 text-right">{mask(formatCurrency(Math.abs(cat.total)))}</span>
                </div>
              </div>
              <div className="h-1.5 bg-surface-hover rounded-full overflow-hidden">
                <div
                  className="h-full rounded-full transition-all duration-500"
                  style={{ width: `${pct}%`, backgroundColor: cat.color }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
