import { useState } from 'react';
import { PieChart, Pie, Cell, ResponsiveContainer, Tooltip, Treemap } from 'recharts';
import { LayoutDashboard, PieChart as PieIcon } from 'lucide-react';
import { usePreferences } from '../PreferencesContext';
import { DEFAULT_COLOR, TYPE_COLORS, TYPE_LABELS } from '../lib/patrimoineRows';
import SegmentedIcons from './SegmentedIcons';

const VIEWS = [
  { id: 'donut', label: 'Donut', icon: PieIcon },
  { id: 'treemap', label: 'Treemap', icon: LayoutDashboard },
] as const;

function TreemapCell({ depth, x, y, width, height, name }: any) {
  if (depth === 0) return <g />; // the root covers the whole area
  const label = TYPE_LABELS[name] || name || '';
  return (
    <g>
      <rect x={x + 2} y={y + 2} width={Math.max(width - 4, 0)} height={Math.max(height - 4, 0)} rx={8} fill={TYPE_COLORS[name] || DEFAULT_COLOR} />
      {width > label.length * 7.5 + 20 && height > 32 && (
        <text x={x + 14} y={y + 24} fill="#17161a" stroke="none" fontSize={13} fontWeight={500}>{label}</text>
      )}
    </g>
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
  const [view, setView] = useState<'donut' | 'treemap'>('donut');
  const [active, setActive] = useState<string | null>(null);
  const slices = data.filter(d => d.value > 0);
  if (slices.length === 0) return null;
  const sum = slices.reduce((s, x) => s + x.value, 0);
  const mask = hideAmounts ? 'amount-masked' : '';
  const focus = slices.find(s => s.key === active);

  return (
    <section className="card px-5 py-5 sm:px-6 flex flex-col min-w-0">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-[17px] font-medium">Répartition</h2>
        <SegmentedIcons options={VIEWS} value={view} onChange={setView} />
      </div>

      <div className="flex-1 flex flex-wrap items-center content-center justify-center gap-x-4 mt-2">
      <div className={`h-[196px] my-3 relative ${view === 'donut' ? 'w-[196px]' : 'w-full'}`} onMouseLeave={() => setActive(null)}>
        <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 1, height: 1 }}>
          {view === 'donut' ? (
            <PieChart>
              <Pie
                data={slices}
                cx="50%"
                cy="50%"
                startAngle={90}
                endAngle={-270}
                innerRadius={76}
                outerRadius={92}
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
          ) : (
            <Treemap
              data={slices.map(s => ({ name: s.key, size: s.value }))}
              dataKey="size"
              aspectRatio={4 / 3}
              isAnimationActive={false}
              content={<TreemapCell />}
            >
              <Tooltip
                formatter={(value: any, name: any) => [hideAmounts ? '••••' : formatCurrency(value as number), TYPE_LABELS[name as string] || name]}
                contentStyle={{ backgroundColor: '#1c1c1f', border: '1px solid #333', borderRadius: 8, fontSize: 12, color: '#e5e5e5' }}
              />
            </Treemap>
          )}
        </ResponsiveContainer>
        {view === 'donut' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
            <span className={`num text-lg font-medium ${mask}`}>{formatCurrency(focus ? focus.value : total)}</span>
            <span className="text-[13px] text-muted">{focus ? TYPE_LABELS[focus.key] || focus.key : 'Total'}</span>
          </div>
        )}
      </div>

      <ul className="flex-1 min-w-[240px]" onMouseLeave={() => setActive(null)}>
        {slices.map(s => (
          <li
            key={s.key}
            onMouseEnter={() => setActive(s.key)}
            className={`flex items-center gap-2 h-[33px] px-2 -mx-2 rounded-lg text-[13px] whitespace-nowrap ${active === s.key ? 'bg-white/5' : ''}`}
          >
            <span className="w-[9px] h-[9px] rounded-full flex-shrink-0" style={{ backgroundColor: TYPE_COLORS[s.key] || DEFAULT_COLOR }} />
            <span className="flex-1 truncate">{TYPE_LABELS[s.key] || s.key}</span>
            <span className="num text-muted">{((s.value / sum) * 100).toFixed(1).replace('.', ',')} %</span>
            <span className={`num font-medium text-right min-w-[76px] ${mask}`}>{formatCurrency(s.value)}</span>
          </li>
        ))}
        {loans < 0 && (
          <li className="flex items-center gap-2 h-[33px] text-[13px] whitespace-nowrap">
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
