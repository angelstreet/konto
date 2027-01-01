import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { PieChart, Pie, Cell, ResponsiveContainer } from 'recharts';
import { ChevronDown, LayoutDashboard, PieChart as PieIcon, type LucideIcon } from 'lucide-react';
import { usePreferences } from '../PreferencesContext';
import { DEFAULT_COLOR, TYPE_COLORS, TYPE_LABELS } from '../lib/patrimoineRows';
import { HOLDING_ICONS } from '../lib/icons';
import { treemapTiles, type Slice, type Tile } from '../lib/treemap';
import { useIsPhone } from '../lib/useIsPhone';
import SegmentedIcons from './SegmentedIcons';

const VIEWS = [
  { id: 'donut', label: 'Donut', icon: PieIcon },
  { id: 'treemap', label: 'Treemap', icon: LayoutDashboard },
] as const;

const percent = (share: number) => `${(share * 100).toFixed(1).replace('.', ',')} %`;

/** Large holdings as named columns, small ones stacked in a last column with an icon where it fits. */
function TreemapTiles({ slices, onSelect }: { slices: Slice[]; onSelect: (key: string) => void }) {
  const { columns, stack, stackShare } = treemapTiles(slices);
  const tile = ({ key, share }: Tile, content: ReactNode, flexGrow: number) => (
    <div
      key={key}
      title={`${TYPE_LABELS[key] || key} · ${percent(share)}`}
      onMouseEnter={() => onSelect(key)}
      onClick={() => onSelect(key)}
      className="basis-0 min-w-0 min-h-0 overflow-hidden rounded-lg text-[#17161a]"
      style={{ flexGrow, backgroundColor: TYPE_COLORS[key] || DEFAULT_COLOR }}
    >
      {content}
    </div>
  );
  return (
    <div className="flex gap-[3px] h-full">
      {columns.map(c => tile(c, (
        <div className="px-2.5 py-2 text-[13px] leading-[17px] font-medium">
          <p className="truncate">{TYPE_LABELS[c.key] || c.key}</p>
          <p>{Math.round(c.share * 100)} %</p>
        </div>
      ), c.share * 100))}
      {stack.length > 0 && (
        <div className="basis-0 min-w-[6px] flex flex-col gap-[3px]" style={{ flexGrow: stackShare * 100 }}>
          {stack.map(s => {
            const Icon = (HOLDING_ICONS as Record<string, LucideIcon>)[s.key] || HOLDING_ICONS.other;
            const fits = stackShare >= 0.1 && s.share / stackShare >= 0.2;
            return tile(s, fits && (
              <div className={`h-full flex items-center gap-1.5 text-[13px] font-medium ${stackShare >= 0.4 ? 'px-2.5' : 'justify-center'}`}>
                <Icon size={18} aria-hidden className="flex-shrink-0" />
                {stackShare >= 0.4 && <span className="truncate">{TYPE_LABELS[s.key] || s.key}</span>}
              </div>
            ), (s.share / stackShare) * 100);
          })}
        </div>
      )}
    </div>
  );
}

interface Props {
  data: { key: string; value: number }[];
  total: number;
  /** Negative loan total, listed under the assets it is deducted from; 0 in gross mode. */
  loans: number;
  hideAmounts: boolean;
}

