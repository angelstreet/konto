import { API, BASE_PATH } from '../config';
import ApiKeyManager from '../components/ApiKeyManager';
import AiProviderSettings from '../components/AiProviderSettings';
import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import {
  Globe, Palette, Bell, Building2, LogOut, Shield, Check, Download, Upload, Type, EyeOff, Coins, Bitcoin, Home,
  ArrowLeft, CloudOff, Cloud, User, RefreshCw,
} from 'lucide-react';
import { usePreferences } from '../PreferencesContext';
import { useAuthFetch, invalidateAllApi } from '../useApi';
import { useLogout } from '../LogoutContext';
import { useAmountVisibility } from '../AmountVisibilityContext';
import { isSandbox } from '../sandbox';

const THEMES = [
  { id: 'gold', label: 'Gold', color: '#d4a812' },
  { id: 'blue', label: 'Steel Blue', color: '#3b82f6' },
  { id: 'silver', label: 'Silver', color: '#94a3b8' },
  { id: 'red', label: 'Ruby', color: '#ef4444' },
  { id: 'emerald', label: 'Emerald', color: '#10b981' },
];

export default function Settings() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const [hideCryptoLoading, setHideCryptoLoading] = useState(false);
  const [showThemes, setShowThemes] = useState(false);
  const [showQuoteSize, setShowQuoteSize] = useState(false);
  const [currentTheme, setCurrentTheme] = useState(
    () => localStorage.getItem('konto_theme') || 'gold'
  );
  const [quoteSize, setQuoteSize] = useState(
    () => localStorage.getItem('konto_quote_size') || 'base'
  );
  const { hideAmounts, toggleHideAmounts } = useAmountVisibility();
  const authFetch = useAuthFetch();
  const logout = useLogout();
  const { prefs, update: updatePrefs } = usePreferences();

  const exportMyData = async () => {
    try {
      const res = await authFetch(`${API}/account/data`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = new Blob([JSON.stringify(await res.json(), null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `konto-data-export-${new Date().toISOString().split('T')[0]}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      alert(t('export_my_data_failed'));
    }
  };

  const deleteMyAccount = async () => {
    if (!window.confirm(t('delete_account_confirm')) || !window.confirm(t('delete_account_confirm2'))) return;
    let unrevoked: string[];
    try {
      const res = await authFetch(`${API}/account`, { method: 'DELETE' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      unrevoked = (await res.json()).unrevoked ?? [];
    } catch {
      alert(t('delete_my_account_failed'));
      return;
    }
    // The data is gone, but access held elsewhere may not be: say what is left to do.
    if (unrevoked.length > 0) {
      alert([t('delete_my_account_partial'), ...unrevoked.map(s => `- ${t(`delete_my_account_unrevoked_${s}`)}`)].join('\n'));
    }
    localStorage.clear();
    // The offline copy of recent answers holds balances too.
    await window.caches?.delete('api-cache').catch(() => {});
    window.location.href = `${BASE_PATH}/`;
  };
  const [showCurrency, setShowCurrency] = useState(false);
  const [showCryptoMode, setShowCryptoMode] = useState(false);

  // Integrations (Smoobu)
  const [smoobuKey, setSmoobuKey] = useState('');
  const [smoobuSecret, setSmoobuSecret] = useState('');
  const [smoobuSaved, setSmoobuSaved] = useState(false);
  const [smoobuHasKey, setSmoobuHasKey] = useState(false);
  const [showIntegrations, setShowIntegrations] = useState(false);

  useEffect(() => {
    authFetch(`${API}/settings/integrations`).then(r => r.ok ? r.json() : null).then(d => {
      if (d?.smoobu_api_key) setSmoobuHasKey(true);
    }).catch(() => {});
  }, []);

  const saveSmoobu = async () => {
    await authFetch(`${API}/settings/integrations`, {
      method: 'PUT',
      body: JSON.stringify({ smoobu_api_key: smoobuKey || null, smoobu_api_secret: smoobuSecret || null }),
    });
    setSmoobuHasKey(!!smoobuKey);
    setSmoobuKey('');
    setSmoobuSecret('');
    setSmoobuSaved(true);
    setTimeout(() => setSmoobuSaved(false), 2000);
  };

  // Google Drive global connection
  const [driveStatus, setDriveStatus] = useState<{ connected: boolean; folder_path?: string; needs_reconnect?: boolean } | null>(null);
  const [driveLoading, setDriveLoading] = useState(false);
  const [fullResyncLoading, setFullResyncLoading] = useState(false);
  const [fullResyncMsg, setFullResyncMsg] = useState<string | null>(null);

  useEffect(() => {
    authFetch(`${API}/drive/status`).then(r => r.json()).then(setDriveStatus).catch(() => setDriveStatus({ connected: false }));
  }, []);

  const connectDrive = async () => {
    setDriveLoading(true);
    try {
      const res = await authFetch(`${API}/drive/connect`, {
        method: 'POST',
        body: JSON.stringify({ return_to: '/konto/settings', with_upload: true }),
      });
      const data = await res.json();
      if (data.url) window.location.href = data.url;
    } catch {
      setDriveLoading(false);
    }
  };

  const disconnectDrive = async () => {
    await authFetch(`${API}/drive/disconnect`, { method: 'DELETE' });
    setDriveStatus({ connected: false });
  };

  const runFullResync = async () => {
    setFullResyncLoading(true);
    setFullResyncMsg(null);
    try {
      const res = await authFetch(`${API}/bank/sync-all`, { method: 'POST', body: JSON.stringify({}) });
      const data = await res.json();
      if (!res.ok) {
        setFullResyncMsg(data?.error || 'Resync failed');
        return;
      }
      const synced = Number(data?.synced || 0);
      const inv = Number(data?.investments_synced || 0);
      setFullResyncMsg(`Done: ${synced} transactions, ${inv} investments synced.`);
    } catch {
      setFullResyncMsg('Resync failed');
    } finally {
      setFullResyncLoading(false);
    }
  };

  const CURRENCIES = [
    { id: 'EUR', label: t('currency_eur') },
    { id: 'USD', label: t('currency_usd') },
    { id: 'CHF', label: t('currency_chf') },
  ];

  const CRYPTO_MODES = [
    { id: 'native', label: t('crypto_native') },
    { id: 'converted', label: t('crypto_converted') },
  ];

  const toggleLang = () => {
    i18n.changeLanguage(i18n.language === 'fr' ? 'en' : 'fr');
  };

  const applyTheme = (themeId: string) => {
    localStorage.setItem('konto_theme', themeId);
    document.documentElement.setAttribute('data-theme', themeId);
    setCurrentTheme(themeId);
  };

  const QUOTE_SIZES = [
    { id: 'sm', label: t('quote_size_sm') },
    { id: 'base', label: t('quote_size_md') },
    { id: 'lg', label: t('quote_size_lg') },
  ];

  const applyQuoteSize = (size: string) => {
    localStorage.setItem('konto_quote_size', size);
    setQuoteSize(size);
  };

  return (
    <div>
      <div className="flex items-center justify-between gap-2 mb-2 h-10">
        <div className="flex items-center gap-1 min-w-0">
          <button onClick={() => navigate('/more')} className="md:hidden text-muted hover:text-white transition-colors p-1 -ml-1 flex-shrink-0">
            <ArrowLeft size={20} />
          </button>
          <h1 className="text-xl font-semibold whitespace-nowrap">{t('settings')}</h1>
        </div>
      </div>

      <div className="bg-surface rounded-xl border border-border divide-y divide-border">
        <button
          onClick={() => navigate('/profile')}
          className="w-full flex items-center gap-3 px-4 py-3.5 text-left hover:bg-surface-hover transition-colors"
        >
          <User size={18} className="text-muted" />
          <span className="text-sm">{t('profile')}</span>
        </button>

        <button
          onClick={() => navigate('/companies')}
          className="w-full flex items-center gap-3 px-4 py-3.5 text-left hover:bg-surface-hover transition-colors"
        >
          <Building2 size={18} className="text-muted" />
          <span className="text-sm">{t('nav_companies')}</span>
        </button>

        {/* Google Drive connection */}
        <div className="flex items-center gap-3 px-4 py-3.5">
          {driveStatus?.connected ? (
            <>
              <Cloud size={18} className="text-green-400" />
              <span className="text-sm flex-1">{t('google_drive')}</span>
              <span className="text-xs text-green-400 mr-2">{t('connected')}</span>
              <button
                onClick={disconnectDrive}
                className="text-xs text-red-400 hover:text-red-300 transition-colors"
              >
                {t('disconnect')}
              </button>
            </>
          ) : (
            <>
              <CloudOff size={18} className="text-muted" />
              <span className="text-sm flex-1">{t('google_drive')}</span>
              {driveStatus?.needs_reconnect && (
                <button onClick={disconnectDrive} className="text-xs text-red-400 hover:text-red-300 transition-colors mr-3">
                  {t('disconnect')}
                </button>
              )}
              <button
                onClick={connectDrive}
                disabled={driveLoading}
                className="text-xs text-accent-400 hover:text-accent-300 transition-colors"
              >
                {driveLoading ? '...' : t('connect')}
              </button>
            </>
          )}
        </div>

        {/* Full bank resync */}
        <div className="px-4 py-3.5">
          <div className="flex items-center gap-3">
            <RefreshCw size={18} className={`text-muted ${fullResyncLoading ? 'animate-spin' : ''}`} />
            <div className="flex-1 min-w-0">
              <div className="text-sm">Full bank resync</div>
              <div className="text-xs text-muted">Refresh balances, transactions, investments, and bank metadata from Powens.</div>
            </div>
            <button
              onClick={runFullResync}
              disabled={fullResyncLoading}
              className="text-xs text-accent-400 hover:text-accent-300 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {fullResyncLoading ? 'Running...' : 'Run'}
            </button>
          </div>
          {fullResyncMsg && <div className="text-xs text-muted mt-2">{fullResyncMsg}</div>}
        </div>

        <button
          onClick={toggleLang}
          className="w-full flex items-center gap-3 px-4 py-3.5 text-left hover:bg-surface-hover transition-colors"
        >
          <Globe size={18} className="text-muted" />
          <span className="text-sm">{t('language')}: {i18n.language.toUpperCase()}</span>
        </button>

        {/* Theme selector */}
        <div>
          <button
            onClick={() => setShowThemes(!showThemes)}
            className="w-full flex items-center gap-3 px-4 py-3.5 text-left hover:bg-surface-hover transition-colors"
          >
            <Palette size={18} className="text-muted" />
            <span className="text-sm">{t('theme')}</span>
            <span className="ml-auto flex items-center gap-2">
              <span
                className="w-3 h-3 rounded-full"
                style={{ backgroundColor: THEMES.find(t => t.id === currentTheme)?.color }}
              />
            </span>
          </button>
          {showThemes && (
            <div className="px-4 pb-3 flex gap-3">
              {THEMES.map((theme) => (
                <button
                  key={theme.id}
                  onClick={() => applyTheme(theme.id)}
                  className={`flex flex-col items-center gap-1.5 p-2 rounded-lg transition-colors ${
                    currentTheme === theme.id ? 'bg-surface-hover' : 'hover:bg-surface-hover'
                  }`}
                  title={theme.label}
                >
                  <div className="relative">
                    <div
                      className="w-8 h-8 rounded-full border-2 transition-colors"
                      style={{
                        backgroundColor: theme.color,
                        borderColor: currentTheme === theme.id ? '#fff' : 'transparent',
                      }}
                    />
                    {currentTheme === theme.id && (
                      <Check size={14} className="absolute inset-0 m-auto text-white" />
                    )}
                  </div>
                  <span className="text-[10px] text-muted">{theme.label}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Quote size selector */}
        <div>
          <button
            onClick={() => setShowQuoteSize(!showQuoteSize)}
            className="w-full flex items-center gap-3 px-4 py-3.5 text-left hover:bg-surface-hover transition-colors"
          >
            <Type size={18} className="text-muted" />
            <span className="text-sm">{t('quote_font_size')}</span>
            <span className="ml-auto text-xs text-muted uppercase">{QUOTE_SIZES.find(s => s.id === quoteSize)?.label}</span>
          </button>
          {showQuoteSize && (
            <div className="px-4 pb-3 flex gap-3">
              {QUOTE_SIZES.map((size) => (
                <button
                  key={size.id}
                  onClick={() => applyQuoteSize(size.id)}
                  className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
                    quoteSize === size.id
                      ? 'bg-accent-500/20 text-accent-400'
                      : 'bg-surface-hover text-muted hover:text-foreground'
                  }`}
                >
                  {size.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Display currency selector */}
        <div>
          <button
            onClick={() => setShowCurrency(!showCurrency)}
            className="w-full flex items-center gap-3 px-4 py-3.5 text-left hover:bg-surface-hover transition-colors"
          >
            <Coins size={18} className="text-muted" />
            <span className="text-sm">{t('display_currency')}</span>
            <span className="ml-auto text-xs text-muted">{prefs?.display_currency || 'EUR'}</span>
          </button>
          {showCurrency && (
            <div className="px-4 pb-3 flex gap-3">
              {CURRENCIES.map((cur) => (
                <button
                  key={cur.id}
                  onClick={() => updatePrefs({ display_currency: cur.id } as any)}
                  className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
                    (prefs?.display_currency || 'EUR') === cur.id
                      ? 'bg-accent-500/20 text-accent-400'
                      : 'bg-surface-hover text-muted hover:text-foreground'
                  }`}
                >
                  {cur.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Crypto display mode */}
        <div>
          <button
            onClick={() => setShowCryptoMode(!showCryptoMode)}
            className="w-full flex items-center gap-3 px-4 py-3.5 text-left hover:bg-surface-hover transition-colors"
          >
            <Bitcoin size={18} className="text-muted" />
            <span className="text-sm">{t('crypto_display_mode')}</span>
            <span className="ml-auto text-xs text-muted">
              {prefs?.crypto_display === 'converted' ? t('crypto_converted') : t('crypto_native')}
            </span>
          </button>
          {showCryptoMode && (
            <div className="px-4 pb-3 flex gap-3">
              {CRYPTO_MODES.map((mode) => (
                <button
                  key={mode.id}
                  onClick={() => updatePrefs({ crypto_display: mode.id } as any)}
                  className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
                    (prefs?.crypto_display || 'native') === mode.id
                      ? 'bg-accent-500/20 text-accent-400'
                      : 'bg-surface-hover text-muted hover:text-foreground'
                  }`}
                >
                  {mode.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Kozy integration toggle */}
        <button
          onClick={() => updatePrefs({ kozy_enabled: prefs?.kozy_enabled ? 0 : 1 } as any)}
          className="w-full flex items-center gap-3 px-4 py-3.5 text-left hover:bg-surface-hover transition-colors"
        >
          <Home size={18} className="text-muted" />
          <span className="text-sm">{t('kozy_integration')}</span>
          <span className="ml-auto">
            <span className={`inline-block w-9 h-5 rounded-full transition-colors relative ${prefs?.kozy_enabled ? 'bg-accent-500' : 'bg-white/10'}`}>
              <span className={`absolute top-0.5 w-4 h-4 rounded-full bg-white transition-transform ${prefs?.kozy_enabled ? 'left-[1.125rem]' : 'left-0.5'}`} />
            </span>
          </span>
        </button>

        {/* Integrations */}
        <button
          onClick={() => setShowIntegrations(!showIntegrations)}
          className="w-full flex items-center gap-3 px-4 py-3.5 text-left hover:bg-surface-hover transition-colors"
        >
          <Shield size={18} className="text-muted" />
          <span className="text-sm">Intégrations</span>
          <span className={`ml-auto text-xs ${smoobuHasKey ? 'text-green-500' : 'text-muted-foreground'}`}>
            {smoobuHasKey && <span className="inline-flex items-center gap-1">Smoobu <Check size={14} aria-hidden /></span>}
          </span>
        </button>
        {showIntegrations && (
          <div className="px-4 pb-3 space-y-3">
            <div>
              <label className="text-xs text-muted-foreground block mb-1">Clé API Smoobu</label>
              <div className="flex gap-2">
                <input
                  type="password"
                  placeholder={smoobuHasKey ? '••••••••' : 'usr_live_...'}
                  value={smoobuKey}
                  onChange={e => setSmoobuKey(e.target.value)}
                  className="flex-1 bg-surface-hover border border-border rounded px-3 py-1.5 text-sm"
                />
                <input
                  type="password"
                  placeholder="Secret"
                  value={smoobuSecret}
                  onChange={e => setSmoobuSecret(e.target.value)}
                  className="flex-1 bg-surface-hover border border-border rounded px-3 py-1.5 text-sm"
                />
                <button
                  onClick={saveSmoobu}
                  className="px-3 py-1.5 bg-accent-500 text-white rounded text-sm hover:opacity-90"
                >
                  {smoobuSaved ? <Check size={16} aria-label="Enregistré" /> : 'Enregistrer'}
                </button>
              </div>
              {smoobuHasKey && (
                <button
                  onClick={() => { setSmoobuKey(''); saveSmoobu(); }}
                  className="text-xs text-red-400 mt-1 hover:underline"
                >
                  Supprimer la clé
                </button>
              )}
            </div>
          </div>
        )}

        {/* Hide amounts toggle */}
        <button
          onClick={toggleHideAmounts}
          className="w-full flex items-center gap-3 px-4 py-3.5 text-left hover:bg-surface-hover transition-colors"
        >
          <EyeOff size={18} className="text-muted" />
          <span className="text-sm">{t('hide_amounts')}</span>
          <span className="ml-auto">
            <span className={`inline-block w-9 h-5 rounded-full transition-colors relative ${hideAmounts ? 'bg-accent-500' : 'bg-white/10'}`}>
              <span className={`absolute top-0.5 w-4 h-4 rounded-full bg-white transition-transform ${hideAmounts ? 'left-[1.125rem]' : 'left-0.5'}`} />
            </span>
          </span>
        </button>

        {/* Hide crypto toggle */}
        <button
          onClick={async () => {
            setHideCryptoLoading(true);
            try {
              await updatePrefs({ hide_crypto: prefs?.hide_crypto ? 0 : 1 });
              invalidateAllApi();
            } finally {
              setHideCryptoLoading(false);
            }
          }}
          disabled={hideCryptoLoading}
          className="w-full flex items-center gap-3 px-4 py-3.5 text-left hover:bg-surface-hover transition-colors disabled:opacity-60"
        >
          <EyeOff size={18} className="text-muted" />
          <span className="text-sm">Masquer les cryptos</span>
          <span className="ml-auto flex items-center gap-2">
            {hideCryptoLoading && <RefreshCw size={14} className="text-muted animate-spin" />}
            <span className={`inline-block w-9 h-5 rounded-full transition-colors relative ${prefs?.hide_crypto ? 'bg-accent-500' : 'bg-white/10'}`}>
              <span className={`absolute top-0.5 w-4 h-4 rounded-full bg-white transition-transform ${prefs?.hide_crypto ? 'left-[1.125rem]' : 'left-0.5'}`} />
            </span>
          </span>
        </button>

        {isSandbox() && (
          <a
            href={`${BASE_PATH}/konto-showcase.pdf`}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full flex items-center gap-3 px-4 py-3.5 text-left hover:bg-surface-hover transition-colors"
          >
            <Download size={18} className="text-muted" />
            <span className="text-sm">Télécharger le PDF showcase</span>
          </a>
        )}

        <button
          className="w-full flex items-center gap-3 px-4 py-3.5 text-left text-muted/40 cursor-not-allowed"
          disabled
        >
          <Bell size={18} />
          <span className="text-sm">{t('notifications')}</span>
          <span className="ml-auto text-[10px] text-muted/30">{t('coming_soon')}</span>
        </button>

        <button
          className="w-full flex items-center gap-3 px-4 py-3.5 text-left text-muted/40 cursor-not-allowed"
          disabled
        >
          <Shield size={18} />
          <span className="text-sm">{t('security_2fa')}</span>
          <span className="ml-auto text-[10px] text-muted/30">{t('coming_soon')}</span>
        </button>
      </div>

      <button
        onClick={logout}
        className="w-full mt-4 flex items-center gap-3 px-4 py-3.5 bg-surface rounded-xl border border-border text-red-400 hover:bg-surface-hover transition-colors"
      >
        <LogOut size={18} />
        <span className="text-sm">{t('logout')}</span>
      </button>

      <section className="mt-8">
        <h3 className="text-xs text-muted uppercase tracking-wider mb-3">{t('nav_assistant')}</h3>
        <div className="bg-surface rounded-xl border border-border p-4">
          <AiProviderSettings />
        </div>
      </section>

      <ApiKeyManager />

      {/* RGPD Section */}
      <div className="mt-8">
        <h3 className="text-xs text-muted uppercase tracking-wider mb-3">{t('rgpd_title')}</h3>
        <div className="bg-surface rounded-xl border border-border divide-y divide-border overflow-hidden">
          <button
            onClick={exportMyData}
            className="w-full flex items-center gap-3 px-4 py-3.5 text-left hover:bg-surface-hover transition-colors"
          >
            <Download size={18} className="text-accent-400" />
            <div>
              <span className="text-sm">{t('export_my_data')}</span>
              <p className="text-xs text-muted mt-0.5">{t('export_my_data_desc')}</p>
            </div>
          </button>

          <label className="w-full flex items-center gap-3 px-4 py-3.5 text-left hover:bg-surface-hover transition-colors cursor-pointer">
            <Upload size={18} className="text-muted" />
            <div>
              <span className="text-sm">{t('import_data', 'Importer mes données')}</span>
              <p className="text-xs text-muted mt-0.5">Restaurer depuis un fichier JSON</p>
            </div>
            <input
              type="file"
              accept=".json"
              className="hidden"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                const text = await file.text();
                const data = JSON.parse(text);
                const res = await authFetch(API + '/import', {
                  method: 'POST',
                  body: JSON.stringify(data),
                });
                const result = await res.json();
                if (result.ok) {
                  alert(`Importé: ${result.imported.companies} entreprises, ${result.imported.bank_accounts} comptes, ${result.imported.transactions} transactions, ${result.imported.assets} biens`);
                } else {
                  alert('Erreur: ' + (result.error || 'Import échoué'));
                }
                e.target.value = '';
              }}
            />
          </label>

          <button
            onClick={() => navigate('/privacy')}
            className="w-full flex items-center gap-3 px-4 py-3.5 text-left hover:bg-surface-hover transition-colors"
          >
            <Shield size={18} className="text-muted" />
            <span className="text-sm">{t('privacy_policy', 'Politique de confidentialité')}</span>
          </button>

          <button
            onClick={deleteMyAccount}
            className="w-full flex items-center gap-3 px-4 py-3.5 text-left text-red-500 hover:bg-red-500/10 transition-colors"
          >
            <CloudOff size={18} />
            <div>
              <span className="text-sm font-medium">{t('delete_account')}</span>
              <p className="text-xs text-red-400/60 mt-0.5">{t('delete_account_desc')}</p>
            </div>
          </button>
        </div>
      </div>
    </div>
  );
}
