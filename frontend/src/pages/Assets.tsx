import { API } from '../config';
import { useState, useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Home, Package, Plus, Pencil, Trash2, ChevronDown, X, ArrowLeft, Scale, Link2 } from 'lucide-react';
import { useNavigate } from 'react-router-dom';

import EyeToggle from '../components/EyeToggle';
import ConfirmDialog from '../components/ConfirmDialog';
import { lazy, Suspense } from 'react';
import CategoryIcon from '../components/CategoryIcon';
import { HOLDING_ICONS, PROPERTY_USAGE_ICONS } from '../lib/icons';

function UsageIcon({ usage, size = 14 }: { usage: string; size?: number }) {
  const Icon = PROPERTY_USAGE_ICONS[usage as keyof typeof PROPERTY_USAGE_ICONS] ?? PROPERTY_USAGE_ICONS.vacant;
  return <Icon size={size} className="flex-shrink-0" aria-hidden />;
}
const AssetMap = lazy(() => import('../components/AssetMap'));
import ScopeSelect from '../components/ScopeSelect';
import { usePreferences } from '../PreferencesContext';
import { formatAmount } from '../lib/money';
import { useAmountVisibility } from '../AmountVisibilityContext';
import { useFilter } from '../FilterContext';
import { useApi, useAuthFetch, invalidateApi } from '../useApi';
import { companyOptionLabel } from '../lib/company';
import { normalizeCashflowResponse } from '../lib/responseGuards';

const TYPES = [
  { id: 'real_estate', icon: HOLDING_ICONS.real_estate, labelKey: 'asset_real_estate' },
  { id: 'vehicle', icon: HOLDING_ICONS.vehicle, labelKey: 'asset_vehicle' },
  { id: 'valuable', icon: HOLDING_ICONS.valuable, labelKey: 'asset_valuable' },
  { id: 'other', icon: HOLDING_ICONS.other, labelKey: 'asset_other' },
] as const;

interface Cost { id?: number; label: string; amount: number; frequency: string; category?: string; }
interface Revenue { id?: number; label: string; amount: number; frequency: string; }
interface Asset {
  id: number; type: string; name: string;
  purchase_price: number | null; notary_fees: number | null; travaux: number | null; purchase_date: string | null;
  current_value: number | null; current_value_date: string | null;
  linked_loan_account_id: number | null; loan_name: string | null; loan_balance: number | null;
  notes: string | null;
  address: string | null; citycode: string | null;
  latitude: number | null; longitude: number | null;
  surface: number | null; property_type: string | null;
  estimated_value: number | null; estimated_price_m2: number | null; estimation_date: string | null;
  property_usage: string | null; monthly_rent: number | null; tenant_name: string | null; kozy_property_id: string | null;
  costs: Cost[]; revenues: Revenue[];
  monthly_costs: number; monthly_revenues: number;
  pnl: number | null; pnl_percent: number | null;
  usage: string | null; company_id: number | null;
}

interface BankAccount { id: number; name: string; custom_name: string | null; type: string; balance: number; }

