import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import AnalysisCard from '../components/AnalysisCard';
import EyeToggle from '../components/EyeToggle';
import { useAuthFetch } from '../useApi';
import { useAmountVisibility } from '../AmountVisibilityContext';
import { usePreferences } from '../PreferencesContext';
import { API } from '../config';
import { PAGE_ICONS } from '../lib/icons';

function getTier(pct: number): string {
  if (pct >= 90) return 'Tier S';
  if (pct >= 75) return 'Tier A';
  if (pct >= 50) return 'Tier B';
  if (pct >= 25) return 'Tier C';
  return 'Tier D';
}

function PercentileBar({ value = 77 }: { value?: number }) {
  return (
    <div className="space-y-1">
      <div className="h-2 bg-border rounded-full overflow-hidden">
        <div className="h-full bg-accent-500 rounded-full" style={{ width: `${value}%` }} />
      </div>
      <p className="text-[10px] text-muted">Top {100 - value}%</p>
    </div>
  );
}

interface AnalyticsSummary {
  totalExpenses?: number;
  mom?: { expenses?: number };
}

interface RecurringSummary {
  count?: number;
  total_monthly?: number;
  series?: Array<{ display_name: string; monthly_amount: number; status: string }>;
}

interface BilanSummary {
  bilan?: { capitaux_propres?: number };
  total?: { resultat?: number };
}

interface PassiveSummary {
  monthly?: number;
}

