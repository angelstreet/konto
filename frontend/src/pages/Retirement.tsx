import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, CircleAlert, FileText, LoaderCircle, Trash2, Upload } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { API } from '../config';
import { useAuthFetch } from '../useApi';
import { useAmountVisibility } from '../AmountVisibilityContext';
import ConfirmDialog from '../components/ConfirmDialog';
import CountryMark from '../components/CountryMark';
import EyeToggle from '../components/EyeToggle';
import IconTile from '../components/IconTile';
import { Sections, useFormats } from '../components/retirement/parts';
import OriginalPages from '../components/retirement/OriginalPages';
import { FrenchDetails, FrenchSummary } from '../components/retirement/FrenchPension';
import { availableInterest, SwissDetails, SwissSummary, type Interest } from '../components/retirement/SwissPension';
import type { PensionCountry, StoredPensionDocument } from '../lib/pension';

const COUNTRIES: PensionCountry[] = ['FR', 'CH'];
const ERRORS = ['not_pdf', 'too_large', 'too_many_pages', 'unknown_document', 'incomplete'];

// Kept in component state only: useApi would write the insurance number to the browser's storage.
export default function Retirement() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const authFetch = useAuthFetch();
  const f = useFormats();
  const { hideAmounts, toggleHideAmounts } = useAmountVisibility();
  const [documents, setDocuments] = useState<StoredPensionDocument[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [country, setCountry] = useState<PensionCountry | null>(null);
  const [chosen, setChosen] = useState<number | null>(null);
  const [interest, setInterest] = useState<Interest>('with');
  const [reading, setReading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const load = useCallback(async (): Promise<StoredPensionDocument[]> => {
    const res = await authFetch(`${API}/retirement/documents`);
    if (!res.ok) throw new Error(String(res.status));
    const list = (await res.json()).documents;
    setDocuments(list);
    setFailed(false);
    return list;
  }, [authFetch]);

  useEffect(() => { load().catch(() => setFailed(true)); }, [load]);

  // The tab with the newest import, until the user picks one.
  const tab = country ?? (documents?.length ? documents.reduce((a, b) => (b.id > a.id ? b : a)).country : 'FR');
  const ofCountry = (documents ?? []).filter(d => d.country === tab);
  const current = ofCountry.find(d => d.id === chosen) ?? ofCountry[0];
  const details = current?.details;
  const shownInterest = details?.country === 'CH' ? availableInterest(details, interest) : interest;
  const source = t(tab === 'FR' ? 'retirement_source_fr' : 'retirement_source_ch');

  const importFile = async (file: File) => {
    setError(null);
    setReading(t('retirement_preparing'));
    try {
      const { readPdf } = await import('../lib/documentReader');
      const pages = await readPdf(file, tab === 'CH' ? 'deu' : 'fra', (page, count) => setReading(t('retirement_reading', { page, count })));
      setReading(t('retirement_saving'));
      const res = await authFetch(`${API}/retirement/documents`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pages }),
      });
      const answer = await res.json().catch(() => ({}));
      if (!res.ok) throw Object.assign(new Error(answer.error), { code: res.status === 501 ? 'demo' : answer.code });
      await load();
      setCountry(answer.document.country);
      setChosen(answer.document.id);
    } catch (e: any) {
      setError(e?.code === 'demo' ? 'demo' : ERRORS.includes(e?.code) ? e.code : 'failed');
    } finally {
      setReading(null);
    }
  };

  const remove = async () => {
    setDeleting(false);
    setError(null);
    try {
      const res = await authFetch(`${API}/retirement/documents/${current.id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error(String(res.status));
      setCountry(tab);
      await load();
    } catch {
      setError('delete');
    }
  };

  const importButton = (
    <button type="button" disabled={!!reading} onClick={() => input.current?.click()}
      className="inline-flex items-center justify-center gap-2 px-4 min-h-[44px] rounded-lg bg-accent-500 hover:bg-accent-600 text-black text-sm font-semibold whitespace-nowrap transition-colors disabled:opacity-50">
      <Upload size={16} aria-hidden />{t(current ? 'retirement_update' : 'retirement_import')}
    </button>
  );

  return (
    <div>
      <div className="flex items-center gap-1 mb-2 h-10">
        <button onClick={() => navigate('/more')} aria-label={t('more')} className="md:hidden text-muted hover:text-white transition-colors p-1 -ml-1 flex-shrink-0">
          <ArrowLeft size={20} />
        </button>
        <h1 className="text-xl font-semibold whitespace-nowrap">{t('nav_retirement')}</h1>
        <EyeToggle hidden={hideAmounts} onToggle={toggleHideAmounts} />
      </div>

      <input ref={input} type="file" accept=".pdf,application/pdf" className="hidden" aria-label={t('retirement_import')}
        onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; if (file) importFile(file); }} />

      {failed && !documents ? (
        <div role="alert" className="bg-surface rounded-xl border border-border p-6 text-center">
          <p className="text-sm mb-4">{t('retirement_load_failed')}</p>
          <button type="button" onClick={() => { setFailed(false); load().catch(() => setFailed(true)); }}
            className="px-4 min-h-[44px] rounded-lg border border-border text-sm hover:bg-surface-hover">{t('retirement_retry')}</button>
        </div>
      ) : !documents ? (
        <p className="text-sm text-muted">{t('loading')}</p>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <div role="group" aria-label={t('retirement_country')} className="flex rounded-lg border border-border overflow-hidden">
              {COUNTRIES.map(code => (
                <button key={code} type="button" aria-pressed={tab === code} disabled={!!reading} onClick={() => { setCountry(code); setChosen(null); setError(null); }}
                  className={`flex items-center gap-2 px-4 min-h-[44px] text-sm transition-colors ${tab === code ? 'bg-accent-500/15 text-accent-400 font-semibold' : 'text-muted hover:bg-surface-hover'}`}>
                  <CountryMark code={code} />{t(`retirement_country_${code.toLowerCase()}`)}
                </button>
              ))}
            </div>
            {tab === 'CH' && current && (
              <p className="text-[13px] text-muted"><b className="font-semibold text-white">{t('retirement_pillar_2')}</b> {t('retirement_pillar_1')}</p>
            )}
          </div>

          {details?.country === 'CH' && <SwissSummary cert={details} interest={shownInterest} onInterest={setInterest} />}
          {details?.country === 'FR' && <FrenchSummary key={current.id} statement={details} />}

          <section className="bg-surface rounded-xl border border-border overflow-hidden">
            {current ? (
              <div className="p-4 sm:px-5 flex flex-wrap items-center gap-3">
                <IconTile icon={FileText} />
                <div className="min-w-0 mr-auto">
                  <h2 className="text-sm font-semibold">Document · {source}</h2>
                  <p className="text-[13px] text-muted">{t(tab === 'FR' ? 'retirement_document_fr' : 'retirement_document_ch')}{ofCountry.length === 1 && ` · ${f.date(current.effective_on)}`}</p>
                </div>
                {ofCountry.length > 1 && (
                  <select aria-label={t('retirement_document_date')} value={current.id} onChange={e => setChosen(Number(e.target.value))}
                    className="bg-surface-hover border border-border rounded-lg px-3 min-h-[44px] text-sm">
                    {ofCountry.map(d => {
                      const twin = ofCountry.some(o => o.id !== d.id && o.effective_on === d.effective_on);
                      const contract = d.details.country === 'CH' ? d.details.contract : null;
                      return <option key={d.id} value={d.id}>{f.date(d.effective_on)}{twin && contract && ` · ${contract}`}</option>;
                    })}
                  </select>
                )}
                {importButton}
                <button type="button" disabled={!!reading} onClick={() => setDeleting(true)} aria-label={t('retirement_delete')} title={t('retirement_delete')}
                  className="w-11 h-11 grid place-items-center text-muted hover:text-red-400 transition-colors disabled:opacity-50"><Trash2 size={18} /></button>
              </div>
            ) : (
              <div className="p-8 flex flex-col items-center text-center gap-2">
                <IconTile icon={FileText} />
                <h2 className="text-base font-semibold">{t('retirement_empty')}</h2>
                <p className="text-[13px] text-muted mb-4">{source} · {t(tab === 'FR' ? 'retirement_document_fr' : 'retirement_document_ch')} · PDF</p>
                {importButton}
              </div>
            )}
            <div aria-live="polite">
              {reading && (
                <p className="px-4 sm:px-5 pb-4 text-[13px] text-muted flex items-center justify-center gap-2">
                  <LoaderCircle size={16} className="animate-spin" aria-hidden />{reading} {t('retirement_on_device')}
                </p>
              )}
            </div>
            {error && <p role="alert" className="px-4 sm:px-5 pb-4 text-sm text-red-400 flex items-center justify-center gap-2"><CircleAlert size={16} className="flex-shrink-0" aria-hidden />{t(`retirement_error_${error}`)}</p>}
            {!!details?.unread.length && (
              <p className="px-4 sm:px-5 pb-4 text-[13px] text-muted flex items-center gap-2"><CircleAlert size={16} className="flex-shrink-0" aria-hidden />{t('retirement_unread')}</p>
            )}
            {details?.country === 'CH' && details.unchecked.length > 0 && (
              <p className="px-4 sm:px-5 pb-4 text-[13px] text-muted">{t('retirement_unchecked', { list: details.unchecked.map(k => t(`retirement_unchecked_${k}`)).join(', ') })}</p>
            )}
            {current && (
              <Sections key={current.id}>
                {details?.country === 'CH' && <SwissDetails cert={details} interest={shownInterest} />}
                {details?.country === 'FR' && <FrenchDetails statement={details} />}
                <OriginalPages id={current.id} count={current.page_count} />
              </Sections>
            )}
          </section>
        </div>
      )}

      <ConfirmDialog open={deleting} variant="danger" title={t('retirement_delete')} message={t('retirement_delete_message')}
        confirmLabel={t('delete')} onConfirm={remove} onCancel={() => setDeleting(false)} />
    </div>
  );
}
