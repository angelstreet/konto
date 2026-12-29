import { compactTick } from '../lib/patrimoineChart';
import { API } from '../config';
import { useState, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts';
import { ArrowLeft, TrendingUp, TrendingDown, Minus, BarChart3, CalendarDays } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuthFetch } from '../useApi';
import { useAmountVisibility } from '../AmountVisibilityContext';
import { useFilter } from '../FilterContext';
import EyeToggle from '../components/EyeToggle';
import CategoryDonut from '../components/CategoryDonut';
import CalendarHeatmap from '../components/CalendarHeatmap';
import CategoryBreakdown from '../components/CategoryBreakdown';
import { usePreferences } from '../PreferencesContext';
import { useCategoryLabel, CADENCE_KEYS } from '../categoryI18n';
import IconTile from '../components/IconTile';
import { categoryIcon } from '../lib/icons';

const RANGES = [
  { key: 'all', label: 'Tout', days: 0 },
  { key: '1m', label: '1M', days: 30 },
  { key: '3m', label: '3M', days: 90 },
  { key: '1y', label: '1A', days: 365 },
] as const;

type ViewMode = 'graph' | 'calendar';

interface CashflowData {
  totalIncome: number;
  totalExpense: number;
  net: number;
  byCategory: Record<string, { income: number; expense: number; count: number }>;
  byMonth: { month: string; income: number; expense: number }[];
}

interface CategoryItem {
  name: string;
  icon: string;
  color: string;
  total: number;
  count: number;
  pct: number;
}

interface CategoriesData {
  categories: CategoryItem[];
  uncategorized?: { total: number; count: number };
}

interface RecurringItem {
  id: number;
  display_name: string;
  icon: string;
  color: string;
  category: string;
  cadence: string;
  expected_amount: number;
  monthly_amount: number;
  yearly_amount: number;
  amount_varies: boolean;
  missed: boolean;
  user_confirmed: boolean;
  next_expected: string;
  status: string;
}

interface RecurringData {
  series: RecurringItem[];
  count: number;
  total_monthly: number;
  total_yearly: number;
  fixed_count: number;
  variable_count: number;
  missed_count: number;
}

