import { API } from '../config';
import { useTranslation } from 'react-i18next';
import {
  Building2, Plus, Pencil, Trash2, Link, Unlink, Search, ChevronDown, ChevronRight, Info, X, MoreVertical,
  RefreshCw, Cloud, CalendarX, RotateCcw, FolderOpen,
} from 'lucide-react';
import { useState, useRef, useEffect } from 'react';
import { useApi, invalidateApi, useAuthFetch } from '../useApi';
import ConfirmDialog from '../components/ConfirmDialog';
import { useAmountVisibility } from '../AmountVisibilityContext';
import EyeToggle from '../components/EyeToggle';
import DriveFolderPickerModal from '../components/DriveFolderPickerModal';
import { usePreferences } from '../PreferencesContext';
import { useFilter } from '../FilterContext';
import { formatAmount } from '../lib/money';
import { activeFirst, formatCeasedDate, todayIso } from '../lib/company';

interface Company {
  id: number;
  name: string;
  siren: string | null;
  legal_form: string | null;
  address: string | null;
  naf_code: string | null;
  capital: number | null;
  ceased_at: string | null;
}

interface BankAccount {
  id: number;
  name: string;
  custom_name: string | null;
  bank_name: string | null;
  balance: number;
  company_id: number;
  account_number: string | null;
  iban: string | null;
  type: string | null;
}

