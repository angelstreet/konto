import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Check, FileText, Loader2, Pencil, Plus, X } from 'lucide-react';
import { FieldValue, Suggestion, useAssistant } from '../AssistantContext';

const DATES = ['current_value_date', 'purchase_date'];
const CHOICES: Record<string, string[]> = {
  property_type: ['Appartement', 'Maison'],
  property_usage: ['principal', 'rented_long', 'rented_short', 'vacant'],
};
const INPUT = 'w-full [color-scheme:dark] min-h-[44px] bg-surface-hover border border-border rounded-lg px-3 py-2 text-base md:text-sm focus:outline-none focus:border-accent-400';

/** A change the assistant prepared. Nothing is saved until the user presses the button. */
export default function SuggestionCard({ messageId, suggestion: s }: { messageId: number; suggestion: Suggestion }) {
  const { t, i18n } = useTranslation();
  const { apply, ignore, edit } = useAssistant();
  const values = s.draft ?? Object.fromEntries(Object.entries(s.changes).map(([f, v]) => [f, String(v)]));
  const busy = !!s.saving;
  const [error, setError] = useState<string | null>(null);

  const label = (field: string) => t(`assistant_field_${field}`);
  const isNumber = (field: string) => typeof s.changes[field] === 'number';
  const show = (field: string, v: FieldValue | null | undefined) => {
    if (v === null || v === undefined || v === '') return t('assistant_empty_value');
    if (typeof v === 'number') return new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 2 }).format(v);
    if (DATES.includes(field) && /^\d{4}-\d{2}-\d{2}$/.test(v)) return new Date(`${v}T00:00`).toLocaleDateString(i18n.language);
    if (CHOICES[field]?.includes(v)) return t(`assistant_choice_${v}`);
    return v;
  };

  const save = async () => {
    setError(null);
    const changes: Record<string, FieldValue> = {};
    for (const [field, raw] of Object.entries(values)) {
      const text = raw.trim();
      if (!text) { if (field === 'name') { setError(t('assistant_invalid_field', { field: label(field) })); return; } continue; }
      if (isNumber(field)) {
        const n = Number(text.replace(/\s/g, '').replace(',', '.'));
        if (!Number.isFinite(n) || n < 0) { setError(t('assistant_invalid_field', { field: label(field) })); return; }
        changes[field] = n;
      } else changes[field] = text;
    }
    const result = await apply(messageId, s, changes);
    if (result.ok) return;
    if (result.error === 'field') setError(t('assistant_invalid_field', { field: label(result.field!) }));
    else if (result.error.startsWith('fiscal:')) setError(t(`fiscal_docs_error_${result.error.slice(7)}`, { defaultValue: t('assistant_error_generic') }));
    else setError(t(`assistant_error_${result.error}`));
  };

  const filing = s.kind === 'document_filing';
  const Icon = filing ? FileText : s.kind === 'asset_create' ? Plus : Pencil;
  const title = filing ? t('assistant_suggest_file')
    : s.kind === 'asset_create' ? `${t('assistant_suggest_create')} · ${t(`assistant_type_${s.asset_type}`)}`
    : t('assistant_suggest_update', { name: s.asset_name });
  const empty = !filing && Object.values(values).every((v) => !v.trim());

  return (
    <section aria-label={title} className="card p-5 space-y-4">
      <div className="flex items-center gap-3">
        <span className="icon-tile w-9 h-9 text-accent-400"><Icon size={16} /></span>
        <h2 className="text-sm font-semibold min-w-0 break-words">{title}</h2>
      </div>
      {s.reason && <p className="text-sm text-muted break-words">{s.reason}</p>}
      {filing && <p className="text-sm break-words">{t('assistant_file_summary', { file: s.filename, company: s.company_name })}</p>}

      {!filing && !s.outcome && (
        <div className="grid sm:grid-cols-2 gap-4">
          {Object.keys(s.changes).map((field) => {
            const id = `${s.id}-${field}`;
            const props = {
              id, value: values[field], disabled: busy, className: INPUT,
              onChange: (e: { target: { value: string } }) => edit(messageId, s.id, { ...values, [field]: e.target.value }),
            };
            return (
              <div key={field} className={field === 'notes' || field === 'address' ? 'sm:col-span-2' : ''}>
                <label htmlFor={id} className="text-xs text-muted block mb-1.5">{label(field)}</label>
                {CHOICES[field]
                  ? <select {...props}>{CHOICES[field].map((c) => <option key={c} value={c}>{t(`assistant_choice_${c}`)}</option>)}</select>
                  : field === 'notes' ? <textarea {...props} rows={3} />
                  : <input {...props} type={DATES.includes(field) ? 'date' : 'text'} inputMode={isNumber(field) ? 'decimal' : undefined} />}
                {s.kind === 'asset_update' && (
                  <p className="mt-1 text-xs text-muted break-words">{t('assistant_current_value', { value: show(field, s.before[field]) })}</p>
                )}
              </div>
            );
          })}
        </div>
      )}

      {error && (
        <p role="alert" className="flex items-start gap-2 text-sm text-red-400"><AlertTriangle size={16} className="mt-0.5 flex-shrink-0" />{error}</p>
      )}

      {s.outcome ? (
        <p role="status" className={`flex items-center gap-2 text-sm ${s.outcome === 'ignored' ? 'text-muted' : 'text-green-400'}`}>
          {s.outcome === 'ignored' ? <X size={16} /> : <Check size={16} />}
          {t(`assistant_${s.outcome}`)}
        </p>
      ) : (
        <div className="flex justify-end gap-2">
          <button onClick={() => ignore(messageId, s.id)} disabled={busy} className="min-h-[44px] px-4 rounded-lg text-sm text-muted hover:text-white border border-border">
            {t('assistant_ignore')}
          </button>
          <button onClick={() => void save()} disabled={busy || empty} className="min-h-[44px] px-4 flex items-center gap-2 rounded-lg text-sm font-medium bg-accent-500 text-black disabled:opacity-50">
            {busy && <Loader2 size={16} className="animate-spin" />}
            {busy ? t('assistant_saving') : filing ? t('assistant_file_button') : t('save')}
          </button>
        </div>
      )}
    </section>
  );
}
