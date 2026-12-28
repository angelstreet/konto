import { useMemo, useState } from 'react';
import { PieChart, Pie, Cell, ResponsiveContainer, Tooltip } from 'recharts';
import { Building2, Car, ChevronDown, CircleDashed, CreditCard, Gem, Bitcoin, Home, Landmark, List, PiggyBank, PieChart as PieIcon, TrendingUp, type LucideIcon } from 'lucide-react';
import {
  buildPatrimoineRows, groupRows, withOtherBucket, sliceColor, sliceType, DEFAULT_COLOR, TYPE_COLORS,
  type GroupBy, type PatrimoineRow, type Side, type BuildOptions,
} from '../lib/patrimoineRows';
import SegmentedIcons from './SegmentedIcons';

const TYPE_ICONS: Record<string, LucideIcon> = {
  checking: Landmark, savings: PiggyBank, investment: TrendingUp, crypto: Bitcoin, loan: CreditCard,
  real_estate: Home, vehicle: Car, valuable: Gem, institution: Building2,
};

const VIEWS = [
  { id: 'list', label: 'Liste', icon: List },
  { id: 'donut', label: 'Graphique', icon: PieIcon },
] as const;

const MAX_SLICES = 10;

const GROUP_OPTIONS: { id: GroupBy; label: string }[] = [
  { id: 'asset', label: 'Par actif' },
  { id: 'type', label: 'Par type' },
  { id: 'institution', label: 'Par établissement' },
];

interface Props extends BuildOptions {
  formatCurrency: (n: number, from?: string) => string;
  hideAmounts: boolean;
}

/**
 * Donut + ranked breakdown of every holding, with Actifs / Passifs tabs and a
 * grouping selector. Sits below the daily quote on the Synthèse page.
 */
