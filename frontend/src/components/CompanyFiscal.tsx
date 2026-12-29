import { API } from '../config';
import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@clerk/clerk-react';
import { Upload, Link2, Trash2, CheckCircle, AlertCircle, Circle, FileText, ExternalLink, X, FolderSearch } from 'lucide-react';
import EyeToggle from './EyeToggle';
import ScopeSelect from './ScopeSelect';
import ConfirmDialog from './ConfirmDialog';
import AlertDialog from './AlertDialog';
import { useAmountVisibility } from '../AmountVisibilityContext';
import { useFilter } from '../FilterContext';
import { activeFirst } from '../lib/company';

const clerkEnabled = !!import.meta.env.VITE_CLERK_PUBLISHABLE_KEY;
// The hosting platform refuses larger request bodies; a Drive link has no such limit.
const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

interface Pair { current: number; previous: number }
interface Extracted {
  companyName: string | null;
  fiscalYear: number | null;
  periodEnd: string | null;
  accountant: string | null;
  accounts: { number: string; label: string; statement: 'actif' | 'passif' | 'resultat'; current: number; previous: number }[];
  keyFigures: Record<string, Pair> | null;
  tax: { forms: string[]; taxGroup: boolean; deficitExercice: number | null; deficitsReportables: number | null } | null;
  legal: { meetingDate: string | null; resultat: number | null; affectation: string | null; dividendes: boolean | null; conventions: string[] } | null;
  portfolio: { valuationDate: string | null; lines: number } | null;
  checks: { name: string; ok: boolean }[];
}
interface DriveFile { id: string; name: string; folder: string; modifiedTime: string | null; likely: boolean; imported: boolean; same_name?: boolean }

interface FiscalDocument {
  id: number;
  company_id: number | null;
  fiscal_year: number | null;
  doc_type: string;
  source: 'upload' | 'drive';
  drive_file_id: string | null;
  filename: string | null;
  extracted: Extracted | null;
}

// The pieces of a year-end file, in the order an accountant delivers them.
const YEAR_FILE = ['comptes_annuels', 'rapport_gestion', 'rapport_special', 'pv_assemblee'] as const;
const KEY_FIGURES = ['chiffreAffaires', 'resultatExploitation', 'resultatNet', 'totalBilan', 'tresorerie', 'capitauxPropres', 'dettesFinancieres', 'comptesCourants'] as const;

const fmt = (n: number) => new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(n);
const fmtDate = (iso: string) => iso.split('-').reverse().join('/');

function useAuthToken() {
  let getToken: (() => Promise<string | null>) | undefined;
  if (clerkEnabled) {
    try {
      getToken = useAuth().getToken;
    } catch {}
  }
  return getToken;
}

