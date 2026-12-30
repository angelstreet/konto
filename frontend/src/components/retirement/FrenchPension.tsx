import { useState } from 'react';
import { CalendarDays, ShieldCheck, Table2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAmountVisibility } from '../../AmountVisibilityContext';
import type { FrenchStatement } from '../../lib/pension';
import { Card, Grid, Line, Private, Section, useFormats } from './parts';

function Ring({ percent }: { percent: number }) {
  const { hideAmounts } = useAmountVisibility();
  const length = 2 * Math.PI * 38;
  return (
    <div className="relative w-[84px] h-[84px] grid place-items-center flex-shrink-0">
      <svg viewBox="0 0 84 84" className="absolute inset-0 -rotate-90" fill="none" strokeWidth="6" aria-hidden>
        <circle cx="42" cy="42" r="38" className="stroke-surface-hover" />
        {!hideAmounts && <circle cx="42" cy="42" r="38" className="stroke-accent-400" strokeLinecap="round" strokeDasharray={`${length * Math.min(1, percent / 100)} ${length}`} />}
      </svg>
      <strong className="font-semibold tabular-nums text-accent-400"><Private>{Math.round(percent)}%</Private></strong>
    </div>
  );
}

export function FrenchSummary({ statement }: { statement: FrenchStatement }) {
  const { t } = useTranslation();
  const f = useFormats();
  const { hideAmounts } = useAmountVisibility();
  const { years } = statement;
  const [picked, setPicked] = useState<number | null>(null);
  const year = years.find(y => y.year === picked) ?? years[years.length - 1];
  return (
    <div className="grid md:grid-cols-2 gap-3">
      <Card icon={ShieldCheck} title={t('retirement_rights')} aside={f.date(statement.effectiveOn)}>
        <div className="flex items-center justify-center gap-5 py-3">
          <Ring percent={statement.quartersRecorded / statement.quartersRequired * 100} />
          <div>
            <p className="text-2xl font-semibold tabular-nums whitespace-nowrap">
              <Private>{statement.quartersRecorded}</Private><span className="text-lg text-muted"> / {statement.quartersRequired}</span>
            </p>
            <p className="text-[13px] text-muted">{t('retirement_quarters_recorded')}</p>
          </div>
        </div>
        {Object.keys(statement.points).length > 0 && (
          <div className="border-t border-border pt-2">
            {Object.entries(statement.points).map(([scheme, points]) => (
              <Line key={scheme} label={scheme} value={<Private>{f.plain(points)} pts</Private>} />
            ))}
          </div>
        )}
      </Card>
      {year && (
        <Card icon={CalendarDays} title={t('retirement_career')} aside={`${years[0].year}–${years[years.length - 1].year}`}>
          <div role="group" aria-label={t('retirement_quarters_by_year')} className="flex gap-1 mt-4">
            {years.map(y => (
              <button key={y.year} type="button" aria-pressed={y === year} onClick={() => setPicked(y.year)}
                title={String(y.year)} aria-label={hideAmounts ? String(y.year) : `${y.year}, ${y.quarters}/4`}
                className={`flex-1 min-w-0 grid gap-1 text-[11px] tabular-nums ${y === year ? 'text-accent-400 font-semibold' : 'text-muted'}`}>
                <span className="grid gap-1 h-[68px]">
                  {[4, 3, 2, 1].map(n => (
                    <i key={n} className={`rounded ${hideAmounts || n > y.quarters ? 'bg-surface-hover' : y === year ? 'bg-accent-400' : 'bg-accent-400/50'}`} />
                  ))}
                </span>
                {String(y.year).slice(-2)}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 mt-3 text-[13px] tabular-nums">
            <span className="text-muted">{year.year} · <Private>{year.quarters}/4</Private> {t('retirement_quarters').toLowerCase()}</span>
            {Object.entries(year.points).map(([scheme, points]) => (
              <strong key={scheme} className="font-semibold"><Private>{scheme} · {f.plain(points)} pts</Private></strong>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}

export function FrenchDetails({ statement }: { statement: FrenchStatement }) {
  const { t } = useTranslation();
  const f = useFormats();
  const schemes = Object.keys(statement.points);
  if (!statement.years.length) return null;
  const cell = (n: number | undefined) => (n ? <Private>{f.plain(n)}</Private> : '–');
  return (
    <Section id="years" icon={Table2} title={t('retirement_all_years')} value={t('retirement_years', { count: statement.years.length })}>
      <Grid label={t('retirement_all_years')} head={[t('retirement_year'), t('retirement_quarters'), ...schemes]} rows={[
        ...statement.years.map(y => ({ cells: [y.year, cell(y.quarters), ...schemes.map(s => cell(y.points[s]))] })),
        { strong: true, cells: [t('retirement_total'), cell(statement.quartersRecorded), ...schemes.map(s => cell(statement.points[s]))] },
      ]} />
    </Section>
  );
}
