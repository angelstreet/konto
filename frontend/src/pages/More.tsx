import { useTranslation } from 'react-i18next';
import MobileMenu from '../components/MobileMenu';

export default function More() {
  const { t } = useTranslation();

  return (
    <div>
      <div className="flex items-center justify-between gap-2 mb-2 h-10">
        <h1 className="text-xl font-semibold whitespace-nowrap">{t('more')}</h1>
      </div>
      <div className="bg-surface rounded-xl border border-border p-2">
        <MobileMenu />
      </div>
    </div>
  );
}
