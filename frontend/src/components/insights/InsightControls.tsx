import { ChevronDown, Loader2, Sparkles } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { SCOPE_OPTIONS } from '../../lib/insights/constants';
import { monthName, recentMonths } from '../../lib/insights/format';
import type { InsightScope } from '../../lib/insights/types';

interface Props {
  scope: InsightScope;
  month: string;
  onScope: (scope: InsightScope) => void;
  onMonth: (month: string) => void;
  onGenerate?: () => void;
  generating: boolean;
}

const SELECT = 'pill appearance-none bg-transparent w-full !h-11 pr-9 text-white cursor-pointer focus:outline-none focus:border-accent-500';

export default function InsightControls({ scope, month, onScope, onMonth, onGenerate, generating }: Props) {
  const { t, i18n } = useTranslation();
  const select = (label: string, value: string, onChange: (v: string) => void, options: [string, string][]) => (
    <label className="relative block flex-1 sm:flex-none">
      <span className="sr-only">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} className={SELECT}>
        {options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
      </select>
      <ChevronDown size={16} className="absolute right-3.5 top-1/2 -translate-y-1/2 text-muted pointer-events-none" aria-hidden />
    </label>
  );

  return (
    <div className="flex flex-col sm:flex-row gap-2">
      <div className="flex gap-2">
        {select(t('scope_label'), scope, (v) => onScope(v as InsightScope), SCOPE_OPTIONS.map((o) => [o.value, t(o.labelKey)]))}
        {select(t('ai_insights_month'), month, onMonth, recentMonths().map((m) => [m, monthName(m, i18n.language)]))}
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