export default function AnalysisSynthesis() {
  const location = useLocation();
  const authFetch = useAuthFetch();
  const { t } = useTranslation();
  const { formatCurrencyRounded } = usePreferences();
  const isProScope = location.pathname.includes('/pro');
  const scope = isProScope ? 'professional' : 'personal';
  const scopeLabel = t(isProScope ? 'synthesis_scope_pro' : 'synthesis_scope_perso');
  const now = new Date();
  const year = now.getFullYear();
  const period = `${year}-${String(now.getMonth() + 1).padStart(2, '0')}`;

  const { hideAmounts, toggleHideAmounts } = useAmountVisibility();

  const [loading, setLoading] = useState(true);
  const [analytics, setAnalytics] = useState<AnalyticsSummary | null>(null);
  const [recurring, setRecurring] = useState<RecurringSummary | null>(null);
  const [bilan, setBilan] = useState<BilanSummary | null>(null);
  const [passive, setPassive] = useState<PassiveSummary | null>(null);

  const [rankingMetric, setRankingMetric] = useState<string>('—');
  const [rankingSubtitle, setRankingSubtitle] = useState<string>(() => t('synthesis_ranking_sub'));
  const [rankingPct, setRankingPct] = useState<number>(50);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const get = (url: string) => authFetch(url).then(r => (r.ok ? r.json() : null)).catch(() => null);
    const yearUrl = scope === 'professional'
      ? `${API}/bilan-pro/${year}`
      : `${API}/bilan/${year}?usage=personal`;

    Promise.all([
      get(`${API}/analytics?period=${period}&usage=${scope}`),
      get(`${API}/recurring?scope=${scope}`),
      get(yearUrl),
      get(`${API}/analysis/passive-income?usage=${scope}&year=${year}`),
    ]).then(([a, r, b, p]) => {
      if (cancelled) return;
      setAnalytics(a);
      setRecurring(r);
      setBilan(b);
      setPassive(p);
      setLoading(false);
    });

    return () => { cancelled = true; };
  }, [authFetch, scope, period, year]);

  useEffect(() => {
    setRankingSubtitle(t('synthesis_ranking_sub'));
    authFetch(`${API}/ranking?scope=world`)
      .then(r => r.json())
      .then((d: any) => {
        if (!d.available) return;
        const { net_worth = 0, income = 0, savings_rate = 0 } = d.percentiles;
        const avg = Math.round((net_worth + income + savings_rate) / 3);
        const top = 100 - avg;
        setRankingPct(avg);
        setRankingMetric(`${getTier(avg)} · Top ${top}%`);
        setRankingSubtitle(t('synthesis_ranking_subtitle_cats'));
      })
      .catch(() => {});
  }, [authFetch, t]);

  const perMonth = t('synthesis_per_month');
  const dash = '—';

  const budgetMetric = !loading && analytics?.totalExpenses != null
    ? `${formatCurrencyRounded(analytics.totalExpenses)}${perMonth}`
    : dash;

  const activeSeries = (recurring?.series || [])
    .filter(s => s.status === 'active')
    .sort((a, b) => b.monthly_amount - a.monthly_amount);
  const topNames = activeSeries.slice(0, 3).map(s => s.display_name);
  const subscriptionsMetric = !loading && recurring?.count != null
    ? `${recurring.count} ${t('synthesis_abos')} · ${formatCurrencyRounded(recurring.total_monthly || 0)}${perMonth}`
    : dash;
  const subscriptionsSubtitle = topNames.length > 0
    ? t('synthesis_subscriptions_top', { names: topNames.join(', ') })
    : '';

  const bilanValue = isProScope ? bilan?.total?.resultat : bilan?.bilan?.capitaux_propres;
  const bilanMetric = !loading && bilanValue != null ? formatCurrencyRounded(bilanValue) : dash;

  const momExpenses = analytics?.mom?.expenses;
  const trendsMetric = !loading && momExpenses != null
    ? `${momExpenses > 0 ? '+' : ''}${momExpenses}%`
    : dash;

  const passiveMetric = !loading && passive?.monthly != null
    ? `${formatCurrencyRounded(passive.monthly)}${perMonth}`
    : dash;

  const budgetTo = isProScope ? '/analysis' : '/budget';
  const subscriptionsTo = isProScope ? '/subscriptions?scope=pro' : '/subscriptions';
  const bilanTo = isProScope ? '/bilan-pro' : '/bilan';
  const trendsTo = isProScope ? '/trends-pro' : '/trends';

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 mb-2 h-10">
        <div className="flex items-center gap-1 min-w-0">
          <h1 className="text-xl font-semibold whitespace-nowrap">{t('synthesis_title', { scope: scopeLabel })}</h1>
        </div>
        <EyeToggle hidden={hideAmounts} onToggle={toggleHideAmounts} />
      </div>

      {/* Grid 3-col desktop, 2-col tablet, 1-col mobile */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        <AnalysisCard icon={PAGE_ICONS['/budget']} title={t('nav_budget')} metric={budgetMetric} subtitle={t('synthesis_budget_sub')} to={budgetTo} hideAmount={hideAmounts} />
        <AnalysisCard icon={PAGE_ICONS['/subscriptions']} title={t('nav_subscriptions')} metric={subscriptionsMetric} subtitle={subscriptionsSubtitle} to={subscriptionsTo} hideAmount={hideAmounts} />
        <AnalysisCard icon={PAGE_ICONS['/bilan']} title={t('synthesis_bilan')} metric={bilanMetric} subtitle={t(isProScope ? 'synthesis_bilan_profit' : 'synthesis_bilan_equity')} to={bilanTo} hideAmount={hideAmounts} />
        <AnalysisCard icon={PAGE_ICONS['/trends']} title={t('nav_trends')} metric={trendsMetric} subtitle={t('synthesis_trends_sub')} to={trendsTo} hideAmount={hideAmounts} />
        <AnalysisCard icon={PAGE_ICONS['/ranking']} title={t('nav_ranking')} metric={rankingMetric} subtitle={rankingSubtitle} to="/ranking" hideAmount={hideAmounts}>
          <PercentileBar value={rankingPct} />
        </AnalysisCard>
        <AnalysisCard icon={PAGE_ICONS['/income']} title={t('synthesis_income')} metric={passiveMetric} subtitle={t('synthesis_income_sub')} to="/income" hideAmount={hideAmounts} />
      </div>
    </div>
  );
}