export default function DistributionDonut({ data, total, loans, hideAmounts }: Props) {
  const { formatCurrencyRounded: formatCurrency } = usePreferences();
  const { t } = useTranslation();
  const isPhone = useIsPhone();
  const [view, setView] = useState<'donut' | 'treemap'>(isPhone ? 'treemap' : 'donut');
  // Phones only: the list starts closed.
  const [listOpen, setListOpen] = useState(false);
  const [active, setActive] = useState<string | null>(null);
  const slices = data.filter(d => d.value > 0);
  if (slices.length === 0) return null;
  const sum = slices.reduce((s, x) => s + x.value, 0);
  const mask = hideAmounts ? 'amount-masked' : '';
  const focus = slices.find(s => s.key === active);

  return (
    <section className="card px-4 py-3 sm:px-6 sm:py-5 flex flex-col min-w-0">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-[17px] font-medium">Répartition</h2>
        <SegmentedIcons options={VIEWS} value={view} onChange={setView} />
      </div>

      <div className="flex-1 flex flex-wrap items-center content-center justify-center gap-x-4 sm:mt-2">
      <div className={`relative ${view === 'donut' ? 'w-[140px] h-[140px] mt-1 sm:w-[196px] sm:h-[196px] sm:my-3' : 'w-full h-[120px] mt-2.5 mb-1 sm:h-[196px] sm:my-3'}`} onMouseLeave={() => setActive(null)}>
        {view === 'treemap' ? <TreemapTiles slices={slices} onSelect={setActive} /> : (
          <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 1, height: 1 }}>
              <PieChart>
                <Pie
                  data={slices}
                  cx="50%"
                  cy="50%"
                  startAngle={90}
                  endAngle={-270}
                  innerRadius={isPhone ? 56 : 76}
                  outerRadius={isPhone ? 68 : 92}
                  paddingAngle={slices.length > 1 ? 2 : 0}
                  dataKey="value"
                  nameKey="key"
                  stroke="none"
                  isAnimationActive={false}
                  onMouseEnter={(_, i) => setActive(slices[i]?.key ?? null)}
                >
                  {slices.map(s => (
                    <Cell key={s.key} fill={TYPE_COLORS[s.key] || DEFAULT_COLOR} fillOpacity={focus && focus.key !== s.key ? 0.25 : 1} />
                  ))}
                </Pie>
              </PieChart>
          </ResponsiveContainer>
        )}
        {view === 'donut' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
            <span className={`num text-[15px] sm:text-lg font-medium ${mask}`}>{formatCurrency(focus ? focus.value : total)}</span>
            <span className="text-xs sm:text-[13px] text-muted">{focus ? TYPE_LABELS[focus.key] || focus.key : 'Total'}</span>
          </div>
        )}
      </div>

      {/* Closed, the row names the tile that was tapped. */}
      <button
        type="button"
        onClick={() => setListOpen(!listOpen)}
        aria-expanded={listOpen}
        className="sm:hidden w-full h-11 flex items-center gap-2 text-[13px] whitespace-nowrap"
      >
        {focus && !listOpen ? (
          <>
            <span className="w-[9px] h-[9px] rounded-full flex-shrink-0" style={{ backgroundColor: TYPE_COLORS[focus.key] || DEFAULT_COLOR }} />
            <span className="truncate">{TYPE_LABELS[focus.key] || focus.key}</span>
            <span className="num text-muted ml-auto">{percent(focus.value / sum)}</span>
            <span className={`num font-medium ${mask}`}>{formatCurrency(focus.value)}</span>
          </>
        ) : (
          <span className="text-muted mr-auto">{t('details')}</span>
        )}
        <ChevronDown size={16} aria-hidden className={`flex-shrink-0 text-muted transition-transform ${listOpen ? 'rotate-180' : ''}`} />
      </button>

      <ul className={`flex-1 min-w-[240px] ${listOpen ? '' : 'hidden sm:block'}`} onMouseLeave={() => setActive(null)}>
        {slices.map(s => (
          <li
            key={s.key}
            onMouseEnter={() => setActive(s.key)}
            className={`flex items-center gap-2 h-7 sm:h-[33px] px-2 -mx-2 rounded-lg text-[13px] whitespace-nowrap ${active === s.key ? 'bg-white/5' : ''}`}
          >
            <span className="w-[9px] h-[9px] rounded-full flex-shrink-0" style={{ backgroundColor: TYPE_COLORS[s.key] || DEFAULT_COLOR }} />
            <span className="flex-1 truncate">{TYPE_LABELS[s.key] || s.key}</span>
            <span className="num text-muted">{percent(s.value / sum)}</span>
            <span className={`num font-medium text-right min-w-[76px] ${mask}`}>{formatCurrency(s.value)}</span>
          </li>
        ))}
        {loans < 0 && (
          <li className="flex items-center gap-2 h-7 sm:h-[33px] text-[13px] whitespace-nowrap">
            <span className="w-[9px] h-[9px] rounded-full flex-shrink-0" style={{ backgroundColor: TYPE_COLORS.loan }} />
            <span className="flex-1 truncate">{TYPE_LABELS.loan}</span>
            <span className={`num font-medium text-right ${mask}`} style={{ color: TYPE_COLORS.loan }}>{formatCurrency(loans)}</span>
          </li>
        )}
      </ul>
      </div>
    </section>
  );
}
