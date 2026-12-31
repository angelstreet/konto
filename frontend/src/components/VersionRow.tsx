import { RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { APP_VERSION, applyUpdate, checkForUpdate, useUpdateStatus } from '../lib/appVersion';

/** App version in the menus. A tap checks for a new version, or installs the one found. */
export default function VersionRow({ collapsed = false, className = '' }: { collapsed?: boolean; className?: string }) {
  const { t } = useTranslation();
  const status = useUpdateStatus();
  const available = status === 'available';
  const busy = status === 'checking' || status === 'updating';
  const version = t('app_version', { version: APP_VERSION.label });
  const action = t(`app_update_${status}`);

  return (
    <button
      onClick={() => void (available ? applyUpdate() : checkForUpdate())}
      disabled={busy}
      title={`${version} · ${action}`}
      aria-label={`${version} · ${action}`}
      className={`flex w-full items-center gap-2 text-xs transition-colors hover:bg-white/10 ${
        available ? 'text-accent-400' : 'text-muted'
      } ${collapsed ? 'justify-center' : ''} ${className}`}
    >
      <RefreshCw size={16} aria-hidden className={`flex-shrink-0 ${busy ? 'animate-spin' : ''}`} />
      {!collapsed && (
        <span className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-2 text-left">
          <span>{version}</span>
          <span className={available ? 'font-semibold' : 'opacity-70'} aria-live="polite">{action}</span>
        </span>
      )}
    </button>
  );
}