export default function CompanyFiscal() {
  const { t } = useTranslation();
  const { hideAmounts, toggleHideAmounts } = useAmountVisibility();
  const { scope, companies } = useFilter();
  const getToken = useAuthToken();
  const fileInput = useRef<HTMLInputElement>(null);

  const [documents, setDocuments] = useState<FiscalDocument[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  // Drive search: null = not asked yet
  const [found, setFound] = useState<{ folder: string; partial?: boolean; files: DriveFile[] } | null>(null);
  // Counts searches, so a late answer for another company or a closed dialog is dropped
  const searchSeq = useRef(0);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [importingId, setImportingId] = useState<string | null>(null);
  const [yearByCompany, setYearByCompany] = useState<Record<number, number>>({});
  const [toDelete, setToDelete] = useState<number | null>(null);
  const [alert, setAlert] = useState<{ title: string; message: string; variant: 'success' | 'error' } | null>(null);

  const companyId = typeof scope === 'number' ? scope : null;
  const mask = (v: string) => (hideAmounts ? <span className="amount-masked">{v}</span> : v);

  const apiFetch = useCallback(async (url: string, opts?: RequestInit) => {
    const headers: Record<string, string> = { ...((opts?.headers as Record<string, string>) || {}) };
    if (clerkEnabled && getToken) {
      const token = await getToken();
      if (token) headers['Authorization'] = `Bearer ${token}`;
    }
    return fetch(url, { ...opts, headers });
  }, [getToken]);

  const load = useCallback(async () => {
    try {
      const res = await apiFetch(`${API}/fiscal/documents`);
      const data = await res.json();
      setDocuments(data.documents || []);
    } catch {
      setDocuments([]);
    } finally {
      setLoading(false);
    }
  }, [apiFetch]);

  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // After an import: say what was read, or why each file was refused.
  const report = (imported: FiscalDocument[], failures: string[]) => {
    if (failures.length > 0) {
      setAlert({ title: t('fiscal_docs_import_failed'), message: failures.join('\n'), variant: 'error' });
    } else if (imported.length > 0) {
      const names = imported.map(d => `${t(`fiscal_doc_${d.doc_type}`)}${d.fiscal_year ? ` ${d.fiscal_year}` : ''}`);
      setAlert({ title: t('fiscal_docs_imported'), message: names.join(', '), variant: 'success' });
    }
    const last = imported.find(d => d.company_id && d.fiscal_year);
    if (last) setYearByCompany(prev => ({ ...prev, [last.company_id!]: last.fiscal_year! }));
  };

  const handleFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;
    setBusy(true);
    const imported: FiscalDocument[] = [];
    const failures: string[] = [];
    for (const file of files) {
      if (file.size > MAX_UPLOAD_BYTES) {
        failures.push(`${file.name} : ${t('fiscal_docs_too_large')}`);
        continue;
      }
      const form = new FormData();
      form.append('file', file);
      if (companyId) form.append('company_id', String(companyId));
      try {
        const res = await apiFetch(`${API}/fiscal/documents/upload`, { method: 'POST', body: form });
        const data = await res.json();
        if (res.ok) imported.push(data.document);
        else failures.push(`${file.name} : ${t(`fiscal_docs_error_${data.code}`, { defaultValue: t('fiscal_docs_error_generic') })}`);
      } catch {
        failures.push(`${file.name} : ${t('fiscal_docs_error_network')}`);
      }
    }
    await load();
    setBusy(false);
    report(imported, failures);
  };

  const handleLink = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await apiFetch(`${API}/fiscal/documents/link`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: linkUrl, company_id: companyId }),
      });
      const data = await res.json();
      if (res.ok) {
        closeLink();
        setLinkUrl('');
        await load();
        report([data.document], []);
      } else {
        report([], [t(`fiscal_docs_error_${data.code}`, { defaultValue: t('fiscal_docs_error_generic') })]);
      }
    } catch {
      report([], [t('fiscal_docs_error_network')]);
    } finally {
      setBusy(false);
    }
  };

  const searchDrive = async () => {
    const seq = ++searchSeq.current;
    setSearching(true);
    setSearchError('');
    try {
      const res = await apiFetch(`${API}/fiscal/documents/drive-search?company_id=${companyId}`);
      const data = await res.json();
      if (seq !== searchSeq.current) return;
      if (res.ok) setFound(data);
      else setSearchError(t(`fiscal_docs_error_${data.code}`, { defaultValue: t('fiscal_docs_error_generic') }));
    } catch {
      if (seq === searchSeq.current) setSearchError(t('fiscal_docs_error_network'));
    } finally {
      if (seq === searchSeq.current) setSearching(false);
    }
  };

  const importFound = async (file: DriveFile) => {
    setImportingId(file.id);
    setSearchError('');
    try {
      const res = await apiFetch(`${API}/fiscal/documents/link`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: `https://drive.google.com/file/d/${file.id}/view`, company_id: companyId }),
      });
      const data = await res.json();
      if (res.ok) {
        setFound(prev => prev && { ...prev, files: prev.files.map(f => (f.id === file.id ? { ...f, imported: true } : f)) });
        await load();
      } else {
        setSearchError(`${file.name} : ${t(`fiscal_docs_error_${data.code}`, { defaultValue: t('fiscal_docs_error_generic') })}`);
      }
    } catch {
      setSearchError(t('fiscal_docs_error_network'));
    } finally {
      setImportingId(null);
    }
  };

  const resetSearch = () => { searchSeq.current++; setFound(null); setSearching(false); setSearchError(''); setShowAll(false); };
  const closeLink = () => { setLinkOpen(false); resetSearch(); };
  // Results belong to one company: forget them when the company changes
  useEffect(() => { resetSearch(); }, [companyId]); // eslint-disable-line react-hooks/exhaustive-deps

  const confirmDelete = async () => {
    const id = toDelete;
    setToDelete(null);
    if (id === null) return;
    await apiFetch(`${API}/fiscal/documents/${id}`, { method: 'DELETE' });
    await load();
  };

  const shown = useMemo(
    () => activeFirst(companies).filter(c => (companyId ? c.id === companyId : true)),
    [companies, companyId],
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-center gap-2">
          <h1 className="text-2xl font-bold">{t('fiscal_title')}</h1>
          <EyeToggle hidden={hideAmounts} onToggle={toggleHideAmounts} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => fileInput.current?.click()}
            disabled={busy}
            className="flex items-center gap-2 px-4 py-2 bg-accent-500 hover:bg-accent-600 text-black font-medium rounded-lg transition-colors disabled:opacity-50"
          >
            <Upload size={18} />
            {busy ? t('fiscal_docs_reading') : t('fiscal_docs_import')}
          </button>
          <input ref={fileInput} type="file" accept="application/pdf,.pdf" multiple className="hidden" onChange={handleFiles} />
          <button
            onClick={() => setLinkOpen(true)}
            disabled={busy}
            className="flex items-center gap-2 px-4 py-2 border border-border hover:bg-surface-hover rounded-lg transition-colors disabled:opacity-50"
          >
            <Link2 size={18} />
            {t('fiscal_docs_drive_link')}
          </button>
          <ScopeSelect />
        </div>
      </div>

      {loading ? (
        <div className="text-center text-muted py-8">{t('loading')}</div>
      ) : (
        shown.map(company => (
          <CompanySection
            key={company.id}
            name={company.name}
            documents={documents.filter(d => d.company_id === company.id)}
            year={yearByCompany[company.id]}
            onYear={y => setYearByCompany(prev => ({ ...prev, [company.id]: y }))}
            onDelete={setToDelete}
            mask={mask}
            showName={shown.length > 1}
          />
        ))
      )}

      {linkOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/50" onClick={closeLink} />
          <form onSubmit={handleLink} className="relative bg-surface border border-border rounded-xl shadow-2xl max-w-lg w-full max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between p-4 border-b border-border">
              <h2 className="text-lg font-bold">{t('fiscal_docs_drive_link')}</h2>
              <button type="button" onClick={closeLink} aria-label={t('cancel')} className="p-1 hover:bg-surface-hover rounded">
                <X size={20} />
              </button>
            </div>
            <div className="p-4 space-y-4 overflow-y-auto">
              <input
                autoFocus
                required
                value={linkUrl}
                onChange={e => setLinkUrl(e.target.value)}
                placeholder="https://drive.google.com/file/d/…"
                aria-label={t('fiscal_docs_drive_link')}
                className="w-full px-3 py-2 bg-background border border-border rounded-lg focus:outline-none focus:border-accent-500"
              />
              <p className="text-sm text-muted">{t('fiscal_docs_drive_hint')}</p>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={closeLink} className="px-4 py-2 border border-border hover:bg-surface-hover rounded-lg">
                  {t('cancel')}
                </button>
                <button type="submit" disabled={busy} className="px-4 py-2 bg-accent-500 hover:bg-accent-600 text-black font-medium rounded-lg disabled:opacity-50">
                  {busy ? t('fiscal_docs_reading') : t('fiscal_docs_read')}
                </button>
              </div>
              <div className="border-t border-border pt-4 space-y-3">
                <button
                  type="button"
                  onClick={searchDrive}
                  disabled={searching || companyId === null}
                  title={companyId === null ? t('fiscal_docs_drive_search_pick') : undefined}
                  className="flex items-center gap-2 px-4 py-2 border border-border hover:bg-surface-hover rounded-lg transition-colors disabled:opacity-50"
                >
                  <FolderSearch size={18} />
                  {searching ? t('fiscal_docs_drive_searching') : t('fiscal_docs_drive_search')}
                </button>
                {companyId === null && <p className="text-sm text-muted">{t('fiscal_docs_drive_search_pick')}</p>}
                {searchError && <p className="text-sm text-red-400" role="alert">{searchError}</p>}
                {found && (() => {
                  const likely = found.files.filter(f => f.likely);
                  const list = showAll ? found.files : likely;
                  return (
                    <div className="space-y-2">
                      <p className="text-sm text-muted">
                        {t('fiscal_docs_drive_found', { count: likely.length, folder: found.folder })}
                        {found.partial && ` ${t('fiscal_docs_drive_partial')}`}
                      </p>
                      <ul className="divide-y divide-border border border-border rounded-lg">
                        {list.map(f => (
                          <li key={f.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                            <FileText size={16} className="text-muted shrink-0" />
                            <span className="truncate" title={`${f.folder} / ${f.name}`}>{f.name}</span>
                            {f.same_name && !f.imported && <span className="text-muted whitespace-nowrap">{t('fiscal_docs_drive_same_name')}</span>}
                            {f.imported ? (
                              <span className="ml-auto flex items-center gap-1 text-muted whitespace-nowrap">
                                <CheckCircle size={14} /> {t('fiscal_docs_present')}
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => importFound(f)}
                                disabled={importingId !== null}
                                className="ml-auto px-3 py-1 border border-border hover:bg-surface-hover rounded-lg whitespace-nowrap disabled:opacity-50"
                              >
                                {importingId === f.id ? t('fiscal_docs_reading') : t('fiscal_docs_read')}
                              </button>
                            )}
                          </li>
                        ))}
                        {list.length === 0 && <li className="px-3 py-2 text-sm text-muted">{t('fiscal_docs_drive_none')}</li>}
                      </ul>
                      {found.files.length > likely.length && (
                        <button type="button" onClick={() => setShowAll(v => !v)} className="text-sm text-accent-500 hover:underline">
                          {showAll ? t('fiscal_docs_drive_likely_only') : t('fiscal_docs_drive_show_all', { count: found.files.length })}
                        </button>
                      )}
                    </div>
                  );
                })()}
              </div>
            </div>
          </form>
        </div>
      )}

      <AlertDialog
        open={alert !== null}
        title={alert?.title ?? ''}
        message={alert?.message ?? ''}
        variant={alert?.variant}
        onClose={() => setAlert(null)}
      />
      <ConfirmDialog
        open={toDelete !== null}
        title={t('confirm_delete')}
        message={t('fiscal_docs_confirm_delete')}
        confirmLabel={t('delete')}
        variant="danger"
        onConfirm={confirmDelete}
        onCancel={() => setToDelete(null)}
      />
    </div>
  );
}

