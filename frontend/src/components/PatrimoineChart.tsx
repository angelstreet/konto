import { API } from '../config';
import { useState, useEffect, useMemo, useRef } from 'react';
import { useAuth } from '@clerk/clerk-react';
import { AreaChart, Area, CartesianGrid, ReferenceDot, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts';
import { TrendingDown, TrendingUp } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { usePreferences } from '../PreferencesContext';
import { useFilter } from '../FilterContext';
import { axisLabel, niceAxis, withLivePoint, type ChartPoint } from '../lib/patrimoineChart';

export const CHART_RANGES = ['1m', '3m', '6m', '1y', 'max'] as const;
export type ChartRange = typeof CHART_RANGES[number];

// Module-level cache survives unmount/remount + sessionStorage persistence
const CACHE_KEY = 'konto_patrimoine_chart_cache_v2';
const chartCache: Record<string, ChartPoint[]> = (() => {
  try {
    const stored = sessionStorage.getItem(CACHE_KEY);
    return stored ? JSON.parse(stored) : {};
  } catch { return {}; }
})();
function persistChartCache() {
  try { sessionStorage.setItem(CACHE_KEY, JSON.stringify(chartCache)); } catch {}
}

const clerkEnabled = !!import.meta.env.VITE_CLERK_PUBLISHABLE_KEY;

/** Drawn by recharts as its tooltip: passes on the day under the mouse, finger or arrow keys. */
function ActiveDay({ active, payload, onChange }: { active?: boolean; payload?: readonly any[]; onChange: (time: number | null) => void }) {
  const time: number | null = active ? payload?.[0]?.payload?.time ?? null : null;
  useEffect(() => { onChange(time); }, [time, onChange]);
  return null;
}

interface Props {
  /** Live total of the page, in EUR: the headline and the end of the curve. */
  total: number;
  range: ChartRange;
  onRangeChange: (range: ChartRange) => void;
  showNet: boolean;
  hideAmounts: boolean;
}

export default function PatrimoineChart({ total, range, onRangeChange, showNet, hideAmounts }: Props) {
  // Snapshot values are stored in EUR; render them in the user's display currency.
  const { formatCurrencyRounded: formatCurrency, convertToDisplay, prefs, loading: prefsLoading } = usePreferences();
  const { appendScope } = useFilter();
  const { t, i18n } = useTranslation();
  const locale = i18n.language === 'fr' ? 'fr-FR' : 'en-GB';

  // The URL carries every filter, so it is also the cache key.
  const params = new URLSearchParams({ range, category: 'all' });
  if (showNet) params.set('net', '1');
  if (prefs?.hide_crypto) params.set('exclude_crypto', '1');
  const url = appendScope(`${API}/dashboard/history?${params.toString()}`);

  const [loaded, setLoaded] = useState<{ url: string; history: ChartPoint[] } | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  // recharts keeps its selected day after losing focus; a new key clears it.
  const [resets, setResets] = useState(0);
  const history = loaded?.url === url ? loaded.history : chartCache[url];

  // Auth — get Clerk token for API calls
  let getToken: (() => Promise<string | null>) | undefined;
  if (clerkEnabled) {
    try {
      const auth = useAuth();
      getToken = auth.getToken;
    } catch {}
  }
  const getTokenRef = useRef(getToken);
  getTokenRef.current = getToken;

  useEffect(() => {
    if (prefsLoading) return;
    let cancelled = false;
    setHover(null);
    (async () => {
      const headers: Record<string, string> = {};
      const token = getTokenRef.current ? await getTokenRef.current() : null;
      if (token) headers['Authorization'] = `Bearer ${token}`;
      const res = await fetch(url, { headers });
      if (!res.ok) throw new Error(`API ${res.status}`);
      const body = await res.json();
      chartCache[url] = body.history || [];
      persistChartCache();
      if (!cancelled) setLoaded({ url, history: chartCache[url] });
    })().catch(() => {
      if (!cancelled) setLoaded({ url, history: chartCache[url] || [] });
    });
    return () => { cancelled = true; };
  }, [url, prefsLoading]);

  const data = useMemo(
    () => withLivePoint(history || [], total, new Date().toISOString().slice(0, 10))
      .map(p => ({ ...p, time: Date.parse(p.date), shown: convertToDisplay(p.value) })),
    [history, total, convertToDisplay],
  );
  const ticks = useMemo(() => niceAxis(data.map(d => d.shown)), [data]);

  const last = data[data.length - 1];
  const point = data.find(d => d.time === hover) || last;
  const change = point.value - data[0].value;
  const changePct = data[0].value !== 0 ? (change / Math.abs(data[0].value)) * 100 : 0;
  const hasCurve = data.length >= 2;
  const mask = hideAmounts ? 'amount-masked' : '';
  const Trend = change < 0 ? TrendingDown : TrendingUp;
  const formatDay = (time: number, options: Intl.DateTimeFormatOptions) =>
    new Date(time).toLocaleDateString(locale, { timeZone: 'UTC', ...options });

  return (
    <section className="card p-5 flex flex-col min-w-0">
      <div className="flex mb-3">
        {CHART_RANGES.map(r => (
          <button
            key={r}
            onClick={() => onRangeChange(r)}
            aria-pressed={range === r}
            className={`flex-1 h-[38px] rounded-full text-sm font-medium transition-colors ${
              range === r ? 'bg-white/10 text-accent-400' : 'text-white/80 hover:bg-white/5'
            }`}
          >
            {t(`chart_range_${r}`)}
          </button>
        ))}
      </div>
      <p className="text-sm text-muted">{formatDay(point.time, { day: 'numeric', month: 'long', year: 'numeric' })}</p>
      <p className={`num text-2xl font-medium tracking-tight mt-0.5 ${mask}`}>{formatCurrency(point.value)}</p>
      <div className="h-7 mt-2 flex items-center gap-2.5">
        {hasCurve && (
          <>
            <span className={`num text-[15px] ${change < 0 ? 'text-red-400' : 'text-green-400'} ${mask}`}>
              {change > 0 ? '+' : ''}{formatCurrency(change)}
            </span>
            <span className={`num inline-flex items-center gap-1.5 h-[26px] px-2.5 rounded-full text-[13px] font-medium ${
              change < 0 ? 'bg-red-400/10 text-red-400' : 'bg-green-400/10 text-green-400'
            }`}>
              <Trend size={14} aria-hidden />
              <span className={mask}>{Math.abs(changePct).toFixed(1).replace('.', ',')} %</span>
            </span>
            {/* History can be shorter than the chosen range. */}
            <span className="text-xs text-muted truncate">
              {t('chart_since', { date: formatDay(data[0].time, { day: 'numeric', month: 'short', year: data[0].date.slice(0, 4) === last.date.slice(0, 4) ? undefined : '2-digit' }) })}
            </span>
          </>
        )}
      </div>

      <div className="h-52 sm:h-auto sm:flex-1 sm:min-h-[220px] mt-4 relative">
        {!history ? (
          <div className="absolute inset-0 rounded-xl bg-white/[0.03] animate-pulse" />
        ) : hasCurve ? (
          <div className="absolute inset-0" onBlur={() => { setHover(null); setResets(n => n + 1); }}>
            <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 1, height: 1 }}>
              <AreaChart
                key={resets}
                data={data}
                margin={{ top: 8, right: 10, bottom: 0, left: 0 }}
              >
                <defs>
                  <linearGradient id="patrimoineGradient" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="rgb(var(--accent-400))" stopOpacity={0.26} />
                    <stop offset="100%" stopColor="rgb(var(--accent-400))" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid vertical={false} stroke="rgba(255,255,255,0.08)" strokeDasharray="2 5" />
                <XAxis
                  dataKey="time"
                  type="number"
                  scale="time"
                  domain={['dataMin', 'dataMax']}
                  tickFormatter={(time: number) => formatDay(time, { day: 'numeric', month: 'short' })}
                  tick={{ fontSize: 12, fill: '#a3a1a6' }}
                  tickMargin={8}
                  minTickGap={40}
                  interval="preserveStartEnd"
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  domain={[ticks[0], ticks[ticks.length - 1]]}
                  ticks={ticks}
                  interval={0}
                  tickFormatter={(v: number) => hideAmounts ? '' : axisLabel(v, ticks)}
                  tick={{ fontSize: 12, fill: '#a3a1a6' }}
                  axisLine={false}
                  tickLine={false}
                  width={52}
                />
                {/* The headline above shows the hovered day; only the cursor is drawn here. */}
                <Tooltip content={props => <ActiveDay active={props.active} payload={props.payload} onChange={setHover} />} cursor={{ stroke: 'rgba(255,255,255,0.4)' }} />
                <Area
                  type="monotone"
                  dataKey="shown"
                  baseValue={ticks[0]}
                  stroke="rgb(var(--accent-400))"
                  strokeWidth={2}
                  fill="url(#patrimoineGradient)"
                  activeDot={{ r: 5, fill: 'rgb(var(--accent-400))', stroke: 'none' }}
                  isAnimationActive={false}
                />
                {hover == null && (
                  <ReferenceDot
                    x={last.time} y={last.shown} r={5} ifOverflow="visible"
                    fill="rgb(var(--accent-400))" stroke="rgb(var(--accent-400))" strokeOpacity={0.25} strokeWidth={10}
                  />
                )}
              </AreaChart>
            </ResponsiveContainer>
          </div>
        ) : null}
      </div>
    </section>
  );
}
