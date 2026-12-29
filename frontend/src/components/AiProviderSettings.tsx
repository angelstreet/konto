import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Check, Loader2 } from 'lucide-react';
import ConfirmDialog from './ConfirmDialog';
import { API } from '../config';
import { useAuthFetch } from '../useApi';
import { useAssistant } from '../AssistantContext';

const PROVIDERS = [
  { id: 'anthropic', name: 'Anthropic (Claude)' },
  { id: 'openai', name: 'OpenAI' },
  { id: 'mistral', name: 'Mistral' },
  { id: 'openrouter', name: 'OpenRouter' },
];

const FIELD = 'w-full min-h-[44px] bg-surface-hover border border-border rounded-lg px-3 py-2 text-base md:text-sm focus:outline-none focus:border-accent-400';

/** Connect an AI provider with the user's own key, then pick its model. */
export default function AiProviderSettings() {
  const { t } = useTranslation();
  const authFetch = useAuthFetch();
  const { settings, settingsFailed, setSettings, reloadSettings } = useAssistant();
  const [provider, setProvider] = useState('anthropic');
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [models, setModels] = useState<{ id: string; name: string; efforts?: string[] }[]>([]);
  const [confirming, setConfirming] = useState(false);

  useEffect(() => { if (!settings) void reloadSettings(); }, [settings, reloadSettings]);

  const configured = !!settings?.configured;
  useEffect(() => {
    if (!configured) return;
    let current = true;
    authFetch(`${API}/assistant/models`)
      .then(async (res) => ({ ok: res.ok, body: await res.json() }))
      .then(({ ok, body }) => { if (current) { if (ok) setModels(body.models); else setError(body.error); } })
      .catch(() => { if (current) setError('generic'); });
    return () => { current = false; };
  }, [configured, settings?.provider, authFetch]);

  const call = async (method: string, body?: unknown) => {
    setBusy(true);
    setError(null);
    try {
      const res = await authFetch(`${API}/assistant/settings`, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      });
      const data = await res.json();
      if (!res.ok) { setError(data.error || 'generic'); return; }
      setModels(data.models ?? (data.configured ? models : []));
      setSettings(data);
      setKey('');
    } catch {
      setError('generic');
    } finally {
      setBusy(false);
    }
  };

  const problem = error && (
    <p role="alert" className="flex items-start gap-2 text-sm text-red-400">
      <AlertTriangle size={16} className="mt-0.5 flex-shrink-0" />
      {t(`assistant_error_${error}`, { defaultValue: t('assistant_error_generic') })}
    </p>
  );

  if (settingsFailed) {
    return (
      <div className="flex items-center justify-between gap-3 text-sm">
        <span className="text-muted">{t('assistant_load_failed')}</span>
        <button onClick={() => void reloadSettings()} className="min-h-[44px] px-4 rounded-lg border border-border hover:bg-surface-hover">{t('assistant_retry')}</button>
      </div>
    );
  }
  if (!settings) return <div className="h-32 rounded-lg bg-surface-hover animate-pulse" />;
  if (settings.demo) return <p className="text-sm text-muted">{t('assistant_demo')}</p>;

  if (!configured) {
    return (
      <form
        className="space-y-4 text-left"
        onSubmit={(e) => { e.preventDefault(); if (key.trim() && !busy) void call('PUT', { provider, api_key: key }); }}
      >
        <div>
          <label htmlFor="ai-provider" className="text-xs text-muted block mb-1.5">{t('assistant_provider')}</label>
          <select id="ai-provider" value={provider} onChange={(e) => setProvider(e.target.value)} className={FIELD}>
            {PROVIDERS.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="ai-key" className="text-xs text-muted block mb-1.5">{t('assistant_api_key')}</label>
          <input id="ai-key" type="password" autoComplete="off" spellCheck={false} value={key} onChange={(e) => setKey(e.target.value)} className={FIELD} />
        </div>
        {problem}
        <button
          type="submit"
          disabled={!key.trim() || busy}
          className="w-full min-h-[44px] flex items-center justify-center gap-2 rounded-lg text-sm font-medium bg-accent-500 text-black disabled:opacity-50"
        >
          {busy && <Loader2 size={16} className="animate-spin" />}
          {busy ? t('assistant_checking') : t('connect')}
        </button>
      </form>
    );
  }

  const efforts = models.find((m) => m.id === settings.model)?.efforts ?? [];

  return (
    <div className="space-y-4 text-left">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium truncate">{PROVIDERS.find((p) => p.id === settings.provider)?.name}</p>
          <p className="flex items-center gap-1.5 text-xs text-muted">
            <Check size={14} className="text-green-400" />
            {t('assistant_key_saved')} ···· {settings.key_hint}
          </p>
        </div>
        <button onClick={() => setConfirming(true)} disabled={busy} className="min-h-[44px] px-4 rounded-lg text-sm border border-border text-muted hover:text-white">
          {t('disconnect')}
        </button>
      </div>
      <div>
        <label htmlFor="ai-model" className="text-xs text-muted block mb-1.5">{t('assistant_model')}</label>
        <select id="ai-model" value={settings.model ?? ''} disabled={busy} onChange={(e) => void call('PUT', { model: e.target.value })} className={FIELD}>
          {!settings.model && <option value="" disabled>{t('assistant_pick_model')}</option>}
          {settings.model && !models.some((m) => m.id === settings.model) && <option value={settings.model}>{settings.model}</option>}
          {models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
      </div>
      {efforts.length > 0 && (
        <div>
          <label htmlFor="ai-effort" className="text-xs text-muted block mb-1.5">{t('assistant_effort')}</label>
          <select id="ai-effort" value={settings.effort ?? ''} disabled={busy} onChange={(e) => void call('PUT', { model: settings.model, effort: e.target.value || null })} className={FIELD}>
            <option value="">{t('assistant_effort_default')}</option>
            {efforts.map((level) => <option key={level} value={level}>{t(`assistant_effort_${level}`)}</option>)}
          </select>
          <p className="text-xs text-muted mt-1.5">{t('assistant_effort_hint')}</p>
        </div>
      )}
      {problem}
      <ConfirmDialog
        open={confirming}
        title={t('disconnect')}
        message={t('assistant_disconnect_message')}
        confirmLabel={t('disconnect')}
        variant="danger"
        onConfirm={() => { setConfirming(false); void call('DELETE'); }}
        onCancel={() => setConfirming(false)}
      />
    </div>
  );
}
