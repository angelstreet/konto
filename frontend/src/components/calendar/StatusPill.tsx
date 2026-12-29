import { useTranslation } from 'react-i18next';
import { STATUS_CLASSES } from '../../calendar/constants';
import type { CalendarStatus } from '../../calendar/types';

export default function StatusPill({ status }: { status: CalendarStatus }) {
  const { t } = useTranslation();
  return (
    <span className={`text-[11px] px-2 py-0.5 rounded-full whitespace-nowrap ${STATUS_CLASSES[status]}`}>
      {t(`calendar_status_${status}`)}
    </span>
  );
}
