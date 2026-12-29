import { useState } from 'react';
import { AlertTriangle, History } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { footer } from '../../lib/insights/format';
import type { Generation } from '../../lib/insights/types';

interface Props {
  shown: Generation;
  generations: Generation[];
  onSelect: (id: number) => void;
  onNavigate: (path: string) => void;
}

/** What stays behind a click: data warnings and past generations. */
export default function InsightExtras({ shown, generations, onSelect, onNavigate }: Props) {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState<'warnings' | 'history' | null>(null);
  const { stale_accounts, unmatched_bookings } = shown.figures.warnings;
  const warnings = [
    { count: stale_accounts, textKey: 'ai_insights_stale', path: '/accounts' },
    { count: unmatched_bookings, textKey: 'ai_insights_unmatched', path: '/assets' },
  ].filter((w) => w.count > 0);
  const toggle = (panel: 'warnings' | 'history') => setOpen(open === panel ? null : panel);

  if (!warnings.length && generations.length < 2) return null;

  return (
    <div className="mt-3">
      <div className="flex flex-wrap gap-2">
        {warnings.length > 0 && (
          <button onClick={() => toggle('warnings')} aria-expanded={open === 'warnings'} className="pill text-amber-300">
            <AlertTriangle size={14} />{t('ai_insights_warnings', { count: warnings.length })}
          </button>
        )}
        {generations.length > 1 && (
          <button onClick={() => toggle('history')} aria-expanded={open === 'history'} className="pill text-muted">
            <History size={14} />{t('ai_insights_history')}
          </button>
        )}
      </div>
      {open === 'warnings' && (
        <div className="card mt-2 p-4 space-y-1 text-sm">
          {warnings.map((w) => (
            <button key={w.textKey} onClick={() => onNavigate(w.path)} className="block min-h-[36px] text-left hover:underline">
              {t(w.textKey, { count: w.count })}
            </button>
          ))}
        </div>
      )}
      {open === 'history' && (
        <ul className="card mt-2 p-2">
          {generations.map((g) => (
            <li key={g.id}>
              <button
                onClick={() => onSelect(g.id)} aria-current={g.id === shown.id}
                className={`w-full min-h-[44px] px-3 py-2 rounded-lg text-left text-xs hover:bg-white/5 ${g.id === shown.id ? 'text-accent-400' : 'text-muted'}`}
              >
                {footer(g, i18n.language, t)}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
