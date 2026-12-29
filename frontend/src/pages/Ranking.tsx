import { Users } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuthFetch } from '../useApi';
import { API } from '../config';
import { usePreferences } from '../PreferencesContext';
import CountryMark from '../components/CountryMark';

type RankingScope = 'konto' | 'country' | 'world';

type RefData = {
  min: number;
  p25: number;
  median: number;
  p75: number;
  max: number;
};

type RankingResponse = {
  user?: {
    net_worth: number;
    income: number;
    savings_rate: number;
  };
  percentiles?: {
    net_worth: number;
    income: number;
    savings_rate: number;
  };
  refs?: Record<string, RefData>;
  scope?: RankingScope;
  user_country?: string | null;
  available?: boolean;
};

const COUNTRIES = [
  { value: 'FR', labelKey: 'ranking_country_fr' },
  { value: 'DE', labelKey: 'ranking_country_de' },
  { value: 'CH', labelKey: 'ranking_country_ch' },
  { value: 'US', labelKey: 'ranking_country_us' },
  { value: 'CN', labelKey: 'ranking_country_cn' },
];

const METRICS = [
  { key: 'net_worth' as const, labelKey: 'ranking_metric_net_worth' },
  { key: 'income' as const, labelKey: 'ranking_metric_income' },
  { key: 'savings_rate' as const, labelKey: 'ranking_metric_savings_rate' },
];

type TierKey = 'bronze' | 'silver_2' | 'silver_1' | 'gold_3' | 'gold_2';

const TIER_LABEL_KEYS: Record<TierKey, string> = {
  bronze: 'ranking_tier_bronze',
  silver_2: 'ranking_tier_silver_2',
  silver_1: 'ranking_tier_silver_1',
  gold_3: 'ranking_tier_gold_3',
  gold_2: 'ranking_tier_gold_2',
};

function clamp(v: number, min: number, max: number) { return Math.max(min, Math.min(max, v)); }
function clampPercentile(v: number) { return clamp(Math.round(v || 0), 1, 99); }

function getRankColor(p: number) {
  if (p >= 75) return { text: 'text-emerald-400', bg: 'bg-emerald-500', bgLight: 'bg-emerald-500/20' };
  if (p >= 50) return { text: 'text-blue-400', bg: 'bg-blue-500', bgLight: 'bg-blue-500/20' };
  if (p >= 25) return { text: 'text-amber-400', bg: 'bg-amber-500', bgLight: 'bg-amber-500/20' };
  return { text: 'text-red-400', bg: 'bg-red-500', bgLight: 'bg-red-500/20' };
}

function fmt(key: string, v: number | undefined, formatCurrency: (n: number) => string): string {
  if (v === undefined || v === null) return '\u2014';
  if (key === 'savings_rate') return `${Math.round(v)}%`;
  return formatCurrency(v);
}

function getTierKey(percentile: number): TierKey {
  if (percentile >= 95) return 'gold_2';
  if (percentile >= 90) return 'gold_3';
  if (percentile >= 75) return 'silver_1';
  if (percentile >= 50) return 'silver_2';
  return 'bronze';
}

function getTierProgress(percentile: number) {
  const p = clampPercentile(percentile);
  const marks = [50, 75, 90, 95, 99];
  const next = marks.find((m) => p < m) ?? null;
  if (!next) return { nextTierKey: null as TierKey | null, progress: 100, nextPercentile: null as number | null };
  const prev = marks.filter((m) => m < next).slice(-1)[0] ?? 1;
  const progress = Math.max(0, Math.min(100, ((p - prev) / (next - prev)) * 100));
  return { nextTierKey: getTierKey(next), progress, nextPercentile: next };
}

function PercentileBar({ percentile, colorClass }: { percentile: number; colorClass: string }) {
  const p = clampPercentile(percentile);
  return (
    <div>
      <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
        <div className={`h-full rounded-full ${colorClass}`} style={{ width: `${p}%` }} />
      </div>
      <div className="flex justify-between items-center mt-1 text-[10px] text-white/45">
        <span>0%</span>
        <span>{p}%</span>
        <span>100%</span>
      </div>
    </div>
  );
}

