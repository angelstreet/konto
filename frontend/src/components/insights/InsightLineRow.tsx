import { useState } from 'react';
import { ArrowRight, ChevronDown } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { SOURCES, type SourceLink } from '../../lib/insights/constants';
import { fillLine, shortDate } from '../../lib/insights/format';
import type { Generation, InsightLine } from '../../lib/insights/types';
import UnusualList from './UnusualList';

interface Props {
  line: InsightLine;
  generation: Generation;
  hidden: boolean;
  onOpen: (link: SourceLink) => void;
  onDismiss: (transactionId: number) => void;
}

export default function InsightLineRow({ line, generation, hidden, onOpen, onDismiss }: Props) {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  const { current, previous } = generation.periods;
  const range = (p: { from: string; to: string }) => `${shortDate(p.from, i18n.language)} – ${shortDate(p.to, i18n.language)}`;

  return (
    <li className="border-b border-border last:border-0">
      <button onClick={() => setOpen(!open)} aria-expanded={open} className="w-full min-h-[56px] flex items-center gap-3 py-3 text-left">
        <span className="w-1.5 h-1.5 rounded-full bg-accent-400 flex-shrink-0" aria-hidden />
        <span lang="fr" className="flex-1">{fillLine(line, generation.figures, hidden)}</span>
        <ChevronDown size={16} className={`text-muted flex-shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />
      </button>
      {open && (
        <div className="pl-[18px] pb-4 space-y-3 text-sm">
          <p className="text-xs text-muted">{t('ai_insights_compared', { current: range(current), previous: range(previous) })}</p>
          {line.id === 'unusual' && <UnusualList expenses={generation.figures.unusual} hidden={hidden} onDismiss={onDismiss} />}
          <div className="flex flex-wrap gap-x-4">
            {SOURCES[line.id].map((link) => (
              <button key={link.labelKey} onClick={() => onOpen(link)} className="min-h-[36px] flex items-center gap-1.5 text-accent-400 hover:underline">
                {t(link.labelKey)}<ArrowRight size={14} aria-hidden />
              </button>
            ))}
          </div>
        </div>
      )}
    </li>
  );
}