export default function Budget() {
  // Amounts are stored in EUR; show them in the user's display currency.
  const { formatCurrencyRounded: formatCurrency } = usePreferences();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const categoryLabel = useCategoryLabel();
  const authFetch = useAuthFetch();
  const { hideAmounts, toggleHideAmounts } = useAmountVisibility();
  const { appendScope, scope } = useFilter();
  const mask = (v: string) => hideAmounts ? <span className="amount-masked">{v}</span> : v;
  const [range, setRange] = useState('3m');
  const [viewMode, setViewMode] = useState<ViewMode>('graph');
  const [data, setData] = useState<CashflowData | null>(null);
  const [catData, setCatData] = useState<CategoriesData | null>(null);
  const [recurring, setRecurring] = useState<RecurringData | null>(null);
  const [loading, setLoading] = useState(true);
  const barChartAnimated = useRef(false);

  useEffect(() => {
    barChartAnimated.current = false;
  }, [range]);

  useEffect(() => {
    setLoading(true);
    const days = RANGES.find(r => r.key === range)?.days ?? 90;
    const from = days === 0
      ? '2020-01-01'
      : new Date(Date.now() - days * 86400000).toISOString().split('T')[0];
    const to = new Date().toISOString().split('T')[0];
    authFetch(appendScope(`${API}/budget/cashflow?from=${from}&to=${to}`))
      .then(r => r.json())
      .then(d => setData(d))
      .finally(() => setLoading(false));
  }, [range]);

  useEffect(() => {
    authFetch(appendScope(`${API}/analysis/categories?months=12`))
      .then(r => r.json())
      .then(d => setCatData(d))
      .catch(() => {});
  }, []);

  useEffect(() => {
    authFetch(appendScope(`${API}/recurring`))
      .then(r => (r.ok ? r.json() : null))
      .then(d => setRecurring(d))
      .catch(() => {});
  }, [scope]);

  const net = data ? data.net : 0;
  const fixedRecurring = (recurring?.series || []).filter(s => !s.amount_varies && s.status !== 'ignored');
  const fixedMonthly = fixedRecurring.reduce((sum, s) => sum + s.monthly_amount, 0);
  const fixedYearly = fixedRecurring.reduce((sum, s) => sum + s.yearly_amount, 0);

  return (
    <div>
      {/* Header */}
      <div className="flex items-center justify-between gap-2 mb-2 h-10">
        <div className="flex items-center gap-1 min-w-0">
          <button onClick={() => navigate('/more')} className="md:hidden text-muted hover:text-white transition-colors p-1 -ml-1 flex-shrink-0">
            <ArrowLeft size={20} />
          </button>
          <h1 className="text-xl font-semibold whitespace-nowrap">Budget Perso</h1>
          <EyeToggle hidden={hideAmounts} onToggle={toggleHideAmounts} />
        </div>
        <div className="flex gap-1 flex-shrink-0">
          {RANGES.map(r => (
            <button
              key={r.key}
              onClick={() => setRange(r.key)}
              className={`px-3 py-2 text-xs rounded-md font-medium transition-colors min-h-[44px] min-w-[44px] ${
                range === r.key ? 'bg-accent-500/20 text-accent-400' : 'text-muted hover:text-white hover:bg-surface-hover'
              }`}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="text-center text-muted py-8">Chargement...</div>
      ) : !data || (data.totalIncome === 0 && data.totalExpense === 0) ? (
        <div className="bg-surface rounded-xl border border-border p-8 text-center text-muted">
          <p className="text-lg mb-2">Aucune transaction sur cette période</p>
          <p className="text-sm">Synchronisez vos comptes pour voir votre budget.</p>
        </div>
      ) : (
        <>
          {/* Summary cards */}
          <div className="grid grid-cols-3 gap-3 mb-4">
            <div className="bg-surface rounded-xl border border-border p-3 text-center">
              <div className="flex items-center justify-center gap-1 mb-1">
                <TrendingUp size={12} className="text-green-400" />
                <p className="text-xs text-muted">Revenus</p>
              </div>
              <p className="text-base font-bold text-green-400">{mask(formatCurrency(data.totalIncome))}</p>
            </div>
            <div className="bg-surface rounded-xl border border-border p-3 text-center">
              <div className="flex items-center justify-center gap-1 mb-1">
                <TrendingDown size={12} className="text-red-400" />
                <p className="text-xs text-muted">Dépenses</p>
              </div>
              <p className="text-base font-bold text-red-400">{mask(formatCurrency(data.totalExpense))}</p>
            </div>
            <div className="bg-surface rounded-xl border border-border p-3 text-center">
              <div className="flex items-center justify-center gap-1 mb-1">
                {net >= 0
                  ? <TrendingUp size={12} className="text-green-400" />
                  : <Minus size={12} className="text-red-400" />}
                <p className="text-xs text-muted">Épargne</p>
              </div>
              <p className={`text-base font-bold ${net >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                {mask(formatCurrency(net))}
              </p>
            </div>
          </div>

          {/* Recurring fixed charges */}
          {recurring && recurring.series.length > 0 && (
            <div className="bg-surface rounded-xl border border-border p-4 mb-4">
              <div className="flex items-center justify-between gap-2 mb-3">
                <div className="min-w-0">
                  <h3 className="text-sm font-medium text-muted uppercase tracking-wide">
                    {t('recurring_fixed_charges', 'Fixed recurring charges')}
                  </h3>
                  <p className="text-xs text-muted mt-0.5">
                    {fixedRecurring.length} {t('recurring_fixed_count', 'fixed')}
                    {recurring.variable_count > 0 && ` · ${recurring.variable_count} ${t('recurring_variable_count', 'variable')}`}
                    {recurring.missed_count > 0 && (
                      <span className="text-amber-400"> · {recurring.missed_count} {t('recurring_missed_short', 'missed')}</span>
                    )}
                  </p>
                </div>
                <button
                  onClick={() => navigate('/subscriptions')}
                  className="text-xs text-accent-400 hover:text-accent-300 flex-shrink-0 px-2 py-1 rounded-md border border-border"
                >
                  {t('recurring_view_all', 'View all')}
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-sm mb-3">
                <span className="font-semibold text-red-400">
                  {mask(formatCurrency(fixedMonthly))}/{t('monthly_short', 'mo')}
                </span>
                <span className="text-muted">•</span>
                <span className="text-muted">
                  {mask(formatCurrency(fixedYearly))}/{t('yearly_short', 'yr')}
                </span>
                <span className="text-muted">•</span>
                <span className="text-muted">
                  {t('recurring_total_monthly', 'Monthly total')}: {mask(formatCurrency(recurring.total_monthly))}
                </span>
              </div>
              {fixedRecurring.length === 0 ? (
                <p className="text-xs text-muted">{t('recurring_empty_budget', 'No recurring fixed charges detected')}</p>
              ) : (
                <div className="divide-y divide-border/60">
                  {fixedRecurring
                    .slice()
                    .sort((a, b) => b.monthly_amount - a.monthly_amount)
                    .map(item => (
                      <div key={item.id} className="flex items-center justify-between gap-2 py-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <IconTile icon={categoryIcon(item.category)} small />
                          <div className="min-w-0">
                            <p className="text-sm text-white truncate">{item.display_name}</p>
                            <p className="text-[11px] text-muted truncate">
                              {categoryLabel(item.category)} · {t(CADENCE_KEYS[item.cadence] || 'recurring_cadence_monthly', item.cadence)}
                              {item.missed && (
                                <span className="text-amber-400"> · {t('recurring_missed_short', 'Missed')}</span>
                              )}
                            </p>
                          </div>
                        </div>
                        <div className="text-right flex-shrink-0">
                          <p className="text-sm font-semibold text-red-400">
                            {mask(formatCurrency(item.monthly_amount))}/{t('monthly_short', 'mo')}
                          </p>
                          <p className="text-[10px] text-muted">
                            {mask(formatCurrency(item.yearly_amount))}/{t('yearly_short', 'yr')}
                          </p>
                        </div>
                      </div>
                    ))}
                </div>
              )}
            </div>
          )}

          {/* View toggle */}
          <div className="flex gap-2 mb-4">
            <button
              onClick={() => setViewMode('graph')}
              className={`flex items-center gap-2 px-4 py-2 text-sm rounded-lg font-medium transition-colors ${
                viewMode === 'graph' ? 'bg-accent-500/20 text-accent-400' : 'text-muted hover:text-white hover:bg-surface-hover'
              }`}
            >
              <BarChart3 size={16} aria-hidden /> Graphique
            </button>
            <button
              onClick={() => setViewMode('calendar')}
              className={`flex items-center gap-2 px-4 py-2 text-sm rounded-lg font-medium transition-colors ${
                viewMode === 'calendar' ? 'bg-accent-500/20 text-accent-400' : 'text-muted hover:text-white hover:bg-surface-hover'
              }`}
            >
              <CalendarDays size={16} aria-hidden /> Calendrier
            </button>
          </div>

          {/* Main content: graph/calendar + donut side-by-side on desktop */}
          <div className="flex flex-col lg:flex-row gap-4 mb-4">
            <div className="flex-1">
              {viewMode === 'graph' ? (
                data.byMonth.length > 0 ? (
                  <div className="bg-surface rounded-xl border border-border p-4">
                    <h3 className="text-sm font-medium text-muted uppercase tracking-wide mb-3">Cashflow mensuel</h3>
                    <ResponsiveContainer width="100%" height={220}>
                      <BarChart data={data.byMonth} margin={{ top: 5, right: 5, bottom: 0, left: 5 }}>
                        <XAxis
                          dataKey="month"
                          tickFormatter={(m: string) => {
                            const [y, mo] = m.split('-');
                            return `${mo}/${y.slice(2)}`;
                          }}
                          tick={{ fontSize: 10, fill: '#888' }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <YAxis
                          tickFormatter={(v: number) => hideAmounts ? '' : compactTick(v)}
                          tick={{ fontSize: 10, fill: '#888' }}
                          axisLine={false}
                          tickLine={false}
                          width={40}
                        />
                        <Tooltip
                          cursor={{ fill: 'rgba(255,255,255,0.04)' }}
                          formatter={(value: any, name: any) => [
                            hideAmounts ? <span className="amount-masked">{formatCurrency(value as number)}</span> : formatCurrency(value as number),
                            name === 'income' ? 'Entrées' : 'Sorties'
                          ]}
                          contentStyle={{ backgroundColor: '#1a1a1a', border: '1px solid #333', borderRadius: 8, fontSize: 12, color: '#e5e5e5' }}
                          itemStyle={{ color: '#e5e5e5' }}
                        />
                        <Bar dataKey="income" fill="#22c55e" radius={[4, 4, 0, 0]} isAnimationActive={!barChartAnimated.current} />
                        <Bar dataKey="expense" fill="#ef4444" radius={[4, 4, 0, 0]} isAnimationActive={!barChartAnimated.current} onAnimationEnd={() => { barChartAnimated.current = true; }} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                ) : (
                  <div className="bg-surface rounded-xl border border-border p-8 text-center text-muted text-sm">
                    Pas de données mensuelles disponibles
                  </div>
                )
              ) : (
                <CalendarHeatmap />
              )}
            </div>

            {/* Category donut — only show if data available */}
            {catData && catData.categories.length > 0 && (
              <div className="lg:w-80">
                <CategoryDonut categories={catData.categories} totalExpense={data.totalExpense} />
              </div>
            )}
          </div>

          {/* Category breakdown */}
          {catData && catData.categories.length > 0 && (
            <CategoryBreakdown categories={catData.categories} totalExpense={data.totalExpense} />
          )}
        </>
      )}
    </div>
  );
}
