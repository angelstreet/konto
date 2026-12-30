import { Clock } from 'lucide-react';
import { useTranslation } from 'react-i18next';

/** Marks a transaction that is not booked yet; totals leave it out. */
export default function PendingBadge() {
  const { t } = useTranslation();
  return (
    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-400 text-[10px] font-medium flex-shrink-0">
      <Clock size={10} />
      {t('pending_badge')}
    </span>
  );
}