const fmtCompact = (n: number) => {
  if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace('.0', '')}M€`;
  if (Math.abs(n) >= 1_000) return `${Math.round(n / 1_000)}k€`;
  return `${Math.round(n)}€`;
};
const fmtPct = (n: number) => `${n >= 0 ? '+' : ''}${n.toFixed(1)}%`;

export default function Assets() {
  // Amounts are stored in EUR; show them in the user's display currency.
  const { formatCurrency: fmt } = usePreferences();
  const { t } = useTranslation();
  const navigate = useNavigate();
  const authFetch = useAuthFetch();
  const { hideAmounts, toggleHideAmounts } = useAmountVisibility();
  const f = (n: number): React.ReactNode => hideAmounts ? <span className="amount-masked">{fmt(n)}</span> : fmt(n);
  const [filter, setFilter] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [cashflowPeriod, setCashflowPeriod] = useState<'12m' | 'ytd' | 'all'>('12m');
  const [cashflow, setCashflow] = useState<any | null>(null);
  const [cashflowLoading, setCashflowLoading] = useState(false);
  const [cashflowError, setCashflowError] = useState<string | null>(null);
  const [cashflowRefresh, setCashflowRefresh] = useState(0);
  const [summaryRefresh, setSummaryRefresh] = useState(0);
  const [matchingBookings, setMatchingBookings] = useState(false);
  const [summaryAssetType, setSummaryAssetType] = useState<'real_estate' | 'all'>('real_estate');
  const [summaryCollapsed, setSummaryCollapsed] = useState(() => {
    try { return localStorage.getItem('konto_asset_summary_collapsed') === 'true'; } catch { return false; }
  });
  const toggleSummaryCollapsed = () => setSummaryCollapsed(c => {
    const next = !c;
    try { localStorage.setItem('konto_asset_summary_collapsed', String(next)); } catch { /* storage unavailable */ }
    return next;
  });
  const [summary, setSummary] = useState<any | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(true);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<{ message: string; onConfirm: () => void } | null>(null);
  const [form, setForm] = useState({
    type: 'real_estate', name: '', purchase_price: '', notary_fees: '', travaux: '', purchase_date: '',
    current_value: '', linked_loan_account_id: '', notes: '',
    address: '', citycode: '', latitude: 0, longitude: 0,
    surface: '', property_type: 'Appartement',
    estimated_value: null as number | null, estimated_price_m2: null as number | null,
    property_usage: 'principal', monthly_rent: '', tenant_name: '',
    costs: [] as Cost[], revenues: [] as Revenue[],
    usage: 'personal' as string, company_id: '' as string,
  });
  const [addressQuery, setAddressQuery] = useState('');
  const [addressResults, setAddressResults] = useState<{ label: string; citycode: string; lat: number; lon: number }[]>([]);
  const [estimating, setEstimating] = useState(false);
  const { prefs } = usePreferences();
  const { scope, appendScope, companies } = useFilter();

  // Build assets URL with filter + scope params
  const assetsUrl = useMemo(() => {
    let url = `${API}/assets`;
    if (filter) url += `?type=${filter}`;
    if (scope === 'personal') url += (url.includes('?') ? '&' : '?') + 'usage=personal';
    else if (scope === 'pro') url += (url.includes('?') ? '&' : '?') + 'usage=professional';
    else if (typeof scope === 'number') url += (url.includes('?') ? '&' : '?') + `company_id=${scope}`;
    return url;
  }, [filter, scope]);

  const accountsUrl = useMemo(() => appendScope(`${API}/bank/accounts`), [scope, appendScope]);
  const kozyUrl = prefs?.kozy_enabled ? `${API}/kozy/properties` : '';

  const { data: assets, refetch: refetchAssets } = useApi<Asset[]>(assetsUrl);
  const { data: accountsRaw } = useApi<BankAccount[]>(accountsUrl);
  const { data: kozyData } = useApi<{ properties: any[] }>(kozyUrl);
  const assetList = assets || [];
  const accounts = accountsRaw || [];
  const kozyProperties = kozyUrl && kozyData?.properties ? kozyData.properties : [];

  const reload = () => {
    invalidateApi(assetsUrl);
    invalidateApi(accountsUrl);
    refetchAssets();
  };

  // Actual bank cashflow for the expanded asset
  useEffect(() => {
    if (!expandedId) {
      setCashflow(null);
      setCashflowError(null);
      return;
    }
    const controller = new AbortController();
    setCashflowLoading(true);
    setCashflowError(null);
    authFetch(`${API}/assets/${expandedId}/cashflow?period=${cashflowPeriod}`, { signal: controller.signal })
      .then(r => {
        if (!r.ok) throw new Error(`API ${r.status}`);
        return r.json();
      })
      .then(d => {
        if (controller.signal.aborted) return;
        const normalized = normalizeCashflowResponse(d);
        if (!normalized) throw new Error('Invalid cashflow payload');
        setCashflow(normalized);
      })
      .catch((err: any) => {
        if (!controller.signal.aborted && err?.name !== 'AbortError') {
          setCashflowError(t('asset_cashflow_error', 'Could not load actual cashflow'));
          setCashflow(null);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setCashflowLoading(false);
      });
    return () => controller.abort();
  }, [expandedId, cashflowPeriod, cashflowRefresh, authFetch, t]);

  // While booking matching runs in the background, poll the cashflow until it
  // finishes (capped), then refresh the portfolio summary too.
  const bookingMatchRefreshing = !!cashflow?.booking_match?.refreshing;
  const wasRefreshing = useRef(false);
  useEffect(() => {
    if (wasRefreshing.current && !bookingMatchRefreshing) {
      setSummaryRefresh(x => x + 1);
    }
    wasRefreshing.current = bookingMatchRefreshing;
    if (!bookingMatchRefreshing) return;
    let polls = 0;
    const timer = setInterval(() => {
      polls += 1;
      if (polls > 15) { clearInterval(timer); return; }
      setCashflowRefresh(x => x + 1);
    }, 4000);
    return () => clearInterval(timer);
  }, [bookingMatchRefreshing]);

  // Portfolio-level cashflow summary (Personal / Pro / All), synced with the
  // same period selector as the per-asset view.
  useEffect(() => {
    const controller = new AbortController();
    setSummaryLoading(true);
    setSummaryError(null);
    authFetch(`${API}/assets/cashflow/summary?period=${cashflowPeriod}&asset_type=${summaryAssetType}`, { signal: controller.signal })
      .then(r => {
        if (!r.ok) throw new Error(`API ${r.status}`);
        return r.json();
      })
      .then(d => {
        if (!controller.signal.aborted) setSummary(d);
      })
      .catch((err: any) => {
        if (!controller.signal.aborted && err?.name !== 'AbortError') {
          setSummaryError(t('asset_summary_error', 'Could not load portfolio cashflow'));
          setSummary(null);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setSummaryLoading(false);
      });
    return () => controller.abort();
  }, [cashflowPeriod, summaryAssetType, summaryRefresh, authFetch, t]);

  const loanAccounts = accounts.filter(a => a.type === 'loan');

  const resetForm = () => {
    setForm({
      type: 'real_estate', name: '', purchase_price: '', notary_fees: '', travaux: '', purchase_date: '',
      current_value: '', linked_loan_account_id: '', notes: '',
      address: '', citycode: '', latitude: 0, longitude: 0,
      surface: '', property_type: 'Appartement',
      estimated_value: null, estimated_price_m2: null,
      property_usage: 'principal', monthly_rent: '', tenant_name: '',
      costs: [], revenues: [],
      usage: 'personal', company_id: '',
    });
    setAddressQuery('');
    setAddressResults([]);
    setAddressSelected(false);
  };

  const [addressSelected, setAddressSelected] = useState(false);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);

  // Address search with debounce
  useEffect(() => {
    if (addressQuery.length < 3 || addressSelected) { setAddressResults([]); return; }
    const timer = setTimeout(async () => {
      try {
        const res = await authFetch(`${API}/estimation/geocode?q=${encodeURIComponent(addressQuery)}`).then(r => r.json());
        setAddressResults(res);
      } catch {}
    }, 300);
    return () => clearTimeout(timer);
  }, [addressQuery, addressSelected]);

  const selectAddress = (addr: { label: string; citycode: string; lat: number; lon: number }) => {
    setForm(f => ({ ...f, address: addr.label, citycode: addr.citycode, latitude: addr.lat, longitude: addr.lon }));
    setAddressQuery(addr.label);
    setAddressSelected(true);
    setAddressResults([]);
    // Auto-estimate if we have surface
    if (form.surface) fetchEstimation(addr.citycode, addr.lat, addr.lon, parseFloat(form.surface), form.property_type);
  };

  const fetchEstimation = async (citycode: string, lat: number, lon: number, surface: number, propertyType: string) => {
    if (!citycode || !surface) return;
    setEstimating(true);
    try {
      const data = await authFetch(`${API}/estimation/price?citycode=${citycode}&lat=${lat}&lon=${lon}&surface=${surface}&type=${encodeURIComponent(propertyType)}`).then(r => r.json());
      if (data.estimation) {
        setForm(f => ({
          ...f,
          estimated_value: data.estimation.estimatedValue,
          estimated_price_m2: data.estimation.pricePerM2,
        }));
      }
    } catch {}
    setEstimating(false);
  };

  const startCreate = (type = 'real_estate') => {
    resetForm();
    setForm(f => ({ ...f, type }));
    setEditingId(null);
    setShowForm(true);
  };

  const startEdit = (a: Asset) => {
    setForm({
      type: a.type, name: a.name,
      purchase_price: a.purchase_price ? String(a.purchase_price) : '',
      notary_fees: a.notary_fees ? String(a.notary_fees) : '',
      travaux: a.travaux ? String(a.travaux) : '',
      purchase_date: a.purchase_date || '',
      current_value: a.current_value ? String(a.current_value) : '',
      linked_loan_account_id: a.linked_loan_account_id ? String(a.linked_loan_account_id) : '',
      notes: a.notes || '',
      address: a.address || '', citycode: a.citycode || '',
      latitude: a.latitude || 0, longitude: a.longitude || 0,
      surface: a.surface ? String(a.surface) : '',
      property_type: a.property_type || 'Appartement',
      estimated_value: a.estimated_value, estimated_price_m2: a.estimated_price_m2,
      property_usage: a.property_usage || 'principal',
      monthly_rent: a.monthly_rent ? String(a.monthly_rent) : '',
      tenant_name: a.tenant_name || '',
      costs: a.costs || [],
      revenues: a.revenues || [],
      usage: a.usage || 'personal',
      company_id: a.company_id ? String(a.company_id) : '',
    });
    setAddressQuery(a.address || '');
    setEditingId(a.id);
    setShowForm(true);
  };

  const save = async () => {
    const body = {
      type: form.type, name: form.name,
      purchase_price: form.purchase_price ? parseFloat(form.purchase_price) : null,
      notary_fees: form.notary_fees ? parseFloat(form.notary_fees) : null,
      travaux: form.travaux ? parseFloat(form.travaux) : null,
      purchase_date: form.purchase_date || null,
      current_value: form.current_value ? parseFloat(form.current_value) : null,
      current_value_date: form.current_value ? new Date().toISOString().split('T')[0] : null,
      linked_loan_account_id: form.linked_loan_account_id ? parseInt(form.linked_loan_account_id) : null,
      notes: form.notes || null,
      address: form.address || null, citycode: form.citycode || null,
      latitude: form.latitude || null, longitude: form.longitude || null,
      surface: form.surface ? parseFloat(form.surface) : null,
      property_type: form.property_type || null,
      estimated_value: form.estimated_value || null,
      estimated_price_m2: form.estimated_price_m2 || null,
      property_usage: form.property_usage || 'principal',
      monthly_rent: form.monthly_rent ? parseFloat(form.monthly_rent) : null,
      tenant_name: form.tenant_name || null,
      costs: form.costs.filter(c => c.label && c.amount),
      revenues: form.revenues.filter(r => r.label && r.amount),
      usage: form.usage || 'personal',
      company_id: form.company_id ? parseInt(form.company_id) : null,
    };

    if (editingId) {
      await authFetch(`${API}/assets/${editingId}`, { method: 'PATCH', body: JSON.stringify(body) });
    } else {
      await authFetch(`${API}/assets`, { method: 'POST', body: JSON.stringify(body) });
    }
    setShowForm(false);
    resetForm();
    reload();
  };

  const deleteAsset = (id: number) => {
    setConfirmAction({
      message: t('confirm_delete_asset'),
      onConfirm: async () => {
        setConfirmAction(null);
        await authFetch(`${API}/assets/${id}`, { method: 'DELETE' });
        reload();
      },
    });
  };

  const addCost = () => setForm(f => ({ ...f, costs: [...f.costs, { label: '', amount: 0, frequency: 'monthly' }] }));
  const addRevenue = () => setForm(f => ({ ...f, revenues: [...f.revenues, { label: '', amount: 0, frequency: 'monthly' }] }));
  const updateCost = (i: number, field: string, val: any) => {
    const costs = [...form.costs];
    (costs[i] as any)[field] = val;
    setForm(f => ({ ...f, costs }));
  };
  const removeCost = (i: number) => setForm(f => ({ ...f, costs: f.costs.filter((_, j) => j !== i) }));
  const updateRevenue = (i: number, field: string, val: any) => {
    const revenues = [...form.revenues];
    (revenues[i] as any)[field] = val;
    setForm(f => ({ ...f, revenues }));
  };
  const removeRevenue = (i: number) => setForm(f => ({ ...f, revenues: f.revenues.filter((_, j) => j !== i) }));

  const typeIcon = (type: string) => {
    const t = TYPES.find(tt => tt.id === type);
    return t ? t.icon : Package;
  };

  // Totals
  const totalPnl = assetList.reduce((s, a) => s + (a.pnl || 0), 0);
  const totalAcquisition = assetList.reduce((s, a) => s + (a.purchase_price || 0), 0);
  const totalTravaux = assetList.reduce((s, a) => s + (a.travaux || 0), 0);
  const totalPnlPct = totalAcquisition > 0 ? (totalPnl / totalAcquisition) * 100 : 0;

  return (
    <div>
      <div className="flex items-center justify-between gap-2 mb-2 h-10">
        <div className="flex items-center gap-2 min-w-0">
          <button onClick={() => navigate('/more')} className="md:hidden text-muted hover:text-white transition-colors p-1 -ml-1 flex-shrink-0">
            <ArrowLeft size={20} />
          </button>
          <h1 className="text-xl font-semibold whitespace-nowrap">{t('nav_assets')}</h1>
          {assetList.length > 0 && (
            <EyeToggle hidden={hideAmounts} onToggle={toggleHideAmounts} />
          )}
        </div>
        <div className="flex items-center gap-1 flex-shrink-0">
          <span className="hidden md:block"><ScopeSelect /></span>
          <button
            onClick={() => setMobileFiltersOpen(o => !o)}
            className={`md:hidden flex items-center gap-1 px-2.5 py-2 rounded-lg text-xs font-medium transition-colors ${
              filter ? 'bg-accent-500/20 text-accent-400' : 'bg-surface text-muted hover:text-white'
            }`}
          >
            {t('filters')} <ChevronDown size={14} aria-hidden />
          </button>
          <button onClick={() => startCreate()} className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium bg-accent-500 text-black">
            <Plus size={16} /> <span className="hidden sm:inline">{t('add_asset')}</span>
          </button>
        </div>
      </div>
      {assetList.length > 0 && (
        <div className="text-sm text-muted mb-3 flex items-center gap-1 flex-wrap">
          <span>Acquis. <span className="text-white font-medium">{hideAmounts ? <span className="amount-masked">{fmtCompact(totalAcquisition)}</span> : fmtCompact(totalAcquisition)}</span></span>
          <span className="text-border">|</span>
          <span>Trav. <span className="text-white font-medium">{hideAmounts ? <span className="amount-masked">{fmtCompact(totalTravaux)}</span> : fmtCompact(totalTravaux)}</span></span>
          <span className="text-border">|</span>
          <span className={`font-medium ${totalPnl >= 0 ? 'text-green-400' : 'text-red-400'}`}>
            {hideAmounts ? (
              <span className="amount-masked">{totalPnl >= 0 ? '+' : ''}{fmtCompact(totalPnl)} ({fmtPct(totalPnlPct)})</span>
            ) : (
              <>{totalPnl >= 0 ? '+' : ''}{fmtCompact(totalPnl)} ({fmtPct(totalPnlPct)})</>
            )}
          </span>
        </div>
      )}

      {/* Global portfolio cashflow summary — Personal / Pro / All */}
      <div className="bg-surface rounded-xl border border-border p-3.5 mb-3">
        <div className={`flex items-center justify-between gap-2 flex-wrap ${summaryCollapsed ? '' : 'mb-2'}`}>
          <h2 className="text-[11px] font-semibold uppercase tracking-wide text-muted min-w-0">
            <button
              type="button"
              onClick={toggleSummaryCollapsed}
              aria-expanded={!summaryCollapsed}
              aria-controls="asset-summary-body"
              className="flex items-center gap-1.5 text-left hover:text-white transition-colors"
            >
              <span>
                {summaryAssetType === 'real_estate'
                  ? t('asset_summary_title', 'Global real estate: income vs loans & spending')
                  : t('asset_summary_title_all', 'Global assets: income vs loans & spending')}
              </span>
              <ChevronDown
                size={14}
                aria-hidden
                className={`flex-shrink-0 transition-transform ${summaryCollapsed ? '-rotate-90' : ''}`}
              />
            </button>
          </h2>
          {!summaryCollapsed && (
          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex gap-1 text-[11px]">
              <button
                onClick={() => setSummaryAssetType('real_estate')}
                className={`px-2 py-0.5 rounded-md border transition-colors ${
                  summaryAssetType === 'real_estate'
                    ? 'bg-accent-500/20 border-accent-500/50 text-accent-400'
                    : 'border-border text-muted hover:text-white'
                }`}
              >
                {t('asset_summary_real_estate', 'Real estate')}
              </button>
              <button
                onClick={() => setSummaryAssetType('all')}
                className={`px-2 py-0.5 rounded-md border transition-colors ${
                  summaryAssetType === 'all'
                    ? 'bg-accent-500/20 border-accent-500/50 text-accent-400'
                    : 'border-border text-muted hover:text-white'
                }`}
              >
                {t('asset_summary_all_assets', 'All assets')}
              </button>
            </div>
            <div className="flex gap-1 text-[11px]">
              {(['12m', 'ytd', 'all'] as const).map(p => (
                <button
                  key={p}
                  onClick={() => setCashflowPeriod(p)}
                  className={`px-2 py-0.5 rounded-md border transition-colors ${
                    cashflowPeriod === p
                      ? 'bg-accent-500/20 border-accent-500/50 text-accent-400'
                      : 'border-border text-muted hover:text-white'
                  }`}
                >
                  {p === '12m' ? t('period_12m', '12 months') : p === 'ytd' ? t('period_ytd', 'YTD') : t('period_all', 'All')}
                </button>
              ))}
            </div>
          </div>
          )}
        </div>

        {!summaryCollapsed && (
        <div id="asset-summary-body">
        {summaryLoading ? (
          <p className="text-xs text-muted">{t('asset_summary_loading', 'Loading portfolio cashflow...')}</p>
        ) : summaryError ? (
          <p className="text-xs text-red-400">{summaryError}</p>
        ) : summary && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {([
              { key: 'personal', labelKey: 'asset_summary_personal', fallback: 'Personal' },
              { key: 'professional', labelKey: 'asset_summary_professional', fallback: 'Pro' },
              { key: 'all', labelKey: 'asset_summary_all', fallback: 'All' },
            ] as const).map(({ key, labelKey, fallback }) => {
              const b = summary[key];
              if (!b) return null;
              const highlighted = (key === 'personal' && scope === 'personal') || (key === 'professional' && scope === 'pro');
              const net = Number(b.net_cashflow) || 0;
              const roiPct = b.actual_roi_pct;
              return (
                <div
                  key={key}
                  className={`rounded-lg border p-3 ${
                    highlighted ? 'border-accent-500 ring-1 ring-accent-500/40 bg-accent-500/5' : 'border-border bg-black/20'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <p className="text-xs font-semibold text-white">{t(labelKey, fallback)}</p>
                    <span className="text-[10px] text-muted whitespace-nowrap">
                      {b.asset_count} · {f(b.total_valuation)}
                    </span>
                  </div>
                  <div className="space-y-1 text-xs">
                    <div className="flex justify-between gap-2">
                      <span className="text-muted">{t('asset_summary_income', 'Income')}</span>
                      <span className="text-green-400 font-medium">{f(b.actual_inflows)}</span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-muted">{t('asset_summary_loans', 'Loans')}</span>
                      <span className="text-red-400">{f(b.loan_outflows)}</span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-muted">{t('asset_summary_other_spending', 'Other spending')}</span>
                      <span className="text-red-400">{f(b.other_outflows)}</span>
                    </div>
                    <div className="flex justify-between gap-2 pt-1 border-t border-border/50">
                      <span className="text-muted">{t('asset_summary_net_cashflow', 'Net cashflow')}</span>
                      <span className={`font-semibold ${net >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                        {net >= 0 ? '+' : ''}{f(net)}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-muted">{t('asset_summary_roi', 'ROI')}</span>
                      {roiPct != null ? (
                        <span className={`font-semibold ${Number(roiPct) >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                          {Number(roiPct) >= 0 ? '+' : ''}{Number(roiPct).toFixed(2)}%
                        </span>
                      ) : (
                        <span className="text-muted">—</span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
        </div>
        )}
      </div>

      {/* Mobile: Filter dropdown panel (toggled from header button) */}
      <div className="md:hidden mb-3">
        {mobileFiltersOpen && (
          <div className="mt-2 bg-surface rounded-xl border border-border p-3 space-y-3">
            <div>
              <label className="text-[10px] text-muted uppercase tracking-wider mb-1 block">{t('filter_type')}</label>
              <select
                value={filter}
                onChange={e => setFilter(e.target.value)}
                className="w-full bg-background border border-border rounded-lg px-3 py-2.5 text-sm text-white focus:outline-none focus:border-accent-500"
              >
                <option value="">{t('all')}</option>
                {TYPES.map(({ id, labelKey }) => (
                  <option key={id} value={id}>{t(labelKey)}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-[10px] text-muted uppercase tracking-wider mb-1 block">{t('scope_all')}</label>
              <ScopeSelect />
            </div>
            {filter && (
              <button
                onClick={() => setFilter('')}
                className="flex items-center gap-1 text-xs text-muted hover:text-white"
              >
                <X size={12} /> {t('clear_filters')}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Desktop: Filter pills */}
      <div className="hidden md:flex gap-2 mb-2 overflow-x-auto pb-1 scrollbar-none -mx-1 px-1">
        <button onClick={() => setFilter('')}
          className={`px-3 py-2.5 rounded-full text-xs font-medium min-h-[44px] transition-colors whitespace-nowrap flex-shrink-0 ${!filter ? 'bg-accent-500/20 text-accent-400' : 'bg-surface text-muted hover:text-white'}`}>
          {t('all')}
        </button>
        {TYPES.map(({ id, icon: Icon, labelKey }) => (
          <button key={id} onClick={() => setFilter(id)}
            className={`flex items-center gap-1.5 px-3 py-2.5 rounded-full text-xs font-medium min-h-[44px] transition-colors whitespace-nowrap flex-shrink-0 ${filter === id ? 'bg-accent-500/20 text-accent-400' : 'bg-surface text-muted hover:text-white'}`}>
            <Icon size={12} /> {t(labelKey)}
          </button>
        ))}
      </div>

      {/* Asset form */}
      {showForm && (
        <div className="bg-surface rounded-xl border border-border p-3.5 mb-3">
          <h2 className="text-sm font-medium text-muted uppercase tracking-wide mb-2">
            {editingId ? t('edit_asset') : t('new_asset')}
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <select value={form.type} onChange={e => setForm(f => ({ ...f, type: e.target.value }))}
              className="bg-black/30 border border-border rounded-lg px-3 py-2 text-sm">
              {TYPES.map(({ id, labelKey }) => <option key={id} value={id}>{t(labelKey)}</option>)}
            </select>
            <input placeholder={t('asset_name')} value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
              className="bg-black/30 border border-border rounded-lg px-3 py-2 text-sm" />
            <select
              value={form.usage === 'professional' && form.company_id ? form.company_id : form.usage}
              onChange={e => {
                const v = e.target.value;
                if (v === 'personal') setForm(f => ({ ...f, usage: 'personal', company_id: '' }));
                else {
                  const companyId = v;
                  setForm(f => ({ ...f, usage: 'professional', company_id: companyId }));
                }
              }}
              className="bg-black/30 border border-border rounded-lg px-3 py-2 text-sm"
            >
              <option value="personal">{t('scope_personal')}</option>
              {companies.filter(c => !c.ceased_at || String(c.id) === form.company_id).map(c => (
                <option key={c.id} value={c.id}>{companyOptionLabel(c)}</option>
              ))}
            </select>
            {/* Real estate specific: address + surface + estimation */}
            {form.type === 'real_estate' && (
              <>
                <div className="col-span-full relative">
                  <input placeholder="Adresse du bien..." value={addressQuery}
                    onChange={e => { setAddressQuery(e.target.value); setAddressSelected(false); setForm(f => ({ ...f, address: e.target.value })); }}
                    className="w-full bg-black/30 border border-border rounded-lg px-3 py-2 text-sm" />
                  {addressResults.length > 0 && (
                    <div className="absolute z-10 w-full mt-1 bg-surface border border-border rounded-lg shadow-lg max-h-40 overflow-y-auto">
                      {addressResults.map((r, i) => (
                        <button key={i} onClick={() => selectAddress(r)}
                          className="w-full text-left px-3 py-2 text-sm hover:bg-white/5 transition-colors">
                          {r.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <div className="flex gap-3">
                  <input placeholder="Surface (m²)" type="number" value={form.surface}
                    onChange={e => {
                      const s = e.target.value;
                      setForm(f => ({ ...f, surface: s }));
                      if (s && form.citycode) fetchEstimation(form.citycode, form.latitude, form.longitude, parseFloat(s), form.property_type);
                    }}
                    className="flex-1 bg-black/30 border border-border rounded-lg px-3 py-2 text-sm" />
                  <select value={form.property_type}
                    onChange={e => {
                      const pt = e.target.value;
                      setForm(f => ({ ...f, property_type: pt }));
                      if (form.surface && form.citycode) fetchEstimation(form.citycode, form.latitude, form.longitude, parseFloat(form.surface), pt);
                    }}
                    className="bg-black/30 border border-border rounded-lg px-3 py-2 text-sm">
                    <option value="Appartement">Appartement</option>
                    <option value="Maison">Maison</option>
                  </select>
                </div>
                {/* Estimation result */}
                {(form.estimated_value || estimating) && (
                  <div className="col-span-full bg-accent-500/10 border border-accent-500/20 rounded-lg p-3">
                    {estimating ? (
                      <p className="text-sm text-muted">Estimation en cours...</p>
                    ) : (
                      <div className="flex items-center justify-between">
                        <div>
                          <p className="text-xs text-muted">Estimation DVF (prix du marché)</p>
                          <p className="text-lg font-bold text-accent-400">{fmt(form.estimated_value!)}</p>
                          <p className="text-xs text-muted">{form.estimated_price_m2 != null ? formatAmount(form.estimated_price_m2, {}, 'fr-FR') : ''} €/m²</p>
                        </div>
                        <div className="text-right">
                          <p className="text-xs text-muted">Votre estimation</p>
                          <p className="text-sm font-medium">{form.current_value ? fmt(parseFloat(form.current_value)) : '—'}</p>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
            {/* Property usage */}
            {form.type === 'real_estate' && (
              <>
                <div className="col-span-full">
                  <label className="text-xs text-muted mb-1 block">Usage du bien</label>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {[
                      { id: 'principal', label: 'Résidence', desc: 'J\'y habite' },
                      { id: 'rented_long', label: 'Location', desc: 'Longue durée' },
                      { id: 'rented_short', label: 'Saisonnier', desc: 'Kozy / Airbnb' },
                      { id: 'vacant', label: 'Vacant', desc: 'Inoccupé' },
                    ].map(u => (
                      <button key={u.id} type="button"
                        onClick={() => setForm(f => ({ ...f, property_usage: u.id }))}
                        className={`text-left px-3 py-2 rounded-lg border text-sm transition-all ${form.property_usage === u.id ? 'border-accent-500 bg-accent-500/10 text-white' : 'border-border bg-black/20 text-muted hover:text-white'}`}>
                        <p className="font-medium text-xs flex items-center gap-1.5"><UsageIcon usage={u.id} /> {u.label}</p>
                        <p className="text-[10px] opacity-60">{u.desc}</p>
                      </button>
                    ))}
                  </div>
                </div>
                {/* Rent details for long-term rental */}
                {form.property_usage === 'rented_long' && (
                  <div className="col-span-full grid grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs text-muted mb-1 block">Loyer mensuel (€)</label>
                      <input type="number" placeholder="1200" value={form.monthly_rent}
                        onChange={e => setForm(f => ({ ...f, monthly_rent: e.target.value }))}
                        className="w-full bg-black/30 border border-border rounded-lg px-3 py-2 text-sm" />
                    </div>
                    <div>
                      <label className="text-xs text-muted mb-1 block">Locataire</label>
                      <input placeholder="Nom du locataire" value={form.tenant_name}
                        onChange={e => setForm(f => ({ ...f, tenant_name: e.target.value }))}
                        className="w-full bg-black/30 border border-border rounded-lg px-3 py-2 text-sm" />
                    </div>
                  </div>
                )}
                {/* Short-term rental — Kozy link */}
                {form.property_usage === 'rented_short' && (
                  <div className="col-span-full bg-blue-500/10 border border-blue-500/20 rounded-lg p-3">
                    <p className="text-xs text-blue-400 font-medium flex items-center gap-1.5"><UsageIcon usage="rented_short" /> Location courte durée</p>
                    <p className="text-xs text-muted mt-1">Connectez Kozy pour synchroniser automatiquement les revenus, le taux d'occupation et le prix moyen/nuit.</p>
                    <p className="text-xs text-muted mt-1">Paramètres &gt; Connecter Kozy</p>
                  </div>
                )}
              </>
            )}
            <input placeholder={t('purchase_price')} type="number" value={form.purchase_price}
              onChange={e => setForm(f => ({ ...f, purchase_price: e.target.value }))}
              className="bg-black/30 border border-border rounded-lg px-3 py-2 text-sm" />
            {form.type === 'real_estate' && (
              <input placeholder={t('notary_fees')} type="number" value={form.notary_fees}
                onChange={e => setForm(f => ({ ...f, notary_fees: e.target.value }))}
                className="bg-black/30 border border-border rounded-lg px-3 py-2 text-sm" />
            )}
            {form.type === 'real_estate' && (
              <input placeholder="Travaux (€)" type="number" value={form.travaux}
                onChange={e => setForm(f => ({ ...f, travaux: e.target.value }))}
                className="bg-black/30 border border-border rounded-lg px-3 py-2 text-sm" />
            )}
            <input placeholder={t('purchase_date')} type="date" value={form.purchase_date}
              onChange={e => setForm(f => ({ ...f, purchase_date: e.target.value }))}
              className="bg-black/30 border border-border rounded-lg px-3 py-2 text-sm" />
            <input placeholder={t('current_value')} type="number" value={form.current_value}
              onChange={e => setForm(f => ({ ...f, current_value: e.target.value }))}
              className="bg-black/30 border border-border rounded-lg px-3 py-2 text-sm" />
            {loanAccounts.length > 0 && (
              <select value={form.linked_loan_account_id}
                onChange={e => setForm(f => ({ ...f, linked_loan_account_id: e.target.value }))}
                className="bg-black/30 border border-border rounded-lg px-3 py-2 text-sm">
                <option value="">{t('link_loan')}</option>
                {loanAccounts.map(a => (
                  <option key={a.id} value={a.id}>{a.custom_name || a.name} ({f(a.balance)})</option>
                ))}
              </select>
            )}
            <textarea placeholder={t('notes')} value={form.notes} rows={2}
              onChange={e => setForm(f => ({ ...f, notes: e.target.value }))}
              className="bg-black/30 border border-border rounded-lg px-3 py-2 text-sm col-span-full" />
          </div>

          {/* Monthly costs */}
          <div className="mt-4">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs text-muted uppercase tracking-wide font-medium">{t('monthly_costs')}</span>
              <button onClick={addCost} className="text-xs text-accent-400 hover:text-accent-300">+ {t('add_cost')}</button>
            </div>
            {form.costs.map((cost, i) => (
              <div key={i} className="flex gap-2 mb-2">
                <input placeholder={t('cost_label')} value={cost.label}
                  onChange={e => updateCost(i, 'label', e.target.value)}
                  className="flex-1 bg-black/30 border border-border rounded-lg px-3 py-1.5 text-sm" />
                <input placeholder="€" type="number" value={cost.amount || ''}
                  onChange={e => updateCost(i, 'amount', parseFloat(e.target.value) || 0)}
                  className="w-24 bg-black/30 border border-border rounded-lg px-3 py-1.5 text-sm" />
                <select value={cost.frequency} onChange={e => updateCost(i, 'frequency', e.target.value)}
                  className="bg-black/30 border border-border rounded-lg px-2 py-1.5 text-xs">
                  <option value="monthly">/mois</option>
                  <option value="yearly">/an</option>
                  <option value="one_time">unique</option>
                </select>
                <button onClick={() => removeCost(i)} className="text-muted hover:text-red-400"><X size={14} /></button>
              </div>
            ))}
          </div>

          {/* Revenues — hidden for long-term rentals where rent is captured via monthly_rent */}
          {(form.type === 'real_estate' || form.revenues.length > 0) && form.property_usage !== 'rented_long' && (
            <div className="mt-4">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs text-muted uppercase tracking-wide font-medium">{t('monthly_revenues')}</span>
                <button onClick={addRevenue} className="text-xs text-accent-400 hover:text-accent-300">+ {t('add_revenue')}</button>
              </div>
              {form.revenues.map((rev, i) => (
                <div key={i} className="flex gap-2 mb-2">
                  <input placeholder={t('revenue_label')} value={rev.label}
                    onChange={e => updateRevenue(i, 'label', e.target.value)}
                    className="flex-1 bg-black/30 border border-border rounded-lg px-3 py-1.5 text-sm" />
                  <input placeholder="€" type="number" value={rev.amount || ''}
                    onChange={e => updateRevenue(i, 'amount', parseFloat(e.target.value) || 0)}
                    className="w-24 bg-black/30 border border-border rounded-lg px-3 py-1.5 text-sm" />
                  <select value={rev.frequency} onChange={e => updateRevenue(i, 'frequency', e.target.value)}
                    className="bg-black/30 border border-border rounded-lg px-2 py-1.5 text-xs">
                    <option value="monthly">/mois</option>
                    <option value="yearly">/an</option>
                  </select>
                  <button onClick={() => removeRevenue(i)} className="text-muted hover:text-red-400"><X size={14} /></button>
                </div>
              ))}
            </div>
          )}

          <div className="flex gap-2 mt-4">
            <button onClick={save} disabled={!form.name}
              className="px-4 py-2 rounded-lg text-sm font-medium bg-accent-500 text-black disabled:opacity-40">
              {editingId ? t('save') : t('create')}
            </button>
            <button onClick={() => { setShowForm(false); resetForm(); }}
              className="px-4 py-2 rounded-lg text-sm font-medium bg-transparent text-muted hover:text-white">
              {t('cancel')}
            </button>
          </div>
        </div>
      )}

      {/* Asset list */}
      {assetList.length === 0 ? (
        <div className="bg-surface rounded-xl border border-border p-8 text-center">
          <Home className="mx-auto text-muted mb-3" size={32} />
          <p className="text-muted text-sm">{t('no_assets')}</p>
        </div>
      ) : (
        <div className="space-y-3">
          {assetList.map(a => {
            const Icon = typeIcon(a.type);
            const expanded = expandedId === a.id;
            const netCashflow = a.monthly_revenues - a.monthly_costs;
            return (
              <div key={a.id} className="bg-surface rounded-xl border border-border overflow-hidden">
                {/* Main card — 2 lines on both mobile and desktop, tap to expand */}
                <div className="px-4 py-3 cursor-pointer hover:bg-surface-hover transition-colors"
                  onClick={() => setExpandedId(expanded ? null : a.id)}>
                  {/* Line 1: Icon + Name + Value + Change% ... Company badge + chevron */}
                  <div className="flex items-center gap-2">
                    {/* Desktop only: icon */}
                    <div className="hidden md:flex w-8 h-8 rounded-lg bg-accent-500/10 items-center justify-center flex-shrink-0">
                      <Icon size={16} className="text-accent-400" />
                    </div>
                    <p className="text-sm font-medium text-white truncate min-w-0">{a.name}</p>
                    <span className="text-sm font-semibold text-accent-400 flex-shrink-0">
                      {hideAmounts ? <span className="amount-masked">{fmtCompact(a.purchase_price || a.current_value || 0)}</span> : fmtCompact(a.purchase_price || a.current_value || 0)}
                    </span>
                    {a.pnl != null && (
                      <span className={`hidden md:inline text-xs font-medium flex-shrink-0 ${a.pnl >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                        {hideAmounts ? (
                          <span className="amount-masked">{fmtPct(a.pnl_percent!)}</span>
                        ) : (
                          fmtPct(a.pnl_percent!)
                        )}
                      </span>
                    )}
                    <span className="flex-1" />
                    {a.usage === 'professional' && a.company_id ? (
                      <span className="hidden md:inline px-1.5 py-0.5 rounded text-[10px] font-medium bg-purple-500/20 text-purple-400 flex-shrink-0 whitespace-nowrap">
                        {companies.find(c => c.id === a.company_id)?.name || t('scope_pro')}
                      </span>
                    ) : null}
                    <button
                      onClick={e => { e.stopPropagation(); deleteAsset(a.id); }}
                      className="p-1 text-muted hover:text-red-400 transition-colors flex-shrink-0"
                      title={t('delete')}
                    >
                      <Trash2 size={14} />
                    </button>
                    <ChevronDown size={14} className={`text-muted flex-shrink-0 transition-transform ${expanded ? '' : '-rotate-90'}`} />
                  </div>
                  {/* Line 2: Mobile: pnl | Desktop: loan badge + linked account */}
                  <div className="md:ml-[40px] mt-1 flex items-center gap-1.5 text-xs text-muted">
                    {/* Mobile only: pnl */}
                    {a.pnl != null && (
                      <span className={`md:hidden text-xs font-medium ${a.pnl >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                        {hideAmounts ? (
                          <span className="amount-masked">{a.pnl >= 0 ? '+' : ''}{fmtCompact(a.pnl)} ({fmtPct(a.pnl_percent!)})</span>
                        ) : (
                          <>{a.pnl >= 0 ? '+' : ''}{fmtCompact(a.pnl)} ({fmtPct(a.pnl_percent!)})</>
                        )}
                      </span>
                    )}
                    {/* Desktop: usage badge + loan + cashflow */}
                    {a.type === 'real_estate' && a.property_usage && (
                      <span className={`hidden md:inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium ${
                        a.property_usage === 'principal' ? 'bg-blue-500/20 text-blue-400' :
                        a.property_usage === 'rented_long' ? 'bg-green-500/20 text-green-400' :
                        a.property_usage === 'rented_short' ? 'bg-amber-500/20 text-amber-400' :
                        'bg-white/5 text-muted'
                      }`}>
                        <UsageIcon usage={a.property_usage} size={12} />
                        {a.property_usage === 'principal' ? 'Résidence' : a.property_usage === 'rented_long' ? '' : a.property_usage === 'rented_short' ? 'Saisonnier' : 'Vacant'}
                        {a.property_usage === 'rented_long' && a.monthly_rent ? ` ${fmtCompact(a.monthly_rent)}/m` : ''}
                      </span>
                    )}
                    {a.loan_name && <span className="hidden md:inline-flex items-center gap-1 min-w-0"><Link2 size={12} className="flex-shrink-0" aria-hidden /><span className="truncate">{a.loan_name}</span></span>}
                    {netCashflow !== 0 && (
                      <span className={`hidden md:inline font-medium ${netCashflow >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                        {netCashflow >= 0 ? '+' : ''}{fmtCompact(netCashflow)}/m
                      </span>
                    )}
                  </div>
                </div>

                {/* Expanded details */}
                {expanded && (
                  <div className="px-4 pb-3 border-t border-border/50 pt-3">
                    {/* Action buttons */}
                    <div className="flex gap-2 mb-3">
                      <button onClick={e => { e.stopPropagation(); startEdit(a); }} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs text-muted hover:text-white bg-white/5 hover:bg-white/10 transition-colors"><Pencil size={12} /> {t('edit')}</button>
                      <button onClick={e => { e.stopPropagation(); deleteAsset(a.id); }} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs text-muted hover:text-red-400 bg-white/5 hover:bg-red-500/10 transition-colors"><Trash2 size={12} /> {t('delete')}</button>
                      {a.type === 'real_estate' && (
                        <button onClick={e => { e.stopPropagation(); navigate(`/property-arbitrage?asset=${a.id}`); }} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs text-muted hover:text-white bg-white/5 hover:bg-white/10 transition-colors"><Scale size={12} /> {t('tool_property_arbitrage')}</button>
                      )}
                    </div>
                    {a.purchase_date && <p className="text-xs text-muted mb-2">{t('purchased')} {new Date(a.purchase_date).toLocaleDateString('fr-FR')}</p>}
                    <div className="grid grid-cols-2 gap-3 text-sm">
                      {a.purchase_price != null && (
                        <div>
                          <p className="text-[10px] text-muted uppercase">{t('purchase_price')}</p>
                          <p>{f(a.purchase_price)}</p>
                        </div>
                      )}
                      {a.notary_fees != null && a.notary_fees > 0 && (
                        <div>
                          <p className="text-[10px] text-muted uppercase">{t('notary_fees')}</p>
                          <p>{f(a.notary_fees)}</p>
                        </div>
                      )}
                      {a.travaux != null && a.travaux > 0 && (
                        <div>
                          <p className="text-[10px] text-muted uppercase">Travaux</p>
                          <p>{f(a.travaux)}</p>
                        </div>
                      )}
                      {a.purchase_price != null && ((a.notary_fees && a.notary_fees > 0) || (a.travaux && a.travaux > 0)) && (
                        <div>
                          <p className="text-[10px] text-muted uppercase">Investissement total</p>
                          <p className="font-semibold">{f(a.purchase_price + (a.notary_fees || 0) + (a.travaux || 0))}</p>
                        </div>
                      )}
                      {a.current_value != null && (
                        <div>
                          <p className="text-[10px] text-muted uppercase">{t('current_value')}</p>
                          <p className="text-accent-400 font-semibold">{f(a.current_value)}</p>
                        </div>
                      )}
                      {a.loan_balance != null && (
                        <div>
                          <p className="text-[10px] text-muted uppercase">{t('linked_loan')}</p>
                          <p className="text-red-400">{f(a.loan_balance)}</p>
                        </div>
                      )}
                      {a.pnl != null && (
                        <div>
                          <p className="text-[10px] text-muted uppercase">P&L</p>
                          <p className={a.pnl >= 0 ? 'text-green-400 font-semibold' : 'text-red-400 font-semibold'}>
                            {a.pnl >= 0 ? '+' : ''}{f(a.pnl)}
                          </p>
                        </div>
                      )}
                    </div>

                    {/* DVF Estimation vs User value */}
                    {a.estimated_value != null && (
                      <div className="mt-3 bg-accent-500/5 border border-accent-500/20 rounded-lg p-3">
                        <div className="flex justify-between items-center">
                          <div>
                            <p className="text-[10px] text-muted uppercase">Estimation marché (DVF)</p>
                            <p className="text-accent-400 font-semibold">{f(a.estimated_value)}</p>
                            {a.estimated_price_m2 && <p className="text-[10px] text-muted">{formatAmount(a.estimated_price_m2, {}, 'fr-FR')} €/m²</p>}
                          </div>
                          <div className="text-right">
                            <p className="text-[10px] text-muted uppercase">Votre estimation</p>
                            <p className="font-semibold">{a.current_value ? f(a.current_value) : '—'}</p>
                            {a.current_value && a.estimated_value && (
                              <p className={`text-[10px] ${a.current_value > a.estimated_value ? 'text-green-400' : 'text-orange-400'}`}>
                                {a.current_value > a.estimated_value ? '+' : ''}{((a.current_value - a.estimated_value) / a.estimated_value * 100).toFixed(1)}% vs marché
                              </p>
                            )}
                          </div>
                        </div>
                        {a.surface && <p className="text-[10px] text-muted mt-1">{a.surface} m² · {a.property_type} · {a.address}</p>}
                      </div>
                    )}

                    {/* Costs */}
                    {a.costs.length > 0 && (
                      <div className="mt-3">
                        <p className="text-[10px] text-muted uppercase mb-1">{t('monthly_costs')} ({f(a.monthly_costs)}/mois)</p>
                        <div className="space-y-1">
                          {a.costs.map((c, i) => (
                            <div key={i} className="flex justify-between text-xs">
                              <span className="text-muted">{c.label}</span>
                              <span>{f(c.amount)}{c.frequency === 'yearly' ? '/an' : c.frequency === 'one_time' ? '' : '/mois'}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Revenues — show a.revenues entries, plus monthly_rent for rented_long */}
                    {(a.revenues.length > 0 || (a.property_usage === 'rented_long' && a.monthly_rent)) && (
                      <div className="mt-3">
                        <p className="text-[10px] text-muted uppercase mb-1">{t('monthly_revenues')} ({f(a.monthly_revenues)}/mois)</p>
                        <div className="space-y-1">
                          {a.revenues.map((r, i) => (
                            <div key={i} className="flex justify-between text-xs">
                              <span className="text-muted">{r.label}</span>
                              <span className="text-green-400">{f(r.amount)}{r.frequency === 'yearly' ? '/an' : '/mois'}</span>
                            </div>
                          ))}
                          {a.property_usage === 'rented_long' && a.monthly_rent && (
                            <div className="flex justify-between text-xs">
                              <span className="text-muted">Loyer mensuel</span>
                              <span className="text-green-400">{f(Number(a.monthly_rent))}/mois</span>
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Net cashflow (including loan payment). Uses real matched
                        rental revenue from the actual cashflow when available. */}
                    {(a.costs.length > 0 || a.revenues.length > 0 || a.loan_balance != null ||
                      (cashflow && cashflow.asset?.id === a.id && cashflow.booking_match?.matched_bookings > 0)) && (() => {
                      const matchedRevenue = cashflow && cashflow.asset?.id === a.id && cashflow.booking_match?.matched_bookings > 0
                        ? Number(cashflow.monthly?.income) || 0
                        : null;
                      const monthlyRevenues = matchedRevenue != null ? matchedRevenue : a.monthly_revenues;
                      const monthlyCf = monthlyRevenues - a.monthly_costs;
                      const annualCf = monthlyCf * 12;
                      const usingReal = matchedRevenue != null;
                      return (
                        <div className="mt-3 pt-2 border-t border-border/50 space-y-1">
                          <div className="flex justify-between text-sm font-medium">
                            <span>
                              Cashflow mensuel
                              {usingReal && (
                                <span className="ml-1 text-[10px] font-normal text-muted">
                                  ({t('matched_revenue_used', 'matched rental revenue')})
                                </span>
                              )}
                            </span>
                            <span className={monthlyCf >= 0 ? 'text-green-400' : 'text-red-400'}>
                              {monthlyCf >= 0 ? '+' : ''}{f(monthlyCf)}/mois
                            </span>
                          </div>
                          <div className="flex justify-between text-sm font-medium">
                            <span>Cashflow annuel</span>
                            <span className={annualCf >= 0 ? 'text-green-400' : 'text-red-400'}>
                              {annualCf >= 0 ? '+' : ''}{f(annualCf)}/an
                            </span>
                          </div>
                          {a.purchase_price != null && annualCf !== 0 && (
                            <div className="flex justify-between text-xs text-muted">
                              <span>Rendement brut</span>
                              <span>{((monthlyRevenues * 12) / (a.purchase_price + (a.notary_fees || 0) + (a.travaux || 0)) * 100).toFixed(1)}%</span>
                            </div>
                          )}
                        </div>
                      );
                    })()}

                    {/* Actual bank-linked income & outcome / ROI — manual estimates and loan stay separate */}
                    <div className="mt-4 pt-3 border-t border-border/50">
                      <div className="flex items-center justify-between gap-2 mb-2">
                        <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">
                          {t('asset_actual_cashflow', 'Income & outcome / actual ROI')}
                        </p>
                        <div className="flex gap-1 text-[11px]">
                          {a.kozy_property_id && (
                            <button
                              onClick={async e => {
                                e.stopPropagation();
                                setMatchingBookings(true);
                                setCashflowError(null);
                                try {
                                  const res = await authFetch(`${API}/assets/match-bookings`, {
                                    method: 'POST',
                                    headers: { 'Content-Type': 'application/json' },
                                    body: JSON.stringify({}),
                                  });
                                  const data = await res.json().catch(() => ({}));
                                  if (!res.ok) {
                                    setCashflowError(data.error || t('booking_match_error', 'Booking matching failed'));
                                  } else {
                                    setCashflowRefresh(x => x + 1);
                                  }
                                } catch (err: any) {
                                  setCashflowError(err?.message || t('booking_match_error', 'Booking matching failed'));
                                } finally {
                                  setMatchingBookings(false);
                                }
                              }}
                              disabled={matchingBookings}
                              className="px-2 py-0.5 rounded-md border border-border text-muted hover:text-white disabled:opacity-50"
                              title={t('match_bookings', 'Match bookings')}
                            >
                              {matchingBookings ? '…' : t('match_bookings', 'Match bookings')}
                            </button>
                          )}
                          {(['12m', 'ytd', 'all'] as const).map(p => (
                            <button
                              key={p}
                              onClick={e => { e.stopPropagation(); setCashflowPeriod(p); }}
                              className={`px-2 py-0.5 rounded-md border transition-colors ${
                                cashflowPeriod === p
                                  ? 'bg-accent-500/20 border-accent-500/50 text-accent-400'
                                  : 'border-border text-muted hover:text-white'
                              }`}
                            >
                              {p === '12m' ? t('period_12m', '12 months') : p === 'ytd' ? t('period_ytd', 'YTD') : t('period_all', 'All')}
                            </button>
                          ))}
                        </div>
                      </div>
                      {cashflowLoading ? (
                        <p className="text-xs text-muted">{t('asset_cashflow_loading', 'Loading actual cashflow...')}</p>
                      ) : cashflowError ? (
                        <p className="text-xs text-red-400">{cashflowError}</p>
                      ) : cashflow && cashflow.actual && (
                        <div className="space-y-3">
                          {cashflow.booking_match?.total_bookings > 0 && (
                            <p className="text-[10px] text-muted">
                              {cashflow.booking_match.matched_bookings}/{cashflow.booking_match.total_bookings}{' '}
                              {t('booking_match_rate', 'bookings matched')}
                            </p>
                          )}
                          {cashflow.booking_match?.refreshing && (
                            <p className="text-[10px] text-muted">{t('booking_match_refreshing', 'Matching bookings...')}</p>
                          )}
                          {cashflow.booking_match?.last_error && !cashflow.booking_match?.refreshing && (
                            <p className="text-[10px] text-red-400">
                              {t('booking_match_background_error', 'Booking matching failed')}: {cashflow.booking_match.last_error}
                            </p>
                          )}
                          <div className="grid grid-cols-3 gap-2 text-center">
                            <div className="bg-green-500/5 border border-green-500/20 rounded-lg p-2">
                              <p className="text-[10px] text-muted uppercase">{t('actual_income', 'Actual income')}</p>
                              <p className="text-sm font-semibold text-green-400">{f(cashflow.actual.income)}</p>
                            </div>
                            <div className="bg-red-500/5 border border-red-500/20 rounded-lg p-2">
                              <p className="text-[10px] text-muted uppercase">{t('actual_outcome', 'Actual outcome')}</p>
                              <p className="text-sm font-semibold text-red-400">{f(cashflow.actual.outcome)}</p>
                            </div>
                            <div className="bg-white/5 border border-border rounded-lg p-2">
                              <p className="text-[10px] text-muted uppercase">{t('actual_net_cashflow', 'Actual net cashflow')}</p>
                              <p className={`text-sm font-semibold ${cashflow.actual.net_cashflow >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                                {cashflow.actual.net_cashflow >= 0 ? '+' : ''}{f(cashflow.actual.net_cashflow)}
                              </p>
                            </div>
                          </div>

                          <div className="grid grid-cols-2 gap-2 text-xs">
                            <div className="flex justify-between gap-2">
                              <span className="text-muted">{t('monthly', 'Monthly')} ({t('actual_net_cashflow', 'Actual net cashflow')})</span>
                              <span className={cashflow.monthly.net_cashflow >= 0 ? 'text-green-400' : 'text-red-400'}>
                                {cashflow.monthly.net_cashflow >= 0 ? '+' : ''}{f(cashflow.monthly.net_cashflow)}
                              </span>
                            </div>
                            <div className="flex justify-between gap-2">
                              <span className="text-muted">{t('annualized', 'Annualized')} ({t('actual_net_cashflow', 'Actual net cashflow')})</span>
                              <span className={cashflow.annualized.net_cashflow >= 0 ? 'text-green-400' : 'text-red-400'}>
                                {cashflow.annualized.net_cashflow >= 0 ? '+' : ''}{f(cashflow.annualized.net_cashflow)}
                              </span>
                            </div>
                            {a.type === 'real_estate' && cashflow.roi.applicable ? (
                              <>
                                <div className="flex justify-between gap-2">
                                  <span className="text-muted">{t('actual_roi', 'Actual ROI')}</span>
                                  <span className={cashflow.roi.percent >= 0 ? 'text-green-400 font-semibold' : 'text-red-400 font-semibold'}>
                                    {cashflow.roi.percent >= 0 ? '+' : ''}{Number(cashflow.roi.percent).toFixed(2)}%
                                  </span>
                                </div>
                                <div className="flex justify-between gap-2">
                                  <span className="text-muted">
                                    {cashflow.roi.basis_source === 'acquisition_cost'
                                      ? t('roi_basis_acquisition', 'Basis: acquisition cost')
                                      : t('roi_basis_current_value', 'Basis: current value')}
                                  </span>
                                  <span>{f(cashflow.roi.basis)}</span>
                                </div>
                              </>
                            ) : (
                              <>
                                <div className="flex justify-between gap-2">
                                  <span className="text-muted">{t('net_cost_of_ownership', 'Net cost of ownership')}</span>
                                  <span className="text-red-400 font-semibold">{f(cashflow.cost_of_ownership.net_cost_of_ownership)}</span>
                                </div>
                                <div className="flex justify-between gap-2">
                                  <span className="text-muted">{t('total_outcome', 'Total outcome')}</span>
                                  <span>{f(cashflow.cost_of_ownership.total_outcome)}</span>
                                </div>
                              </>
                            )}
                          </div>

                          {/* Breakdown by category */}
                          {cashflow.breakdown.by_category.length > 0 && (
                            <div>
                              <p className="text-[10px] text-muted uppercase mb-1">{t('by_category', 'By category')}</p>
                              <div className="space-y-1">
                                {cashflow.breakdown.by_category.map((c: any) => (
                                  <div key={c.category} className="flex justify-between gap-2 text-xs">
                                    <span className="text-muted min-w-0 inline-flex items-center gap-1.5"><CategoryIcon category={c.category} /><span className="truncate">{c.category}</span></span>
                                    <span className="flex-shrink-0">
                                      {c.income > 0 && <span className="text-green-400">+{f(c.income)}</span>}
                                      {c.income > 0 && c.outcome > 0 && <span className="text-muted"> / </span>}
                                      {c.outcome > 0 && <span className="text-red-400">-{f(c.outcome)}</span>}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}

                          {/* Linked recurring series */}
                          {cashflow.recurring.length > 0 && (
                            <div>
                              <p className="text-[10px] text-muted uppercase mb-1">{t('linked_series', 'Linked recurring series')}</p>
                              <div className="space-y-1">
                                {cashflow.recurring.map((r: any) => (
                                  <div key={r.id} className="flex justify-between gap-2 text-xs">
                                    <span className="text-muted truncate inline-flex items-center gap-1">
                                      <Link2 size={10} className="text-blue-400" /> {r.display_name}
                                    </span>
                                    <span className={r.period_net >= 0 ? 'text-green-400' : 'text-red-400'}>
                                      {r.period_net >= 0 ? '+' : ''}{f(r.period_net)}
                                      <span className="text-muted"> ({r.period_count})</span>
                                    </span>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}

                          {/* Linked transactions */}
                          <div>
                            <p className="text-[10px] text-muted uppercase mb-1">
                              {t('linked_transactions', 'Linked transactions')} ({cashflow.transactions.length})
                            </p>
                            {cashflow.transactions.length === 0 ? (
                              <p className="text-xs text-muted">{t('no_linked_transactions', 'No linked transactions for this period')}</p>
                            ) : (
                              <div className="space-y-1 max-h-48 overflow-y-auto pr-1">
                                {cashflow.transactions.slice(0, 50).map((tx: any) => (
                                  <div key={tx.id} className="flex justify-between gap-2 text-xs">
                                    <span className="text-muted truncate">
                                      {tx.date?.slice(0, 10)} · {tx.label}
                                      {tx.is_mortgage && (
                                        <span className="ml-1 px-1 py-0.5 rounded bg-amber-500/15 text-amber-400 text-[9px]">
                                          {t('mortgage_badge', 'Mortgage')}
                                        </span>
                                      )}
                                      {tx.is_recurring && (
                                        <span className="ml-1 px-1 py-0.5 rounded bg-accent-500/15 text-accent-400 text-[9px]">
                                          {t('recurring_badge', 'Recurring')}
                                        </span>
                                      )}
                                    </span>
                                    <span className={`flex-shrink-0 ${tx.amount >= 0 ? 'text-green-400' : 'text-white'}`}>
                                      {tx.amount >= 0 ? '+' : ''}{f(tx.amount)}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>

                          {/* Manual estimates — explicitly not part of actual totals */}
                          <div className="bg-white/5 rounded-lg p-2">
                            <p className="text-[10px] text-muted uppercase mb-1">
                              {t('manual_estimates', 'Manual estimates (not included in actual)')}
                            </p>
                            <div className="grid grid-cols-2 gap-x-4 gap-y-0.5 text-xs">
                              <span className="text-muted">{t('monthly_revenues', 'Monthly revenues')}</span>
                              <span className="text-right text-green-400">{f(cashflow.manual.monthly_revenues)}</span>
                              <span className="text-muted">{t('monthly_costs', 'Monthly costs')}</span>
                              <span className="text-right text-red-400">{f(cashflow.manual.monthly_costs)}</span>
                              <span className="text-muted">{t('manual_net_cashflow', 'Manual net cashflow')}</span>
                              <span className={`text-right ${cashflow.manual.monthly_net >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                                {cashflow.manual.monthly_net >= 0 ? '+' : ''}{f(cashflow.manual.monthly_net)}
                              </span>
                            </div>
                          </div>

                          {/* Linked loan — shown separately, never added to actual totals */}
                          {cashflow.loan.linked && (
                            <div className="bg-amber-500/5 border border-amber-500/20 rounded-lg p-2 text-xs">
                              <p className="text-[10px] text-muted uppercase mb-1">
                                {t('linked_loan_separate', 'Linked loan (shown separately, not added to actual totals)')}
                              </p>
                              {cashflow.loan.name && <p className="text-white truncate">{cashflow.loan.name}</p>}
                              {!cashflow.loan.unavailable && (
                                <div className="grid grid-cols-2 gap-x-4 gap-y-0.5 mt-1">
                                  <span className="text-muted">{t('mortgage_instalment', 'Instalment')}</span>
                                  <span className="text-right">{f(cashflow.loan.monthly_total)}/{t('monthly_short', 'mo')}</span>
                                  <span className="text-muted">{t('annualized', 'Annualized')}</span>
                                  <span className="text-right">{f(cashflow.loan.annualized_total)}</span>
                                </div>
                              )}
                              {cashflow.loan.mortgage_transaction_count > 0 && (
                                <p className="text-[10px] text-amber-400 mt-1">
                                  {t('mortgage_transactions', 'Linked mortgage transactions')}: {cashflow.loan.mortgage_transaction_count} · {f(cashflow.loan.mortgage_transactions_total)}
                                </p>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {a.notes && <p className="mt-2 text-xs text-muted italic">{a.notes}</p>}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      {/* Kozy Properties Section */}
      {!!prefs?.kozy_enabled && kozyProperties.length > 0 && (
        <div className="mt-6">
          <h2 className="text-sm font-medium text-muted uppercase tracking-wide mb-3 flex items-center gap-2">
            <Home size={14} /> {t('kozy_properties')}
          </h2>
          <div className="space-y-2">
            {kozyProperties.map((p: any, i: number) => (
              <div key={p.id || i} className="bg-surface rounded-xl border border-border px-4 py-3 flex items-center justify-between">
                <div>
                  <span className="text-sm font-medium">{p.name}</span>
                  {p.address && <span className="text-xs text-muted ml-2">{p.address}</span>}
                </div>
                <div className="flex items-center gap-4 text-xs text-muted">
                  {p.revenue != null && (
                    <span className="text-green-400">{t('kozy_revenue')}: {hideAmounts ? <span className="amount-masked">{fmt(p.revenue)}</span> : fmt(p.revenue)}</span>
                  )}
                  {p.occupancy != null && (
                    <span>{t('kozy_occupancy')}: {Math.round(p.occupancy * 100)}%</span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {filter === 'real_estate' && assetList.some(a => a.latitude && a.longitude) && (
        <div className="mt-4">
          <Suspense fallback={<div className="h-72 bg-surface rounded-xl border border-border animate-pulse" />}>
            <AssetMap assets={assetList} />
          </Suspense>
        </div>
      )}

      <ConfirmDialog
        open={!!confirmAction}
        title={t('delete')}
        message={confirmAction?.message || ''}
        variant="danger"
        onConfirm={() => confirmAction?.onConfirm()}
        onCancel={() => setConfirmAction(null)}
      />
    </div>
  );
}
