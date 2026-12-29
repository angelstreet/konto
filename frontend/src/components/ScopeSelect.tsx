import { useTranslation } from 'react-i18next';
import { ChevronDown } from 'lucide-react';
import { useFilter } from '../FilterContext';
import { companyOptionLabel } from '../lib/company';

/** `single` replaces the global scope on pages without a combined view: no "All", no "Pro". */
export default function ScopeSelect({ single }: { single?: 'personal' | number }) {
  const { t } = useTranslation();
  const { scope, setScope, companies } = useFilter();

  if (companies.length === 0) return null;

  return (
    <div className="relative flex-shrink-0">
    <select
      aria-label={t('scope_label')}
      value={String(single ?? scope)}
      onChange={e => {
        const v = e.target.value;
        setScope(v === 'all' ? 'all' : v === 'personal' ? 'personal' : v === 'pro' ? 'pro' : Number(v));
      }}
      className="pill appearance-none bg-transparent max-sm:pl-3.5 pr-9 max-w-[104px] sm:max-w-[150px] truncate text-white cursor-pointer focus:outline-none focus:border-accent-500"
    >
      {single === undefined && <option value="all">{t('scope_all')}</option>}
      <option value="personal">{t('scope_personal')}</option>
      {single === undefined && <option value="pro">{t('scope_pro')}</option>}
      {companies.map(c => (
        <option key={c.id} value={c.id}>{companyOptionLabel(c)}</option>
      ))}
    </select>
    <ChevronDown size={16} className="absolute right-3.5 top-1/2 -translate-y-1/2 text-muted pointer-events-none" aria-hidden />
    </div>
  );
}
