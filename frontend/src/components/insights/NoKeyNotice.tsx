import { KeyRound } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

export default function NoKeyNotice({ noModel }: { noModel: boolean }) {
  const { t } = useTranslation();
  return (
    <div className="card p-6 mt-6">
      <span className="icon-tile w-11 h-11 text-accent-400 mb-4"><KeyRound size={20} /></span>
      <p className="text-sm text-muted mb-4">{t(noModel ? 'ai_insights_no_model' : 'ai_insights_no_key')}</p>
      <Link to="/assistant" className="inline-flex h-11 px-6 items-center rounded-full bg-accent-500 text-black text-sm font-semibold">
        {t('ai_insights_set_key')}
      </Link>
    </div>
  );
}
