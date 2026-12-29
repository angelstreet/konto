import { ChevronDown, Loader2, Sparkles } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import ScopeSelect from '../ScopeSelect';
import { monthName, recentMonths, recentYears } from '../../lib/insights/format';

interface Props {
  /** YYYY-MM, or YYYY for a whole year. */
  month: string;
  onMonth: (month: string) => void;
  onGenerate?: () => void;
  generating: boolean;
}

export default function InsightControls({ month, onMonth, onGenerate, generating }: Props) {
  const { t, i18n } = useTranslation();

  return (
    <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-2">
      <div className="flex gap-2">
        <ScopeSelect />
        <div className="relative">
          <select
            aria-label={t('ai_insights_period')} value={month} onChange={(e) => onMonth(e.target.value)}
            className="pill appearance-none bg-transparent pr-9 text-white cursor-pointer focus:outline-none focus:border-accent-500"
          >
            <optgroup label={t('ai_insights_months')}>
              {recentMonths().map((m) => <option key={m} value={m}>{monthName(m, i18n.language)}</option>)}
            </optgroup>
            <optgroup label={t('ai_insights_years')}>
              {recentYears().map((y) => <option key={y} value={y}>{y}</option>)}
            </optgroup>
          </select>
          <ChevronDown size={16} className="absolute right-3.5 top-1/2 -translate-y-1/2 text-muted pointer-events-none" aria-hidden />
        </div>
      </div>
      {onGenerate && (
        <button
          onClick={onGenerate} disabled={generating}
          className="h-11 px-6 flex items-center justify-center gap-2 rounded-full bg-accent-500 text-black text-sm font-semibold disabled:opacity-60 sm:ml-auto"
        >
          {generating ? <Loader2 size={16} className="animate-spin" /> : <Sparkles size={16} />}
          {t(generating ? 'ai_insights_generating' : 'ai_insights_generate')}
        </button>
      )}
    </div>
  );
}