export default function CompanyPage() {
  const { t } = useTranslation();
  const authFetch = useAuthFetch();
  const { data: companies, loading: loadingCompanies, refetch: refetchCompanies } = useApi<Company[]>(`${API}/companies`);
  const { data: accounts, loading: loadingAccounts, refetch: refetchAccounts } = useApi<BankAccount[]>(`${API}/bank/accounts`);
  const { refetchCompanies: refetchPickerCompanies } = useFilter();
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [linkingCompanyId, setLinkingCompanyId] = useState<number | null>(null);
  const [selectedLinkIds, setSelectedLinkIds] = useState<Set<number>>(new Set());
  const [form, setForm] = useState({ name: '', siren: '', legal_form: '', address: '', naf_code: '', capital: '', date_creation: '' });
  const [searchResults, setSearchResults] = useState<any[]>([]);
  const [showSearch, setShowSearch] = useState(false);
  const [selectedCompanyInfo, setSelectedCompanyInfo] = useState<any>(null);
  const searchTimeout = useRef<any>(null);
  const { hideAmounts: allAmountsHidden, toggleHideAmounts: toggleAllAmountsHidden } = useAmountVisibility();
  const [expandedCards, setExpandedCards] = useState<Set<number>>(new Set());
  const [confirmAction, setConfirmAction] = useState<{
    title: string;
    message: string;
    onConfirm: () => void;
  } | null>(null);

  const toggleCard = (id: number) => {
    setExpandedCards(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };
  // Mobile detection handled via Tailwind responsive classes

  const loading = loadingCompanies || loadingAccounts;

  const refetchAll = () => {
    invalidateApi(`${API}/dashboard`);
    refetchCompanies();
    refetchPickerCompanies();
    refetchAccounts();
  };

  const resetForm = () => setForm({ name: '', siren: '', legal_form: '', address: '', naf_code: '', capital: '', date_creation: '' });

  const searchCompany = async (q: string) => {
    if (q.length < 2) { setSearchResults([]); setShowSearch(false); return; }
    clearTimeout(searchTimeout.current);
    searchTimeout.current = setTimeout(async () => {
      const res = await authFetch(`${API}/companies/search?q=${encodeURIComponent(q)}`);
      const data = await res.json();
      setSearchResults(data.results || []);
      setShowSearch(true);
    }, 300);
  };

  const [enrichedInfo, setEnrichedInfo] = useState<any>(null);
  const [enrichLoading, setEnrichLoading] = useState(false);
  const [showDetails, setShowDetails] = useState(true);
  const [viewingCompanyId, setViewingCompanyId] = useState<number | null>(null);
  const [viewingCache, setViewingCache] = useState<Record<number, any>>({});
  const [viewingLoading, setViewingLoading] = useState(false);

  const selectSearchResult = async (r: any) => {
    setForm({
      name: r.name || '',
      siren: r.siren || '',
      legal_form: r.legal_form || '',
      address: r.address || '',
      naf_code: r.naf_code || '',
      capital: '',
      date_creation: r.date_creation || '',
    });
    setSelectedCompanyInfo(r);
    setShowSearch(false);
    setSearchResults([]);
    setShowDetails(true);

    // Fetch enriched info (TVA, capital, RCS, etc.)
    if (r.siren) {
      setEnrichLoading(true);
      try {
        const res = await authFetch(`${API}/companies/info/${r.siren}`);
        if (res.ok) {
          const data = await res.json();
          setEnrichedInfo(data);
          // Auto-fill form with enriched data
          setForm(prev => ({
            ...prev,
            capital: data.capital_social ? String(data.capital_social) : prev.capital,
            legal_form: data.legal_form || prev.legal_form,
            address: data.address || prev.address,
          }));
        }
      } catch {}
      setEnrichLoading(false);
    }
  };

  const startCreate = () => {
    resetForm();
    setEditingId(null);
    setSelectedCompanyInfo(null);
    setShowForm(true);
  };

  const startEdit = (c: Company) => {
    setForm({
      name: c.name,
      siren: c.siren || '',
      legal_form: c.legal_form || '',
      address: c.address || '',
      naf_code: c.naf_code || '',
      capital: c.capital ? String(c.capital) : '',
      date_creation: '',
    });
    setEditingId(c.id);
    setShowForm(true);
  };

  const saveCompany = async () => {
    const body = {
      name: form.name,
      siren: form.siren || null,
      legal_form: form.legal_form || null,
      address: form.address || null,
      naf_code: form.naf_code || null,
      capital: form.capital ? parseFloat(form.capital) : null,
    };

    if (editingId) {
      await authFetch(`${API}/companies/${editingId}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      });
    } else {
      await authFetch(`${API}/companies`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
    }
    setShowForm(false);
    setEditingId(null);
    resetForm();
    refetchAll();
  };

  const deleteCompany = (id: number) => {
    setConfirmAction({
      title: t('delete'),
      message: t('confirm_delete_company'),
      onConfirm: async () => {
        setConfirmAction(null);
        await authFetch(`${API}/companies/${id}`, { method: 'DELETE' });
        refetchAll();
      },
    });
  };

  const [ceasing, setCeasing] = useState<{ company: Company; date: string } | null>(null);
  const [ceaseError, setCeaseError] = useState(false);

  const openCease = (c: Company) => {
    setCeaseError(false);
    setCeasing({ company: c, date: c.ceased_at || todayIso() });
  };

  const saveCeasedAt = async (date: string | null) => {
    if (!ceasing) return;
    setCeaseError(false);
    try {
      const res = await authFetch(`${API}/companies/${ceasing.company.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ ceased_at: date }),
      });
      if (!res.ok) throw new Error(String(res.status));
      setCeasing(null);
      refetchAll();
    } catch {
      setCeaseError(true);
    }
  };

  const linkAccounts = async (accountIds: number[], companyId: number) => {
    await Promise.all(accountIds.map(id =>
      authFetch(`${API}/bank/accounts/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ company_id: companyId }),
      })
    ));
    setLinkingCompanyId(null);
    setSelectedLinkIds(new Set());
    refetchAll();
  };

  const toggleLinkId = (id: number) => {
    setSelectedLinkIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const unlinkAllAccounts = (companyId: number) => {
    setConfirmAction({
      title: t('unlink_all'),
      message: t('confirm_unlink_all'),
      onConfirm: async () => {
        setConfirmAction(null);
        await authFetch(`${API}/companies/${companyId}/unlink-all`, { method: 'POST' });
        refetchAll();
      },
    });
  };

  const loadDriveStatuses = async (companyList: Company[]) => {
    if (!companyList.length) return;
    const results = await Promise.all(
      companyList.map(async (c) => {
        const res = await authFetch(`${API}/drive/status?company_id=${c.id}`);
        const data = await res.json();
        return [c.id, data] as [number, any];
      })
    );
    setDriveStatuses(Object.fromEntries(results));
  };

  useEffect(() => {
    if (companies?.length) loadDriveStatuses(companies);
  }, [companies]);

  const linkDrive = async (companyId: number) => {
    const res = await authFetch(`${API}/drive/connect`, {
      method: 'POST',
      body: JSON.stringify({ company_id: companyId, return_to: window.location.pathname }),
    });
    const data = await res.json();
    if (data.url) window.location.href = data.url;
    else if (companies) loadDriveStatuses(companies);
  };

  const disconnectDrive = async (companyId: number) => {
    if (!confirm(t('disconnect_drive_confirm'))) return;
    await authFetch(`${API}/drive/disconnect?company_id=${companyId}`, { method: 'DELETE' });
    setManagingDriveId(null);
    if (companies) loadDriveStatuses(companies);
  };


  const handleFolderSelected = async (companyId: number, folderId: string | null, folderPath: string | null) => {
    await authFetch(`${API}/drive/folder`, {
      method: 'PATCH',
      body: JSON.stringify({ company_id: companyId, folder_id: folderId, folder_name: folderPath }),
    });
    setShowFolderPickerFor(null);
    if (companies) loadDriveStatuses(companies);
  };

  const toggleViewDetails = async (c: Company) => {
    if (viewingCompanyId === c.id) {
      setViewingCompanyId(null);
      return;
    }
    setViewingCompanyId(c.id);
    if (!viewingCache[c.id] && c.siren) {
      setViewingLoading(true);
      try {
        const res = await authFetch(`${API}/companies/info/${c.siren}`);
        if (res.ok) {
          const data = await res.json();
          setViewingCache(prev => ({ ...prev, [c.id]: data }));
        }
      } catch {}
      setViewingLoading(false);
    }
  };

  const linkedAccounts = (companyId: number) => (accounts || []).filter(a => a.company_id === companyId);
  const unlinkedAccounts = (accounts || []).filter(a => !a.company_id);

  // Fix duplicate name pattern: "X (X)" → "X"
  const cleanName = (name: string) => {
    const match = name.match(/^(.+?)\s*\(\1\)$/);
    return match ? match[1] : name;
  };

  const [expandedAccounts, setExpandedAccounts] = useState<Set<number>>(new Set());
  const [driveStatuses, setDriveStatuses] = useState<Record<number, { connected: boolean; folder_path?: string | null }>>({});
  const [managingDriveId, setManagingDriveId] = useState<number | null>(null);
  const [showFolderPickerFor, setShowFolderPickerFor] = useState<number | null>(null);

  const toggleAccount = (id: number) => {
    setExpandedAccounts(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const abbreviateLegalForm = (form: string): string => {
    const abbrevs: Record<string, string> = {
      'Société civile immobilière': 'SCI',
      'Société par actions simplifiée': 'SAS',
      'Société par actions simplifiée unipersonnelle': 'SASU',
      'Société à responsabilité limitée': 'SARL',
      'Entreprise individuelle': 'EI',
      'Auto-entrepreneur': 'AE',
    };
    return abbrevs[form] || form;
  };

  // Amounts are stored in EUR; show them in the user's display currency.
  const { formatCurrency: formatBalance } = usePreferences();

  const legalForms = ['SARL', 'SAS', 'SASU', 'EURL', 'SA', 'SCI', 'Auto-entrepreneur', 'EI', 'Autre'];

  function CompanyOverflowMenu({ onDetails, onEdit, onLinkAccount, onUnlinkAll, onDelete, onLinkDrive, onCease, ceased, hasLinked, driveConnected, t: tr }: {
    onDetails: () => void; onEdit: () => void; onLinkAccount: () => void; onUnlinkAll: () => void; onDelete: () => void; onLinkDrive: () => void; onCease: () => void; ceased: boolean; hasLinked: boolean; driveConnected: boolean; t: (k: string) => string;
  }) {
    const [open, setOpen] = useState(false);
    const ref = useRef<HTMLDivElement>(null);
    useEffect(() => {
      if (!open) return;
      const handler = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
      document.addEventListener('mousedown', handler);
      return () => document.removeEventListener('mousedown', handler);
    }, [open]);
    const items = [
      { label: tr('details'), onClick: onDetails, icon: <Info size={14} /> },
      { label: tr('edit'), onClick: onEdit, icon: <Pencil size={14} /> },
      { label: tr('link_account') || 'Lier un compte', onClick: onLinkAccount, icon: <Link size={14} /> },
      { label: driveConnected ? 'Drive' : tr('link_folder'), onClick: onLinkDrive, icon: <Cloud size={14} className={driveConnected ? 'text-accent-400' : ''} />, active: driveConnected },
      ...(hasLinked ? [{ label: tr('unlink_all') || 'Tout détacher', onClick: onUnlinkAll, icon: <Unlink size={14} /> }] : []),
      { label: tr(ceased ? 'cessation_edit' : 'cessation_declare'), onClick: onCease, icon: <CalendarX size={14} /> },
      { label: tr('delete'), onClick: onDelete, icon: <Trash2 size={14} />, danger: true },
    ];
    return (
      <div ref={ref} className="relative">
        <button onClick={() => setOpen(o => !o)} className="text-muted hover:text-white p-2 transition-colors"><MoreVertical size={16} /></button>
        {open && (
          <div className="absolute right-0 top-full mt-1 z-50 bg-surface border border-border rounded-lg shadow-lg py-1 w-max min-w-[160px]">
            {items.map((item, i) => (
              <button key={i} onClick={() => { setOpen(false); item.onClick(); }}
                className={`w-full flex items-center gap-2 px-3 py-2 text-sm text-left whitespace-nowrap transition-colors ${
                  (item as any).danger ? 'text-red-400 hover:bg-red-500/10' : 'text-muted hover:text-white hover:bg-white/5'
                }`}>
                {item.icon} {item.label}
                {(item as any).active && <span role="img" aria-label={tr('connected')} title={tr('connected')} className="ml-auto w-1.5 h-1.5 rounded-full bg-accent-400" />}
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  if (loading) return <div className="text-center text-muted py-8">Loading...</div>;

  return (
    <div>
      <div className="flex items-center justify-between gap-2 mb-2 h-10">
        <div className="flex items-center gap-2 min-w-0">
          <h1 className="text-xl font-semibold whitespace-nowrap">{t('nav_companies')}</h1>
          <EyeToggle hidden={allAmountsHidden} onToggle={toggleAllAmountsHidden} />
        </div>
        <div className="flex items-center gap-1 flex-shrink-0">
          <button
            onClick={startCreate}
            className="flex items-center justify-center gap-2 rounded-lg text-sm font-medium transition-colors bg-accent-500 text-black px-2.5 py-2.5 md:px-4 md:py-2"
          >
            <Plus size={16} />
            <span className="hidden md:inline">{t('add_company')}</span>
          </button>
        </div>
      </div>

      {/* Company form */}
      {showForm && (
        <div className="bg-surface rounded-xl border border-border p-3.5 mb-3">
          <h2 className="text-sm font-medium text-muted uppercase tracking-wide mb-2">
            {editingId ? t('edit_company') : t('new_company')}
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="relative col-span-full">
              <div className="flex items-center bg-black/30 border border-border rounded-lg px-3 py-2">
                <Search size={14} className="text-muted mr-2 flex-shrink-0" />
                <input
                  placeholder={t('search_or_enter_company')}
                  value={form.name}
                  onChange={e => { setForm({ ...form, name: e.target.value }); searchCompany(e.target.value); }}
                  onFocus={() => searchResults.length > 0 && setShowSearch(true)}
                  className="bg-transparent text-sm w-full outline-none"
                  autoComplete="off"
                />
              </div>
              {showSearch && searchResults.length > 0 && (
                <div className="absolute z-10 w-full mt-1 bg-surface border border-border rounded-lg shadow-xl max-h-60 overflow-y-auto">
                  {searchResults.map((r, i) => (
                    <button
                      key={i}
                      onClick={() => selectSearchResult(r)}
                      className="w-full text-left px-3 py-2.5 hover:bg-white/10 border-b border-border last:border-0"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-medium text-sm">{r.name}</span>
                        <span className={`text-xs px-1.5 py-0.5 rounded ${r.etat === 'active' ? 'bg-green-500/20 text-green-400' : 'bg-red-500/20 text-red-400'}`}>
                          {r.etat}
                        </span>
                      </div>
                      <div className="flex items-center gap-3 text-xs text-muted mt-0.5">
                        <span>SIREN: {r.siren}</span>
                        {r.code_postal && <span>{r.code_postal} {r.commune}</span>}
                        {r.date_creation && <span>Cr&eacute;&eacute;e: {r.date_creation}</span>}
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <input
              placeholder="SIREN (9 chiffres)"
              value={form.siren}
              onChange={e => setForm({ ...form, siren: e.target.value })}
              className="bg-black/30 border border-border rounded-lg px-3 py-2 text-sm"
              maxLength={9}
            />
            <select
              value={form.legal_form}
              onChange={e => setForm({ ...form, legal_form: e.target.value })}
              className="bg-black/30 border border-border rounded-lg px-3 py-2 text-sm"
            >
              <option value="">{t('legal_form')}</option>
              {legalForms.map(f => <option key={f} value={f}>{f}</option>)}
            </select>
            <input
              placeholder={t('capital')}
              value={form.capital}
              onChange={e => setForm({ ...form, capital: e.target.value })}
              className="bg-black/30 border border-border rounded-lg px-3 py-2 text-sm"
              type="number"
            />
            <input
              placeholder={t('address')}
              value={form.address}
              onChange={e => setForm({ ...form, address: e.target.value })}
              className="bg-black/30 border border-border rounded-lg px-3 py-2 text-sm col-span-full"
            />
          </div>
          {/* Company info — collapsible detail panel */}
          {(selectedCompanyInfo || enrichedInfo) && (
            <div className="col-span-full bg-black/20 border border-border rounded-lg mt-2 overflow-hidden">
              <button
                onClick={() => setShowDetails(!showDetails)}
                className="w-full flex items-center justify-between px-4 py-3 hover:bg-white/5 transition-colors"
              >
                <div className="flex items-center gap-2">
                  <Info size={14} className="text-accent-400" />
                  <span className="text-xs text-muted uppercase tracking-wide font-medium">Informations juridiques</span>
                  {enrichLoading && <span className="text-xs text-muted animate-pulse">Chargement...</span>}
                </div>
                <div className="flex items-center gap-2">
                  {selectedCompanyInfo?.etat && (
                    <span className={`text-xs px-2 py-0.5 rounded-full ${selectedCompanyInfo.etat === 'active' ? 'bg-green-500/20 text-green-400' : 'bg-red-500/20 text-red-400'}`}>
                      {selectedCompanyInfo.etat}
                    </span>
                  )}
                  <ChevronDown size={14} className={`text-muted transition-transform duration-200 ${showDetails ? '' : '-rotate-90'}`} />
                </div>
              </button>
              {showDetails && (
                <div className="px-4 pb-3">
                  {(() => {
                    const info = enrichedInfo || selectedCompanyInfo || {};
                    const sc = selectedCompanyInfo || {};
                    const fields = [
                      { label: 'SIREN', value: info.siren || sc.siren, mono: true },
                      { label: 'SIRET (siège)', value: info.siret || sc.siret, mono: true },
                      { label: 'Numéro TVA', value: info.tva_number, mono: true },
                      { label: 'Numéro RCS', value: info.rcs },
                      { label: 'Forme juridique', value: info.legal_form || sc.legal_form },
                      { label: 'Capital social', value: info.capital_social ? `${formatAmount(info.capital_social)} €` : null, accent: true },
                      { label: 'Date de création', value: info.date_creation || sc.date_creation },
                      { label: 'Adresse', value: info.address || sc.address, full: true },
                      { label: 'Code postal', value: info.postal_code || sc.code_postal },
                      { label: 'Ville', value: info.city || sc.commune },
                      { label: 'Code NAF', value: info.naf_code || sc.naf_code },
                      { label: 'Activité', value: info.naf_label },
                      { label: 'Catégorie', value: info.category || sc.categorie },
                      { label: 'Objet social', value: info.activity_description, full: true },
                      { label: 'Type d\'activité', value: info.activity_type },
                      { label: 'Noms commerciaux', value: info.brand_names },
                      { label: 'Convention collective', value: info.collective_agreement },
                    ];
                    return (
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-2.5 text-sm">
                        {fields.filter(f => f.value).map((f, i) => (
                          <div key={i} className={f.full ? 'col-span-full' : ''}>
                            <p className="text-[10px] text-muted uppercase tracking-wide">{f.label}</p>
                            <p className={`${f.mono ? 'font-mono text-xs' : ''} ${f.accent ? 'text-accent-400 font-semibold' : ''}`}>
                              {f.value}
                            </p>
                          </div>
                        ))}
                      </div>
                    );
                  })()}
                  {/* Financial data from search */}
                  {selectedCompanyInfo?.finances && (
                    <div className="mt-3 pt-3 border-t border-border/50 grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-2.5 text-sm">
                      <div>
                        <p className="text-[10px] text-muted uppercase tracking-wide">CA ({selectedCompanyInfo.finances.year})</p>
                        <p className="text-accent-400 font-semibold">
                          {selectedCompanyInfo.finances.ca ? new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(selectedCompanyInfo.finances.ca) : '—'}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] text-muted uppercase tracking-wide">Résultat net ({selectedCompanyInfo.finances.year})</p>
                        <p className={selectedCompanyInfo.finances.resultat_net >= 0 ? 'text-green-400 font-semibold' : 'text-red-400 font-semibold'}>
                        {selectedCompanyInfo.finances.resultat_net != null ? new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(selectedCompanyInfo.finances.resultat_net) : '—'}
                      </p>
                    </div>
                    </div>
                  )}
                  {/* Dirigeants */}
                  {selectedCompanyInfo?.dirigeants?.length > 0 && (
                    <div className="mt-3 pt-3 border-t border-border/50">
                      <p className="text-[10px] text-muted uppercase tracking-wide mb-1.5">Dirigeants</p>
                      <div className="flex flex-wrap gap-2">
                        {selectedCompanyInfo.dirigeants.filter((d: any) => d.nom).map((d: any, i: number) => (
                          <span key={i} className="text-xs bg-white/5 px-2 py-1 rounded">
                            {d.nom} <span className="text-muted">({d.qualite})</span>
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="flex gap-2 mt-4">
            <button
              onClick={saveCompany}
              disabled={!form.name}
              className="px-4 py-2 rounded-lg text-sm font-medium disabled:opacity-40 bg-accent-500 text-black"
            >
              {editingId ? t('save') : t('create')}
            </button>
            <button
              onClick={() => { setShowForm(false); setEditingId(null); }}
              className="px-4 py-2 rounded-lg text-sm text-muted hover:text-white border border-border"
            >
              {t('cancel')}
            </button>
          </div>
        </div>
      )}

      {/* Company list */}
      {(companies || []).length === 0 && !showForm ? (
        <div className="bg-surface rounded-xl border border-border p-8 text-center">
          <Building2 className="mx-auto text-muted mb-3" size={32} />
          <p className="text-muted text-sm mb-2">{t('no_companies')}</p>
          <button
            onClick={startCreate}
            className="inline-flex items-center gap-2 text-sm font-medium rounded-lg bg-accent-500 text-black px-2.5 py-2.5 md:px-4 md:py-2"
          >
            <Plus size={14} />
            <span className="hidden md:inline">{t('add_company')}</span>
          </button>
        </div>
      ) : (
        <div className="space-y-2.5">
          {activeFirst(companies || []).map(c => {
            const linked = linkedAccounts(c.id);
            const isExpanded = expandedCards.has(c.id);
            return (
              <div key={c.id} className="bg-surface rounded-xl border border-border p-3 md:p-5">
                {/* Compact header — always visible */}
                <button
                  onClick={() => toggleCard(c.id)}
                  className="w-full flex items-center justify-between md:hidden"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <h3 className={`font-semibold text-sm truncate min-w-0 ${c.ceased_at ? 'text-muted' : ''}`}>{cleanName(c.name)}</h3>
                    {c.ceased_at && <span className="px-1.5 py-0.5 rounded text-[10px] bg-red-500/20 text-red-400 flex-shrink-0">{t('cessation')} {formatCeasedDate(c.ceased_at)}</span>}
                    {c.legal_form && !c.ceased_at && <span className="px-1.5 py-0.5 rounded text-[10px] bg-white/5 text-muted flex-shrink-0">{abbreviateLegalForm(c.legal_form)}</span>}
                    <span className="text-[10px] text-muted flex-shrink-0">{linked.length} {linked.length === 1 ? 'compte' : 'comptes'}</span>
                  </div>
                  <ChevronRight size={14} className={`text-muted transition-transform flex-shrink-0 ml-2 ${isExpanded ? 'rotate-90' : ''}`} />
                </button>

                {/* Desktop header — always visible */}
                <div className="hidden md:flex items-start justify-between mb-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className={`font-semibold text-lg ${c.ceased_at ? 'text-muted' : ''}`}>{cleanName(c.name)}</h3>
                      {c.ceased_at && <span className="px-2 py-0.5 rounded text-xs bg-red-500/20 text-red-400 flex-shrink-0">{t('cessation')} {formatCeasedDate(c.ceased_at)}</span>}
                    </div>
                    <p className="mt-1 text-xs text-muted truncate">
                      {[
                        c.legal_form && abbreviateLegalForm(c.legal_form),
                        c.siren && `SIREN: ${c.siren}`,
                        c.capital && `Capital: ${formatBalance(c.capital)}`,
                        c.address,
                      ].filter(Boolean).join(' - ')}
                    </p>
                  </div>
                  <CompanyOverflowMenu
                    onDetails={() => toggleViewDetails(c)}
                    onEdit={() => startEdit(c)}
                    onLinkAccount={() => setLinkingCompanyId(linkingCompanyId === c.id ? null : c.id)}
                    onUnlinkAll={() => unlinkAllAccounts(c.id)}
                    onDelete={() => deleteCompany(c.id)}
                    onCease={() => openCease(c)}
                    ceased={!!c.ceased_at}
                    onLinkDrive={() => driveStatuses[c.id]?.connected ? setManagingDriveId(managingDriveId === c.id ? null : c.id) : linkDrive(c.id)}
                    hasLinked={linkedAccounts(c.id).length > 0}
                    driveConnected={!!driveStatuses[c.id]?.connected}
                    t={t}
                  />
                </div>

                {/* Expanded details on mobile */}
                <div className={`${isExpanded ? 'block' : 'hidden'} md:block`}>
                  {/* Mobile action buttons + details */}
                  <div className="flex items-center justify-between mt-3 mb-3 md:hidden">
                    <div className="flex items-center gap-3 text-xs text-muted">
                      {c.siren && <span className="font-mono">SIREN: {c.siren}</span>}
                      {c.capital && <span>Capital: {allAmountsHidden ? <span className="amount-masked">{formatBalance(c.capital)}</span> : formatBalance(c.capital)}</span>}
                    </div>
                    <CompanyOverflowMenu
                      onDetails={() => toggleViewDetails(c)}
                      onEdit={() => startEdit(c)}
                      onLinkAccount={() => setLinkingCompanyId(linkingCompanyId === c.id ? null : c.id)}
                      onUnlinkAll={() => unlinkAllAccounts(c.id)}
                      onDelete={() => deleteCompany(c.id)}
                    onCease={() => openCease(c)}
                    ceased={!!c.ceased_at}
                      onLinkDrive={() => driveStatuses[c.id]?.connected ? setManagingDriveId(managingDriveId === c.id ? null : c.id) : linkDrive(c.id)}
                      hasLinked={linkedAccounts(c.id).length > 0}
                      driveConnected={!!driveStatuses[c.id]?.connected}
                      t={t}
                    />
                  </div>
                  {c.address && <p className="text-xs text-muted mb-2 md:hidden">{c.address}</p>}

                {/* Company details panel */}
                {viewingCompanyId === c.id && (
                  <div className="bg-black/20 border border-border rounded-lg mt-3 p-4">
                    <div className="flex items-center gap-2 mb-3">
                      <Info size={14} className="text-accent-400" />
                      <span className="text-xs text-muted uppercase tracking-wide font-medium">{t('details')}</span>
                      {viewingLoading && <span className="text-xs text-muted animate-pulse">...</span>}
                    </div>
                    {viewingCache[c.id] ? (
                      <>
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-2.5 text-sm">
                          {[
                            { label: 'SIREN', value: viewingCache[c.id].siren || c.siren, mono: true },
                            { label: 'SIRET', value: viewingCache[c.id].siret, mono: true },
                            { label: 'TVA', value: viewingCache[c.id].tva_number, mono: true },
                            { label: 'RCS', value: viewingCache[c.id].rcs },
                            { label: t('legal_form'), value: viewingCache[c.id].legal_form || c.legal_form },
                            { label: t('capital'), value: viewingCache[c.id].capital_social ? `${formatAmount(viewingCache[c.id].capital_social)} €` : null, accent: true },
                            { label: 'Date', value: viewingCache[c.id].date_creation },
                            { label: t('address'), value: viewingCache[c.id].address || c.address, full: true },
                            { label: 'Code NAF', value: viewingCache[c.id].naf_code || c.naf_code },
                            { label: 'Activité', value: viewingCache[c.id].naf_label },
                            { label: 'Objet social', value: viewingCache[c.id].activity_description, full: true },
                            { label: 'Convention collective', value: viewingCache[c.id].collective_agreement },
                          ].filter(f => f.value).map((f, i) => (
                            <div key={i} className={f.full ? 'col-span-full' : ''}>
                              <p className="text-[10px] text-muted uppercase tracking-wide">{f.label}</p>
                              <p className={`${f.mono ? 'font-mono text-xs' : ''} ${f.accent ? 'text-accent-400 font-semibold' : ''}`}>
                                {f.value}
                              </p>
                            </div>
                          ))}
                        </div>
                        {viewingCache[c.id].dirigeants?.length > 0 && (
                          <div className="mt-3 pt-3 border-t border-border/50">
                            <p className="text-[10px] text-muted uppercase tracking-wide mb-1.5">Dirigeants</p>
                            <div className="flex flex-wrap gap-2">
                              {viewingCache[c.id].dirigeants.filter((d: any) => d.nom).map((d: any, i: number) => (
                                <span key={i} className="text-xs bg-white/5 px-2 py-1 rounded">
                                  {d.nom} <span className="text-muted">({d.qualite})</span>
                                </span>
                              ))}
                            </div>
                          </div>
                        )}
                      </>
                    ) : !viewingLoading ? (
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-2.5 text-sm">
                        {[
                          { label: 'SIREN', value: c.siren, mono: true },
                          { label: t('legal_form'), value: c.legal_form },
                          { label: t('capital'), value: c.capital ? formatBalance(c.capital) : null, accent: true },
                          { label: 'Code NAF', value: c.naf_code },
                          { label: t('address'), value: c.address, full: true },
                        ].filter(f => f.value).map((f, i) => (
                          <div key={i} className={f.full ? 'col-span-full' : ''}>
                            <p className="text-[10px] text-muted uppercase tracking-wide">{f.label}</p>
                            <p className={`${f.mono ? 'font-mono text-xs' : ''} ${f.accent ? 'text-accent-400 font-semibold' : ''}`}>
                              {f.value}
                            </p>
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </div>
                )}

                {/* Linked accounts — clean list */}
                {linked.length > 0 && (
                <div className="border-t border-border pt-3 mt-3">
                  <div className="space-y-0.5">
                    {linked.map(acc => {
                      const shortName = (acc.custom_name || acc.name || '')
                        .replace(new RegExp(`^${c.name}\\s*[-–]\\s*`, 'i'), '')
                        .replace(new RegExp(`^${acc.bank_name || ''}\\s*[-–]?\\s*`, 'i'), '')
                        .trim() || acc.custom_name || acc.name;
                      const isAccExpanded = expandedAccounts.has(acc.id);
                      return (
                        <div key={acc.id}>
                          {/* Desktop: single line with all details */}
                          <div className="hidden md:flex items-center justify-between py-1.5 px-2 rounded hover:bg-white/5 transition-colors">
                            <div className="flex items-center gap-1 text-sm truncate min-w-0">
                              <span className="truncate">{shortName}</span>
                              {acc.account_number && (
                                <span className="text-xs text-muted"> — N° {acc.account_number}</span>
                              )}
                              {acc.iban && (
                                <span className="text-xs text-muted"> — IBAN: <span className="font-mono">{acc.iban}</span></span>
                              )}
                            </div>
                            <span className="text-sm font-medium text-accent-400 flex-shrink-0 ml-2">{allAmountsHidden ? <span className="amount-masked">{formatBalance(acc.balance)}</span> : formatBalance(acc.balance)}</span>
                          </div>
                          {/* Mobile: expandable */}
                          <div className="md:hidden">
                            <button
                              onClick={() => toggleAccount(acc.id)}
                              className="w-full flex items-center justify-between py-2 px-2 rounded hover:bg-white/5 transition-colors"
                            >
                              <span className="text-sm truncate min-w-0">{shortName}</span>
                              <span className="text-sm font-medium text-accent-400 flex-shrink-0 ml-2">{allAmountsHidden ? <span className="amount-masked">{formatBalance(acc.balance)}</span> : formatBalance(acc.balance)}</span>
                            </button>
                            {isAccExpanded && (
                              <div className="px-2 pb-2 flex flex-col gap-1.5">
                                {acc.account_number && (
                                  <div className="flex items-center gap-2 text-xs text-muted">
                                    <span>N° compte:</span>
                                    <span className="font-mono">{acc.account_number}</span>
                                  </div>
                                )}
                                {acc.iban && (
                                  <div className="flex items-center gap-2 text-xs text-muted">
                                    <span>IBAN:</span>
                                    <span className="font-mono">{acc.iban}</span>
                                  </div>
                                )}
                                <div className="flex items-center gap-2 mt-1">
                                  <button className="text-xs text-muted hover:text-white flex items-center gap-1 transition-colors">
                                    <RefreshCw size={12} /> Sync
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
                )}

                  {/* Drive management panel */}
                  {managingDriveId === c.id && driveStatuses[c.id]?.connected && (
                    <div className="mt-2 border border-border rounded-lg bg-black/30 p-3">
                      <div className="flex items-center justify-between mb-2">
                        <div className="flex items-center gap-2 text-green-400">
                          <Cloud size={14} />
                          <span className="text-xs">
                            {t('drive_connected')}{driveStatuses[c.id].folder_path ? ` — ${driveStatuses[c.id].folder_path}` : ` — ${t('all_folders_full_scan')}`}
                          </span>
                        </div>
                        <button onClick={() => { setManagingDriveId(null); setShowFolderPickerFor(null); }} className="text-muted hover:text-white p-0.5">
                          <X size={14} />
                        </button>
                      </div>
                      <div className="flex gap-2">
                        <button
                          onClick={() => setShowFolderPickerFor(c.id)}
                          className="inline-flex items-center gap-1.5 text-xs px-2.5 py-1.5 bg-white/5 hover:bg-white/10 text-muted hover:text-white rounded border border-border transition-colors disabled:opacity-50"
                        >
                          <FolderOpen size={14} aria-hidden /> {t('choose_folder')}
                        </button>
                        <button
                          onClick={() => disconnectDrive(c.id)}
                          className="inline-flex items-center gap-1.5 text-xs px-2.5 py-1.5 bg-red-500/10 hover:bg-red-500/20 text-red-400 rounded border border-red-500/20 transition-colors"
                        >
                          <Unlink size={14} aria-hidden /> {t('disconnect')}
                        </button>
                      </div>
                      {showFolderPickerFor === c.id && (
                        <DriveFolderPickerModal
                          authFetch={authFetch}
                          companyId={c.id}
                          onSelect={(folderId, folderPath) => handleFolderSelected(c.id, folderId, folderPath)}
                          onClose={() => setShowFolderPickerFor(null)}
                        />
                      )}
                    </div>
                  )}

                  {/* Link account multi-select */}
                  {linkingCompanyId === c.id && unlinkedAccounts.length > 0 && (
                    <div
                      className="mt-2 border border-border rounded-lg bg-black/30 p-2"
                      onKeyDown={e => { if (e.key === 'Escape') { setLinkingCompanyId(null); setSelectedLinkIds(new Set()); } }}
                    >
                      <div className="flex items-center justify-between mb-2">
                        <p className="text-xs text-muted">{t('select_account_to_link')}</p>
                        <button
                          onClick={() => { setLinkingCompanyId(null); setSelectedLinkIds(new Set()); }}
                          className="text-muted hover:text-white p-0.5"
                        >
                          <X size={14} />
                        </button>
                      </div>
                      {unlinkedAccounts.map(acc => (
                        <label
                          key={acc.id}
                          className="flex items-center justify-between py-1.5 px-2 rounded hover:bg-white/10 text-sm cursor-pointer"
                        >
                          <div className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              checked={selectedLinkIds.has(acc.id)}
                              onChange={() => toggleLinkId(acc.id)}
                              className="accent-[#d4a812] w-4 h-4 rounded"
                            />
                            <span>{acc.custom_name || acc.name} {acc.bank_name && `(${acc.bank_name})`}</span>
                          </div>
                          <span className="text-muted">{allAmountsHidden ? <span className="amount-masked">{formatBalance(acc.balance)}</span> : formatBalance(acc.balance)}</span>
                        </label>
                      ))}
                      <div className="flex justify-end gap-2 mt-2 pt-2 border-t border-border/50">
                        <button
                          onClick={() => { setLinkingCompanyId(null); setSelectedLinkIds(new Set()); }}
                          className="text-xs px-3 py-1.5 rounded text-muted hover:text-white border border-border"
                        >
                          {t('cancel')}
                        </button>
                        <button
                          onClick={() => linkAccounts([...selectedLinkIds], c.id)}
                          disabled={selectedLinkIds.size === 0}
                          className="text-xs px-3 py-1.5 rounded font-medium disabled:opacity-40 bg-accent-500 text-black"
                        >
                          {t('confirm')} ({selectedLinkIds.size})
                        </button>
                      </div>
                    </div>
                  )}
                  {linkingCompanyId === c.id && unlinkedAccounts.length === 0 && (
                    <p className="text-xs text-muted italic mt-2">{t('all_accounts_linked')}</p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {ceasing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-black/60" onClick={() => setCeasing(null)} />
          <div role="dialog" aria-modal="true" aria-labelledby="cessation-title" className="relative bg-surface border border-border rounded-xl shadow-2xl p-6 max-w-sm w-full mx-4">
            <h3 id="cessation-title" className="text-base font-semibold mb-2">{t('cessation')} – {cleanName(ceasing.company.name)}</h3>
            <p className="text-sm text-muted mb-4">{t('cessation_help')}</p>
            <label className="block text-xs text-muted mb-1" htmlFor="cessation-date">{t('cessation_date')}</label>
            <input
              id="cessation-date"
              type="date"
              max={todayIso()}
              value={ceasing.date}
              onChange={e => setCeasing({ ...ceasing, date: e.target.value })}
              className="w-full bg-black/30 border border-border rounded-lg px-3 py-2 text-sm [color-scheme:dark]"
            />
            {ceaseError && <p role="alert" className="text-sm text-red-400 mt-2">{t('cessation_error')}</p>}
            <div className="flex flex-wrap justify-end gap-2 mt-6">
              {ceasing.company.ceased_at && (
                <button onClick={() => saveCeasedAt(null)} className="flex items-center gap-1.5 mr-auto py-2 text-sm text-muted hover:text-white transition-colors">
                  <RotateCcw size={14} /> {t('cessation_reactivate')}
                </button>
              )}
              <button onClick={() => setCeasing(null)} className="px-4 py-2 rounded-lg text-sm text-muted hover:text-white border border-border transition-colors">
                {t('cancel')}
              </button>
              <button
                onClick={() => saveCeasedAt(ceasing.date)}
                disabled={!ceasing.date || ceasing.date > todayIso()}
                className="px-4 py-2 rounded-lg text-sm font-medium bg-accent-500 text-black disabled:opacity-40"
              >
                {t('save')}
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={!!confirmAction}
        title={confirmAction?.title || ''}
        message={confirmAction?.message || ''}
        variant="danger"
        onConfirm={() => confirmAction?.onConfirm()}
        onCancel={() => setConfirmAction(null)}
      />
    </div>
  );
}
