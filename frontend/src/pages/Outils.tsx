import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, type LucideIcon } from 'lucide-react';
import TaxEstimation from '../components/TaxEstimation';
import BorrowingCapacity from '../components/BorrowingCapacity';
import IconTile from '../components/IconTile';
import { PAGE_ICONS } from '../lib/icons';

interface Tool {
  icon: LucideIcon;
  labelKey: string;
  path: string;
}

const tools: Tool[] = [
  { icon: PAGE_ICONS['/rapport-patrimoine'], labelKey: 'nav_rapport_patrimoine', path: '/rapport-patrimoine' },
  { icon: PAGE_ICONS['/simulators'], labelKey: 'tool_credit_simulator', path: '/simulators' },
  { icon: PAGE_ICONS['/simulateur-immo'], labelKey: 'tool_simulateur_immo', path: '/simulateur-immo' },
  { icon: PAGE_ICONS['/property-arbitrage'], labelKey: 'tool_property_arbitrage', path: '/property-arbitrage' },
  { icon: PAGE_ICONS['/invoice-scanner'], labelKey: 'tool_invoice_scanner', path: '/reconciliation' },
  { icon: PAGE_ICONS['/drive-sync'], labelKey: 'tool_sync_drive', path: '/settings' },
  { icon: PAGE_ICONS['/import'], labelKey: 'tool_export_data', path: '/rapport-patrimoine' },
  { icon: PAGE_ICONS['/settings'], labelKey: 'settings', path: '/settings' },
];

export default function Outils() {
  const navigate = useNavigate();
  const { t } = useTranslation();

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-2 mb-2 h-10">
        <div className="flex items-center gap-1 min-w-0">
          <button onClick={() => navigate('/more')} className="md:hidden text-muted hover:text-white transition-colors p-1 -ml-1 flex-shrink-0">
            <ArrowLeft size={20} />
          </button>
          <h1 className="text-xl font-semibold whitespace-nowrap">{t('nav_outils')}</h1>
        </div>
      </div>

      {/* Tax Estimation */}
      <TaxEstimation defaultOpen={false} />

      {/* Borrowing Capacity */}
      <BorrowingCapacity defaultOpen={false} />

      {/* Tools Grid */}
      <div className="grid grid-cols-2 gap-3">
        {tools.map(({ icon, labelKey, path }) => (
          <button
            key={labelKey}
            onClick={() => navigate(path)}
            className="bg-surface rounded-xl border border-border p-4 text-left hover:bg-surface-hover hover:border-accent-500/30 transition-all active:scale-[0.98]"
          >
            <span className="block mb-3"><IconTile icon={icon} /></span>
            <span className="text-sm font-medium text-white">{t(labelKey) || labelKey.replace('tool_', '').replace(/_/g, ' ')}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
