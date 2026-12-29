import { API } from '../config';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle } from 'lucide-react';
import { useAuthFetch } from '../useApi';
import { isSandbox } from '../sandbox';

interface Expired { company_id: number | null; company_name: string | null }

/** Shown on every page while a Google Drive connection needs signing in again. */
export default function DriveReconnectBanner() {
  const { t } = useTranslation();
  const authFetch = useAuthFetch();
  const [expired, setExpired] = useState<Expired[]>([]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (isSandbox()) return;
    let alive = true;
    authFetch(`${API}/drive/health`)
      .then(r => (r.ok ? r.json() : null))
      .then(d => { if (alive && Array.isArray(d?.expired)) setExpired(d.expired); })
      .catch(() => {});
    return () => { alive = false; };
  }, [authFetch]);

  if (expired.length === 0) return null;
  const first = expired[0];

  const reconnect = async () => {
    setBusy(true);
    setFailed(false);
    try {
      const res = await authFetch(`${API}/drive/connect`, {
        method: 'POST',
        body: JSON.stringify({ company_id: first.company_id, return_to: window.location.pathname }),
      });
      const data = await res.json();
      if (data.url) { window.location.href = data.url; return; }
      setFailed(true);
    } catch {
      setFailed(true);
    }
    setBusy(false);
  };

  return (
    <div role="alert" className="mb-3 flex items-center gap-3 p-3 rounded-xl bg-orange-500/10 border border-orange-500/20">
      <AlertTriangle size={18} className="text-orange-400 flex-shrink-0" />
      <div className="flex-1 min-w-0">
        <p className="text-sm text-orange-400 font-medium md:truncate">
          {t('drive_reconnect_title')}{first.company_name ? ` · ${first.company_name}` : ''}
        </p>
        <p className={`text-xs text-orange-400/70 truncate ${failed ? '' : 'hidden md:block'}`}>
          {failed ? t('drive_reconnect_failed') : t('drive_reconnect_desc', { count: expired.length })}
        </p>
      </div>
      <button
        onClick={reconnect}
        disabled={busy}
        className="flex-shrink-0 min-h-[44px] md:min-h-0 text-xs font-medium px-3 py-1.5 rounded-lg bg-orange-500/20 text-orange-400 hover:bg-orange-500/30 transition-colors disabled:opacity-50"
      >
        {t('reconnect')}
      </button>
    </div>
  );
}