export default function Ranking() {
  // Amounts are stored in EUR; show them in the user's display currency.
  const { formatCurrencyRounded } = usePreferences();
  const { t } = useTranslation();
  const authFetch = useAuthFetch();

  const [scope, setScope] = useState<RankingScope>('world');
  const [country, setCountry] = useState('FR');
  const [data, setData] = useState<RankingResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cacheRef = useRef<Record<string, RankingResponse>>({});

  useEffect(() => {
    let mounted = true;
    const cacheKey = scope === 'country' ? `${scope}:${country}` : scope;
    const cached = cacheRef.current[cacheKey];

    if (cached) {
      setData(cached);
      setLoading(false);
    }

    const load = async () => {
      if (!cached) setLoading(true);
      setRefreshing(Boolean(cached));
      setError(null);
      try {
        const params = new URLSearchParams({ scope });
        if (scope === 'country') params.set('country', country);
        const res = await authFetch(`${API}/ranking?${params.toString()}`);
        const json = await res.json();
        if (!res.ok) throw new Error(json?.error || 'ranking_load_failed');
        if (!mounted) return;
        if (scope === 'country' && json?.user_country) {
          setCountry(String(json.user_country).toUpperCase());
        }
        cacheRef.current[cacheKey] = json;
        setData(json);
      } catch (e: any) {
        if (mounted) setError(e?.message || 'ranking_load_failed');
      } finally {
        if (mounted) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    };
    load();
    return () => { mounted = false; };
  }, [scope, country, authFetch]);

  const percentiles = useMemo(() => ({
    net_worth: clampPercentile(data?.percentiles?.net_worth || 0),
    income: clampPercentile(data?.percentiles?.income || 0),
    savings_rate: clampPercentile(data?.percentiles?.savings_rate || 0),
  }), [data]);

  const overallPercentile = Math.round((percentiles.net_worth + percentiles.income + percentiles.savings_rate) / 3);
  const tierLabel = t(TIER_LABEL_KEYS[getTierKey(overallPercentile)]);
  const rankLabel = t('ranking_top', { percent: Math.max(1, 100 - clampPercentile(overallPercentile)) });
  const tierProgress = getTierProgress(overallPercentile);

  return (
    <div>
      <div className="flex items-center justify-between gap-2 mb-2 h-10">
        <div className="flex items-center gap-1 min-w-0">
          <h1 className="text-xl font-semibold whitespace-nowrap">{t('nav_ranking') || 'Ranking'}</h1>
        </div>
      </div>

      {/* Single scope selector row */}
      <div className="flex gap-1.5 overflow-x-auto pb-1 mb-3">
        <button
          onClick={() => setScope('konto')}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap flex-shrink-0 transition-all ${
            scope === 'konto'
              ? 'bg-zinc-700 text-white'
              : 'bg-zinc-900/60 text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800'
          }`}
        >
          <Users size={16} aria-hidden />
          <span>{t('ranking_scope_konto')}</span>
        </button>
        <button
          onClick={() => setScope('world')}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap flex-shrink-0 transition-all ${
            scope === 'world'
              ? 'bg-zinc-700 text-white'
              : 'bg-zinc-900/60 text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800'
          }`}
        >
          <CountryMark code="WORLD" />
          <span>{t('ranking_scope_world')}</span>
        </button>
        {COUNTRIES.map((c) => (
          <button
            key={c.value}
            onClick={() => { setScope('country'); setCountry(c.value); }}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap flex-shrink-0 transition-all ${
              scope === 'country' && country === c.value
                ? 'bg-zinc-700 text-white'
                : 'bg-zinc-900/60 text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800'
            }`}
          >
            <CountryMark code={c.value} />
            <span>{t(c.labelKey)}</span>
          </button>
        ))}
      </div>

      {loading && !data && <div className="text-sm text-muted py-8 text-center">{t('ranking_loading')}</div>}
      {error && <div className="text-sm text-red-400 py-4">{t(error, { defaultValue: error })}</div>}

      {data && scope === 'konto' && data?.available === false && (
        <div className="bg-surface border border-border rounded-xl p-6 text-center text-muted">{t('ranking_not_enough_users')}</div>
      )}

      {data && (scope !== 'konto' || data?.available !== false) && (
        <div className={`transition-opacity duration-150 ${refreshing ? 'opacity-50' : 'opacity-100'}`}>
          <div className="bg-surface border border-border rounded-xl p-4 mb-4">
            <div className="flex items-end justify-between gap-2">
              <div>
                <div className="text-xs text-muted mb-1">{t('ranking_rank')}</div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-base font-semibold text-white">{tierLabel}</span>
                  <span className="text-sm text-emerald-400 font-semibold">{rankLabel}</span>
                </div>
                <div className="text-xs text-muted mt-1">{t('ranking_ahead_of', { percent: overallPercentile })}</div>
              </div>
            </div>
            <div className="mt-3">
              <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                <div className="h-full rounded-full bg-accent-400" style={{ width: `${tierProgress.progress}%` }} />
              </div>
              {tierProgress.nextPercentile && tierProgress.nextTierKey ? (
                <div className="text-[11px] text-muted mt-1.5">
                  {t('ranking_next_tier', {
                    tier: t(TIER_LABEL_KEYS[tierProgress.nextTierKey]),
                    percent: 100 - tierProgress.nextPercentile,
                  })}
                </div>
              ) : (
                <div className="text-[11px] text-emerald-400 mt-1.5">{t('ranking_top_tier_reached')}</div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-4">
            {METRICS.map((m) => {
              const p = percentiles[m.key];
              const color = getRankColor(p);
              const label = m.key === 'savings_rate' && p < 50
                ? t('ranking_bottom', { percent: p })
                : t('ranking_top', { percent: Math.max(1, 100 - p) });
              const val = fmt(m.key, data?.user?.[m.key], formatCurrencyRounded);

              return (
                <div key={m.key} className="bg-surface border border-border rounded-xl p-4">
                  <div className="flex items-start justify-between gap-2 mb-3">
                    <div>
                      <div className="text-xs text-muted">{t(m.labelKey)}</div>
                      <div className="text-sm font-semibold text-white mt-0.5">{val}</div>
                    </div>
                    <div className={`text-xs font-bold px-2 py-0.5 rounded-full inline-block ${color.bgLight} ${color.text}`}>
                      {label}
                    </div>
                  </div>
                  <div className="text-[11px] text-muted mb-1">{t('ranking_ahead_of', { percent: p })}</div>
                  <PercentileBar percentile={p} colorClass={color.bg} />
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
