import { API } from '../config';
import { useState, useEffect, useMemo, useRef } from 'react';
import { useAuth } from '@clerk/clerk-react';
import { AreaChart, Area, CartesianGrid, ReferenceDot, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts';
import { ChevronDown, TrendingDown, TrendingUp } from 'lucide-react';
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
  showNet: boolean;
  hideAmounts: boolean;
  /** Phones: the net worth card, with a small curve that opens the full chart. */
  compact?: boolean;
}

/** The curve without axes, beside the amount. */
function Sparkline({ data }: { data: { time: number; shown: number }[] }) {
  const W = 96, H = 44, PAD = 4;
  const values = data.map(d => d.shown);
  const min = Math.min(...values);
  const span = Math.max(...values) - min;
  const start = data[0].time;
  const duration = data[data.length - 1].time - start || 1;
  const points = data.map(d => [
    PAD + ((d.time - start) / duration) * (W - 2 * PAD),
    span === 0 ? H / 2 : PAD + (1 - (d.shown - min) / span) * (H - 2 * PAD),
  ]);
  const line = points.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const [endX, endY] = points[points.length - 1];
  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="flex-shrink-0 text-accent-400" aria-hidden>
      <polygon points={`${PAD},${H} ${line} ${endX},${H}`} fill="currentColor" fillOpacity={0.13} />
      <polyline points={line} fill="none" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" />
      <circle cx={endX} cy={endY} r={3} fill="currentColor" />
    </svg>
  );
}

export default function PatrimoineChart({ total, range, showNet, hideAmounts, compact = false }: Props) {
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
  const [open, setOpen] = useState(false);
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

  const day = formatDay(point.time, { day: 'numeric', month: 'long', year: 'numeric' });
  const changeLine = hasCurve && (
    <>
      <span className={`num ${compact ? 'text-sm' : 'text-[15px]'} ${change < 0 ? 'text-red-400' : 'text-green-400'} ${mask}`}>
        {change > 0 ? '+' : ''}{formatCurrency(change)}
      </span>
      <span className={`num inline-flex items-center rounded-full font-medium ${compact ? 'gap-1 h-[22px] px-2 text-xs' : 'gap-1.5 h-[26px] px-2.5 text-[13px]'} ${
        change < 0 ? 'bg-red-400/10 text-red-400' : 'bg-green-400/10 text-green-400'
      }`}>
        <Trend size={14} aria-hidden />
        <span className={mask}>{Math.abs(changePct).toFixed(1).replace('.', ',')} %</span>
      </span>
      {/* History can be shorter than the chosen range. */}
      <span className={`${compact ? 'text-[11px]' : 'text-xs'} text-muted truncate`}>
        {t('chart_since', { date: formatDay(data[0].time, { day: 'numeric', month: 'short', year: data[0].date.slice(0, 4) === last.date.slice(0, 4) ? undefined : '2-digit' }) })}
      </span>
    </>
  );
  const plot = !history ? (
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
  ) : null;

  if (compact) {
    // Nothing to open when the history has no earlier day.
    const canOpen = !history || hasCurve;
    return (
      <section className="card mb-2 min-w-0">
        <button type="button" onClick={() => { setOpen(!open); setHover(null); }} disabled={!canOpen} aria-expanded={canOpen ? open : undefined} className="w-full px-4 py-3 text-left">
          <span className="flex items-center justify-between gap-3">
            <span className="min-w-0">
              <span className="block text-xs text-muted">{hover != null ? day : showNet ? t('net_worth') : t('gross_worth')}</span>
              <span className={`num block text-[26px] leading-8 font-medium tracking-tight ${mask}`}>{formatCurrency(point.value)}</span>
            </span>
            {hasCurve && !open && <Sparkline data={data} />}
          </span>
          <span className="flex items-center gap-1.5 h-6 mt-1">
            {changeLine}
            {canOpen && <ChevronDown size={16} aria-hidden className={`ml-auto flex-shrink-0 text-muted transition-transform ${open ? 'rotate-180' : ''}`} />}
          </span>
        </button>
        {open && canOpen && <div className="h-44 mx-4 mb-3 relative">{plot}</div>}
      </section>
    );
  }

  return (
    <section className="card p-5 flex flex-col min-w-0">
      <p className="text-sm text-muted">{day}</p>
      <p className={`num text-2xl font-medium tracking-tight mt-0.5 ${mask}`}>{formatCurrency(point.value)}</p>
      <div className="h-7 mt-2 flex items-center gap-2.5">{changeLine}</div>
      <div className="flex-1 min-h-[220px] mt-4 relative">{plot}</div>
    </section>
  );
}
