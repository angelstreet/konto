import { useEffect, useState } from 'react';
import { ScanText, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { API } from '../../config';
import { useAuthFetch } from '../../useApi';
import { useAmountVisibility } from '../../AmountVisibilityContext';
import { Section } from './parts';

function Pages({ id }: { id: number }) {
  const { t } = useTranslation();
  const authFetch = useAuthFetch();
  const { hideAmounts } = useAmountVisibility();
  const [pages, setPages] = useState<string[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [zoom, setZoom] = useState<number | null>(null);

  useEffect(() => {
    if (hideAmounts) return;
    let gone = false;
    authFetch(`${API}/retirement/documents/${id}/pages`)
      .then(r => { if (!r.ok) throw new Error(String(r.status)); return r.json(); })
      .then(d => { if (!gone) setPages(d.pages); })
      .catch(() => { if (!gone) setFailed(true); });
    return () => { gone = true; };
  }, [id, hideAmounts, authFetch]);

  useEffect(() => {
    if (zoom === null) return;
    const close = (e: KeyboardEvent) => { if (e.key === 'Escape') setZoom(null); };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [zoom]);

  if (hideAmounts) return <p className="text-sm text-muted">{t('retirement_pages_hidden')}</p>;
  if (failed) return <p role="alert" className="text-sm text-red-400">{t('retirement_pages_failed')}</p>;
  if (!pages) return <p className="text-sm text-muted">{t('loading')}</p>;
  return (
    <>
      <div className="flex flex-wrap gap-3">
        {pages.map((src, i) => (
          <button key={i} type="button" onClick={() => setZoom(i)} aria-label={t('retirement_zoom', { page: i + 1 })}
            className="w-36 sm:w-44 rounded-lg overflow-hidden border border-border hover:border-accent-500 transition-colors">
            <img src={src} alt="" className="w-full block" />
          </button>
        ))}
      </div>
      {zoom !== null && (
        <div role="dialog" aria-modal="true" aria-label={t('retirement_page_of', { page: zoom + 1, count: pages.length })}
          className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-6">
          <div className="absolute inset-0 bg-black/70" onClick={() => setZoom(null)} />
          <div className="relative bg-surface border border-border rounded-xl max-w-4xl w-full max-h-full flex flex-col">
            <div className="flex items-center justify-between pl-4 pr-1 py-1">
              <span className="text-sm font-semibold">{t('retirement_page_of', { page: zoom + 1, count: pages.length })}</span>
              <button type="button" autoFocus onClick={() => setZoom(null)} aria-label={t('retirement_close')} title={t('retirement_close')}
                className="w-11 h-11 grid place-items-center text-muted hover:text-white"><X size={20} /></button>
            </div>
            <div className="overflow-auto" tabIndex={0}>
              <img src={pages[zoom]} alt={t('retirement_page_of', { page: zoom + 1, count: pages.length })} className="w-full min-w-[720px] block" />
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/** The pages of the imported PDF, fetched only when the section is opened. */
export default function OriginalPages({ id, count }: { id: number; count: number }) {
  const { t } = useTranslation();
  if (!count) return null;
  return (
    <Section id="original" icon={ScanText} title={t('retirement_original')} value={t('retirement_pages', { count })}>
      <Pages id={id} />
    </Section>
  );
}
