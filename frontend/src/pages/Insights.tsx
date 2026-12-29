import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { useAmountVisibility } from '../AmountVisibilityContext';
import { useAssistant } from '../AssistantContext';
import { useFilter } from '../FilterContext';
import InsightControls from '../components/insights/InsightControls';
import InsightExtras from '../components/insights/InsightExtras';
import InsightLineRow from '../components/insights/InsightLineRow';
import NoKeyNotice from '../components/insights/NoKeyNotice';
import { useInsights } from '../hooks/useInsights';
import type { SourceLink } from '../lib/insights/constants';
import { footer, recentMonths, sourceUrl } from '../lib/insights/format';

export default function Insights() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { hideAmounts } = useAmountVisibility();
  const { scope } = useFilter();
  const { settings, reloadSettings } = useAssistant();
  const [month, setMonth] = useState(() => recentMonths()[0]);
  const { generations, shown, select, generate, generating, dismiss, error } = useInsights(scope, month);

  useEffect(() => { if (!settings) void reloadSettings(); }, [settings, reloadSettings]);

  const ready = !!settings?.demo || (!!settings?.configured && !!settings.model);
  // The scope is the app's own, so the linked pages show the same one.
  const open = (link: SourceLink) => navigate(sourceUrl(link, shown?.month ?? month));

  return (
    <div className="max-w-[45rem] mx-auto pb-6">
      <h1 className="text-xl font-semibold">{t('nav_insights')}</h1>
      <p className="text-sm text-muted mb-5">{t('ai_insights_subtitle')}</p>

      <InsightControls month={month} onMonth={setMonth} onGenerate={ready ? generate : undefined} generating={generating} />

      {settings && !ready && <NoKeyNotice noModel={!!settings.configured} />}
      {error && <p role="alert" className="text-sm text-red-400 mt-4">{t(error === 'load' ? 'ai_insights_error_load' : 'ai_insights_error')}</p>}

      {shown && (
        <section aria-live="polite" className="mt-6">
          <div className="card px-5">
            <ul>
              {shown.lines.map((line) => (
                <InsightLineRow key={`${shown.id}-${line.id}`} line={line} generation={shown} hidden={hideAmounts} onOpen={open} onDismiss={dismiss} />
              ))}
            </ul>
          </div>
          <p className="text-xs text-muted mt-3">{footer(shown, i18n.language, t)}</p>
          {shown.fallback_reason && shown.fallback_reason !== 'no_data' && (
            <p className="text-xs text-muted">{t('ai_insights_fallback')}</p>
          )}
          <InsightExtras shown={shown} generations={generations} onSelect={select} onNavigate={navigate} />
        </section>
      )}
    </div>
  );
}