interface SectionProps {
  name: string;
  documents: FiscalDocument[];
  year: number | undefined;
  onYear: (year: number) => void;
  onDelete: (id: number) => void;
  mask: (v: string) => React.ReactNode;
  showName: boolean;
}

function CompanySection({ name, documents, year, onYear, onDelete, mask, showName }: SectionProps) {
  const { t } = useTranslation();
  const years = [...new Set(documents.map(d => d.fiscal_year).filter((y): y is number => y !== null))].sort((a, b) => b - a);
  const selected = year && years.includes(year) ? year : years[0];
  const ofYear = documents.filter(d => d.fiscal_year === selected || (d.fiscal_year === null && selected === years[0]));
  const accounts = ofYear.find(d => d.doc_type === 'comptes_annuels')?.extracted ?? null;
  const has = (type: string) =>
    ofYear.some(d => d.doc_type === type) || (type === 'pv_assemblee' && ofYear.some(d => d.doc_type === 'affectation_resultat'));
  const legal = ofYear.map(d => d.extracted?.legal).find(l => l && (l.meetingDate || l.affectation));
  const conventions = ofYear.find(d => d.doc_type === 'rapport_special')?.extracted?.legal?.conventions ?? [];
  const reconciled = accounts ? accounts.checks.length > 0 && accounts.checks.every(c => c.ok) : false;

  return (
    <section className="space-y-4">
      {showName && <h2 className="text-lg font-semibold">{name}</h2>}

      {documents.length === 0 ? (
        <div className="bg-surface border border-border rounded-xl text-center py-10 px-4 text-muted">
          <FileText size={40} className="mx-auto mb-3 opacity-30" />
          <p>{t('fiscal_docs_empty')}</p>
          <p className="text-sm">{t('fiscal_docs_empty_hint')}</p>
        </div>
      ) : (
        <>
          {years.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {years.map(y => (
                <button
                  key={y}
                  onClick={() => onYear(y)}
                  className={`px-3 py-1.5 rounded-full text-sm font-medium transition-colors ${
                    y === selected ? 'bg-accent-500 text-black' : 'bg-surface border border-border hover:bg-surface-hover text-muted'
                  }`}
                >
                  {y}
                </button>
              ))}
            </div>
          )}

          {accounts?.keyFigures && (
            <>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                <span className={`flex items-center gap-1.5 ${reconciled ? 'text-green-400' : 'text-orange-400'}`}>
                  {reconciled ? <CheckCircle size={16} /> : <AlertCircle size={16} />}
                  {reconciled ? t('fiscal_docs_reconciled') : t('fiscal_docs_not_reconciled')}
                </span>
                <span className="text-muted">
                  {[
                    accounts.periodEnd && `${t('fiscal_docs_closing')} ${fmtDate(accounts.periodEnd)}`,
                    accounts.accountant,
                    `${accounts.accounts.length} ${t('fiscal_docs_accounts')}`,
                  ].filter(Boolean).join(' · ')}
                </span>
              </div>

              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                {KEY_FIGURES.map(key => {
                  const pair = accounts.keyFigures![key];
                  if (!pair) return null;
                  return (
                    <div key={key} className="bg-surface border border-border rounded-xl p-4 min-w-0">
                      <div className="text-muted text-sm mb-1 truncate">{t(`fiscal_kf_${key}`)}</div>
                      <div className={`text-xl font-bold font-mono tabular-nums truncate ${pair.current < 0 ? 'text-red-400' : ''}`}>
                        {mask(fmt(pair.current))}
                      </div>
                      <div className="text-xs text-muted font-mono tabular-nums truncate">
                        {selected ? `${selected - 1} : ` : ''}{mask(fmt(pair.previous))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
            <div className="bg-surface border border-border rounded-xl p-4">
              <h3 className="font-medium mb-3">{t('fiscal_docs_year_file')} {selected}</h3>
              <ul className="space-y-2 text-sm">
                {YEAR_FILE.map(type => (
                  <li key={type} className="flex items-center gap-2">
                    {has(type) ? <CheckCircle size={16} className="text-green-400 flex-shrink-0" /> : <Circle size={16} className="text-muted flex-shrink-0" />}
                    <span className="truncate">{t(`fiscal_doc_${type}`)}</span>
                    <span className="ml-auto text-muted whitespace-nowrap">{has(type) ? t('fiscal_docs_present') : t('fiscal_docs_missing')}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="bg-surface border border-border rounded-xl p-4">
              <h3 className="font-medium mb-3">{t('fiscal_docs_tax_legal')}</h3>
              <dl className="space-y-2 text-sm">
                {accounts?.tax && accounts.tax.forms.length > 0 && (
                  <Row label={t('fiscal_docs_forms')} value={accounts.tax.forms.join(', ')} />
                )}
                {accounts?.tax && (
                  <Row label={t('fiscal_docs_tax_group')} value={accounts.tax.taxGroup ? t('yes') : t('no')} />
                )}
                {accounts?.tax?.deficitsReportables != null && (
                  <Row label={t('fiscal_docs_deficits')} value={mask(fmt(accounts.tax.deficitsReportables))} />
                )}
                {legal?.meetingDate && <Row label={t('fiscal_docs_meeting')} value={fmtDate(legal.meetingDate)} />}
                {legal?.affectation && <Row label={t('fiscal_docs_allocation')} value={legal.affectation} />}
                {legal?.dividendes === false && <Row label={t('fiscal_docs_dividends')} value={t('fiscal_docs_none')} />}
                {conventions.length > 0 && <Row label={t('fiscal_docs_conventions')} value={String(conventions.length)} />}
              </dl>
              {!accounts?.tax && !legal && conventions.length === 0 && (
                <p className="text-sm text-muted">{t('fiscal_docs_nothing_read')}</p>
              )}
            </div>
          </div>

          <div className="bg-surface border border-border rounded-xl overflow-hidden">
            <table className="w-full text-sm table-fixed">
              <tbody>
                {ofYear.map(d => (
                  <tr key={d.id} className="border-b border-border last:border-0 hover:bg-surface-hover">
                    <td className="p-3 sm:w-1/3 truncate" title={d.filename ?? ''}>{t(`fiscal_doc_${d.doc_type}`)}</td>
                    <td className="p-3 text-muted truncate hidden sm:table-cell">{d.filename}</td>
                    <td className="p-3 w-20 text-right whitespace-nowrap">
                      {d.drive_file_id && (
                        <a
                          href={`https://drive.google.com/file/d/${d.drive_file_id}/view`}
                          target="_blank"
                          rel="noreferrer"
                          title={t('fiscal_docs_open_drive')}
                          aria-label={t('fiscal_docs_open_drive')}
                          className="inline-block p-1 text-muted hover:text-white"
                        >
                          <ExternalLink size={16} />
                        </a>
                      )}
                      <button onClick={() => onDelete(d.id)} title={t('delete')} aria-label={t('delete')} className="p-1 text-muted hover:text-red-400">
                        <Trash2 size={16} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {accounts && accounts.accounts.length > 0 && (
            <details className="bg-surface border border-border rounded-xl">
              <summary className="p-4 cursor-pointer font-medium">{t('fiscal_docs_account_detail')}</summary>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-muted text-left border-y border-border">
                      <th className="p-2 pl-4 font-normal">{t('fiscal_docs_account')}</th>
                      <th className="p-2 font-normal text-right">{selected}</th>
                      <th className="p-2 pr-4 font-normal text-right">{selected ? selected - 1 : ''}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(['actif', 'passif', 'resultat'] as const).map(statement => {
                      const lines = accounts.accounts.filter(a => a.statement === statement);
                      if (lines.length === 0) return null;
                      return [
                        <tr key={statement} className="bg-white/5">
                          <td colSpan={3} className="p-2 pl-4 font-medium">{t(`fiscal_docs_${statement}`)}</td>
                        </tr>,
                        ...lines.map(a => (
                          <tr key={`${statement}${a.number}${a.label}`} className="border-b border-border last:border-0">
                            <td className="p-2 pl-4 whitespace-nowrap max-w-[220px] sm:max-w-none truncate">
                              <span className="font-mono text-muted mr-2">{a.number}</span>{a.label}
                            </td>
                            <td className="p-2 text-right font-mono tabular-nums whitespace-nowrap">{mask(fmt(a.current))}</td>
                            <td className="p-2 pr-4 text-right font-mono tabular-nums whitespace-nowrap text-muted">{mask(fmt(a.previous))}</td>
                          </tr>
                        )),
                      ];
                    })}
                  </tbody>
                </table>
              </div>
            </details>
          )}
        </>
      )}
    </section>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-baseline gap-3">
      <dt className="text-muted whitespace-nowrap">{label}</dt>
      <dd className="ml-auto text-right truncate">{value}</dd>
    </div>
  );
}