export default function PatrimoineBreakdown({
  accountsByType, assets, showNet, hideCrypto, formatCurrency, hideAmounts,
}: Props) {
  const [side, setSide] = useState<Side>('actif');
  const [groupBy, setGroupBy] = useState<GroupBy>('asset');
  const [view, setView] = useState<'donut' | 'list'>('list');
  // Phones have room for one figure per row: the amount or the share.
  const [showShare, setShowShare] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  const allRows = useMemo(
    () => buildPatrimoineRows({ accountsByType, assets, showNet, hideCrypto }),
    [accountsByType, assets, showNet, hideCrypto],
  );

  const rows = useMemo(() => allRows.filter(r => r.side === side && r.value > 0), [allRows, side]);
  const slices = useMemo(() => withOtherBucket(groupRows(rows, groupBy), MAX_SLICES), [rows, groupBy]);
  const total = useMemo(() => slices.reduce((s, x) => s + x.value, 0), [slices]);

  const fc = (n: number) =>
    hideAmounts ? <span className="amount-masked">{formatCurrency(n)}</span> : formatCurrency(n);

  const hasPassif = allRows.some(r => r.side === 'passif' && r.value > 0);
  const groupLabel = GROUP_OPTIONS.find(o => o.id === groupBy)?.label ?? 'Par actif';

  return (
    <div className="card px-4 pb-3 sm:px-7">
      {/* Tabs + controls */}
      <div className="sm:flex items-center justify-between gap-3 sm:border-b border-border min-h-[56px]">
        <div className="flex gap-6 max-sm:border-b border-border">
          {(['actif', 'passif'] as Side[]).map(s => {
            const active = side === s;
            const disabled = s === 'passif' && !hasPassif;
            return (
              <button
                key={s}
                onClick={() => setSide(s)}
                disabled={disabled}
                className={`relative h-14 text-base font-medium transition-colors ${
                  active ? 'text-accent-400' : disabled ? 'text-muted/40 cursor-not-allowed' : 'text-muted hover:text-foreground'
                }`}
              >
                {s === 'actif' ? 'Actifs' : 'Passifs'}
                {active && <span className="absolute left-0 right-0 -bottom-px h-0.5 bg-accent-400 rounded-full" />}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 max-sm:pt-3">
          {/* Grouping selector */}
          <div className="relative min-w-0 max-sm:mr-auto">
            <button
              onClick={() => setMenuOpen(v => !v)}
              className="pill max-w-full max-sm:px-3"
            >
              <span className="truncate">{groupLabel}</span>
              <ChevronDown size={14} className={menuOpen ? 'rotate-180 transition-transform' : 'transition-transform'} />
            </button>
            {menuOpen && (
              <>
                <div className="fixed inset-0 z-10" onClick={() => setMenuOpen(false)} />
                <div className="absolute left-0 sm:left-auto sm:right-0 mt-1 z-20 min-w-[170px] bg-surface border border-border rounded-lg shadow-xl overflow-hidden">
                  {GROUP_OPTIONS.map(o => (
                    <button
                      key={o.id}
                      onClick={() => { setGroupBy(o.id); setMenuOpen(false); }}
                      className={`block w-full text-left px-3 py-2 text-xs transition-colors ${
                        groupBy === o.id ? 'text-accent-400 bg-accent-500/10' : 'text-muted hover:text-foreground hover:bg-surface-hover'
                      }`}
                    >
                      {o.label}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>

          {slices.length > 0 && (
            <button
              onClick={() => setShowShare(v => !v)}
              aria-pressed={showShare}
              title="Montant / part"
              className="sm:hidden h-[38px] px-1 text-xs text-muted whitespace-nowrap flex-shrink-0"
            >
              Comparer · {showShare ? '%' : '€'}
            </button>
          )}
          <SegmentedIcons options={VIEWS} value={view} onChange={setView} />
        </div>
      </div>

      {slices.length === 0 ? (
        <p className="text-xs text-muted text-center py-10">Aucune donnée disponible</p>
      ) : (
        <>
          <div className={`flex flex-col ${view === 'donut' ? 'lg:flex-row' : ''} items-center gap-6`}>
            {view === 'donut' && (
              <div className="relative flex-shrink-0" style={{ width: 220, height: 220 }}>
                <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 1, height: 1 }}>
                  <PieChart>
                    <Pie
                      data={slices}
                      cx="50%"
                      cy="50%"
                      innerRadius={74}
                      outerRadius={105}
                      dataKey="value"
                      nameKey="label"
                      paddingAngle={2}
                      stroke="none"
                      isAnimationActive={false}
                    >
                      {slices.map((s, i) => (
                        <Cell key={s.key} fill={sliceColor(s.colorKey, i)} />
                      ))}
                    </Pie>
                    <Tooltip
                      formatter={(value: any, name: any) => [
                        hideAmounts ? '••••' : formatCurrency(value as number),
                        name,
                      ]}
                      contentStyle={{ backgroundColor: '#1a1a1a', border: '1px solid #333', borderRadius: 8, fontSize: 12, color: '#e5e5e5' }}
                    />
                  </PieChart>
                </ResponsiveContainer>
                <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                  <span className="num text-lg font-medium">{fc(total)}</span>
                  <span className="text-xs text-muted">Total</span>
                </div>
              </div>
            )}

            {/* Ranked list */}
            <div className="flex-1 w-full min-w-0">
              {slices.map((s, i) => {
                const pct = total > 0 ? (s.value / total) * 100 : 0;
                const type = groupBy === 'institution' ? 'institution' : sliceType(s);
                const Icon = TYPE_ICONS[type] || CircleDashed;
                // Beside the donut a row wears its slice's colour, otherwise its type's.
                const color = view === 'donut' ? sliceColor(s.colorKey, i) : TYPE_COLORS[type] || DEFAULT_COLOR;
                return (
                  <div key={s.key} className="flex items-center gap-3 sm:gap-[18px] h-[58px] text-sm border-b border-white/5 last:border-0">
                    <span className="icon-tile w-9 h-9" style={{ color }}>
                      <Icon size={17} strokeWidth={1.6} aria-hidden />
                    </span>
                    <span className="truncate font-medium flex-1 min-w-0" title={s.label}>{s.label}</span>
                    <div className="hidden sm:block flex-1 h-3 min-w-0" style={{ background: ticked('rgba(255,255,255,0.09)') }}>
                      <div className="h-full" style={{ width: `${Math.max(pct, 0.6)}%`, background: ticked(color) }} />
                    </div>
                    <span className={`num text-right text-muted w-[72px] ${showShare ? '' : 'max-sm:hidden'}`}>
                      {pct.toFixed(2).replace('.', ',')} %
                    </span>
                    <span className={`num text-right font-medium text-[15px] min-w-[96px] ${showShare ? 'max-sm:hidden' : ''}`}>{fc(s.value)}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

const ticked = (color: string) => `repeating-linear-gradient(90deg, ${color} 0 2px, transparent 2px 5px)`;

export type { PatrimoineRow };
