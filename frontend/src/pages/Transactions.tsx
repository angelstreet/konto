import { API } from '../config';
import { openBankPage } from '../bankReturn';
import { useSearchParams } from 'react-router-dom';
import { useState, useEffect, useRef, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowLeftRight, Search, ChevronLeft, ChevronRight, ArrowUpRight, ArrowDownLeft, SlidersHorizontal, X, RefreshCw, AlertTriangle, TrendingUp, TrendingDown, ChevronDown, Bitcoin, ArrowUp, Repeat, Pencil, Check, Link2, Tag as TagIcon } from 'lucide-react';
import { useFilter } from '../FilterContext';
import { useAmountVisibility } from '../AmountVisibilityContext';
import EyeToggle from '../components/EyeToggle';
import ScopeSelect from '../components/ScopeSelect';
import PendingBadge from '../components/PendingBadge';
import { useAuth } from '@clerk/clerk-react';
import { usePreferences } from '../PreferencesContext';
import { formatAmount as formatMoneyAmount } from '../lib/money';
import { useCategoryLabel } from '../categoryI18n';
import CategoryIcon from '../components/CategoryIcon';
import { mergeCategoryOptions } from '../lib/categories';
import TransactionCategories, { type Direction } from '../components/TransactionCategories';
import TransactionTags from '../components/TransactionTags';
import TagEditor from '../components/TagEditor';
import type { Tag, TagSummary } from '../../../backend/src/transactions/tags.types';
import type { CategorySummary } from '../../../backend/src/transactions/categorySummary.types';
const clerkEnabledTx = !!import.meta.env.VITE_CLERK_PUBLISHABLE_KEY;

interface Transaction {
  id: number;
  bank_account_id: number;
  date: string;
  amount: number;
  label: string;
  category: string | null;
  category_source?: string | null;
  category_override?: string | null;
  icon?: string | null;
  color?: string | null;
  counterparty_key?: string | null;
  display_name?: string | null;
  is_recurring?: boolean;
  pending?: boolean;
  recurring_id?: number | null;
  recurring_cadence?: string | null;
  asset_id?: number | null;
  asset_name?: string | null;
  asset_source?: string | null;
  tags?: Tag[];
  account_name: string;
  account_custom_name: string | null;
  account_currency: string | null;
}

interface Account {
  id: number;
  name: string;
  custom_name: string | null;
  provider: string;
  connection_expired: number;
  type: string;
  last_sync: string | null;
}

interface Investment {
  id: number;
  bank_account_id: number;
  label: string;
  isin_code: string | null;
  quantity: number;
  unit_price: number;
  unit_value: number;
  valuation: number;
  diff: number;
  diff_percent: number;
  portfolio_share: number;
  currency: string;
}

interface CachedTransactions {
  transactions: Transaction[];
  total: number;
}

interface CachedInvestments {
  investments: Investment[];
  total_valuation: number;
  total_diff: number;
}

const PAGE_SIZE = 100;
const MONTH_KEYS = ['month_jan','month_feb','month_mar','month_apr','month_may','month_jun','month_jul','month_aug','month_sep','month_oct','month_nov','month_dec'];

/** The last time this month came round: a month picked without a year means that one. */
function latestYearOf(month: number, now = new Date()): string {
  return String(month <= now.getMonth() + 1 ? now.getFullYear() : now.getFullYear() - 1);
}

interface CategoryOption {
  name: string;
  icon: string | null;
  color: string | null;
}

interface AssetOption {
  id: number;
  name: string;
  type: string;
}

export default function Transactions() {
  const { t } = useTranslation();
  const categoryLabel = useCategoryLabel();
  let getTokenTx: (() => Promise<string | null>) | undefined;
  if (clerkEnabledTx) { try { const auth = useAuth(); getTokenTx = auth.getToken; } catch {} }
  const getTokenRef = useRef(getTokenTx);
  getTokenRef.current = getTokenTx;

  const apiFetchRef = useRef(async (url: string, opts?: RequestInit) => {
    const headers: Record<string, string> = { ...(opts?.headers as Record<string, string> || {}) };
    if (clerkEnabledTx && getTokenRef.current) {
      const token = await getTokenRef.current();
      if (token) headers['Authorization'] = `Bearer ${token}`;
    }
    return fetch(url, { ...opts, headers });
  });
  const apiFetch = apiFetchRef.current;
  const apiFetchJson = async (url: string) => apiFetch(url).then(r => r.json());

  const { hideAmounts, toggleHideAmounts } = useAmountVisibility();
  const { scope, appendScope } = useFilter();
  // Filters a link to this page may ask for.
  const [linked] = useSearchParams();
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [search, setSearch] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [accountFilter, setAccountFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [expandedInvId, setExpandedInvId] = useState<number | null>(null);
  const [showFilters, setShowFilters] = useState(false);
  const [yearFilter, setYearFilter] = useState(() => linked.get('year') ?? '');
  const [monthFilter, setMonthFilter] = useState(() => linked.get('month') ?? '');
  const [categoryFilter, setCategoryFilter] = useState(() => linked.get('category') ?? '');
  const [assetFilter, setAssetFilter] = useState('');
  // A tag id, or 'none'
  const [tagFilter, setTagFilter] = useState(() => linked.get('tag') ?? '');
  const [allTags, setAllTags] = useState<Tag[]>([]);
  const [overview, setOverview] = useState<'categories' | 'tags'>(() => (linked.get('tag') ? 'tags' : 'categories'));
  const [tagSummary, setTagSummary] = useState<{ key: string; data: TagSummary } | null>(null);
  // Spending or income in the overview. It filters the list only with a category picked there.
  const [direction, setDirection] = useState<Direction>('debit');
  const [pickedInOverview, setPickedInOverview] = useState(false);
  const directionFilter = pickedInOverview && categoryFilter ? direction : overview === 'tags' && tagFilter ? 'all' : '';
  const [summary, setSummary] = useState<{ key: string; data: CategorySummary } | null>(null);
  const [assets, setAssets] = useState<AssetOption[]>([]);
  const [categories, setCategories] = useState<CategoryOption[]>([]);
  const categoryOptions = useMemo(
    () => mergeCategoryOptions(categories, transactions.map(tx => tx.category_override || tx.category)),
    [categories, transactions],
  );
  const [editingCategoryId, setEditingCategoryId] = useState<number | null>(null);
  const [categoryDraft, setCategoryDraft] = useState('');
  const [assetDraft, setAssetDraft] = useState('');
  const [applyAllSimilar, setApplyAllSimilar] = useState(false);
  const [savingCategory, setSavingCategory] = useState(false);
  const [categoryError, setCategoryError] = useState<string | null>(null);
  const [availableYears, setAvailableYears] = useState<string[]>([]);
  const hasActiveFilters = !!accountFilter || !!search || !!yearFilter || !!monthFilter || !!categoryFilter || !!assetFilter || !!tagFilter;
  const [syncing, setSyncing] = useState(false);
  const [investments, setInvestments] = useState<Investment[]>([]);
  const [investmentsTotal, setInvestmentsTotal] = useState({ valuation: 0, diff: 0 });
  const [fetchVersion, setFetchVersion] = useState(0);
  const [summaryVersion, setSummaryVersion] = useState(0);

  // Caches keyed by filter params
  const txCache = useRef<Map<string, CachedTransactions>>(new Map());
  const invCache = useRef<Map<string, CachedInvestments>>(new Map());

  const filteredAccount = accountFilter ? accounts.find(a => String(a.id) === accountFilter) : null;
  const isInvestmentView = filteredAccount?.type === 'investment' && filteredAccount?.provider !== 'blockchain';
  const powensAccounts = accounts.filter(a => a.provider === 'powens');
  const hasPowensAccounts = powensAccounts.length > 0;

  // Synchronous cache read during render — prevents flicker
  const txCacheKey = `${accountFilter}|${page}|${search}|${scope}|${yearFilter}|${monthFilter}|${categoryFilter}|${directionFilter}|${assetFilter}|${tagFilter}`;
  const invCacheKey = `inv|${accountFilter}`;
  const [prevTxKey, setPrevTxKey] = useState('');
  const [prevInvKey, setPrevInvKey] = useState('');
  if (txCacheKey !== prevTxKey) {
    setPrevTxKey(txCacheKey);
    const cached = txCache.current.get(txCacheKey);
    if (cached) {
      setTransactions(cached.transactions);
      setTotal(cached.total);
      setLoading(false);
    }
  }
  if (invCacheKey !== prevInvKey) {
    setPrevInvKey(invCacheKey);
    const cached = invCache.current.get(invCacheKey);
    if (cached) {
      setInvestments(cached.investments);
      setInvestmentsTotal({ valuation: cached.total_valuation, diff: cached.total_diff });
      setLoading(false);
    }
  }

  const syncAccounts = async () => {
    // For blockchain accounts, call the blockchain sync endpoint
    if (filteredAccount?.provider === 'blockchain') {
      setSyncing(true);
      try {
        await apiFetch(`${API}/accounts/${filteredAccount.id}/sync-blockchain`, { method: 'POST' });
        txCache.current.clear();
        invCache.current.clear();
        setFetchVersion(v => v + 1);
      } finally {
        setSyncing(false);
      }
      return;
    }

    const toSync = filteredAccount ? [filteredAccount] : powensAccounts;
    if (toSync.length === 0) return;
    setSyncing(true);
    try {
      for (const acc of toSync) {
        const res = await apiFetch(`${API}/bank/accounts/${acc.id}/sync`, { method: 'POST' });
        const result = await res.json();
        if (result.reconnect_required) {
          const connectRes = await apiFetchJson(`${API}/bank/connect-url`);
          openBankPage(connectRes.url, true);
          return;
        }
      }
      // Invalidate caches and re-fetch
      txCache.current.clear();
      invCache.current.clear();
      setFetchVersion(v => v + 1);
    } finally {
      setSyncing(false);
    }
  };

  // Filters the list on screen was loaded for: the same list again refreshes in place.
  const loadedKey = useRef('');

  // Always fetch transactions (even for investment accounts) so data is ready when switching back
  useEffect(() => {
    const controller = new AbortController();

    // Only show loading if no cached data (cache is read synchronously in render above)
    if (!txCache.current.has(txCacheKey) && loadedKey.current !== txCacheKey) {
      setLoading(true);
    }

    const effectivePageSize = monthFilter ? 500 : PAGE_SIZE;
    const params = new URLSearchParams({
      limit: String(effectivePageSize),
      offset: String(page * effectivePageSize),
    });
    if (accountFilter) params.set('account_id', accountFilter);
    if (search) params.set('search', search);
    if (yearFilter) params.set('year', yearFilter);
    if (monthFilter) params.set('month', monthFilter);
    if (categoryFilter) params.set('category', categoryFilter);
    if (assetFilter) params.set('asset_id', assetFilter);
    if (tagFilter) params.set('tag', tagFilter);
    if (directionFilter) params.set('direction', directionFilter);
    if (scope === 'personal') params.set('usage', 'personal');
    else if (scope === 'pro') params.set('usage', 'professional');
    else if (typeof scope === 'number') params.set('company_id', String(scope));

    apiFetch(`${API}/transactions?${params}`, { signal: controller.signal })
      .then(r => r.json())
      .then(res => {
        if (!controller.signal.aborted) {
          // Tagging or deleting can leave fewer pages than before
          if (page > 0 && res.total > 0 && res.transactions.length === 0) {
            setPage(Math.ceil(res.total / effectivePageSize) - 1);
            return;
          }
          loadedKey.current = txCacheKey;
          setTransactions(res.transactions);
          setTotal(res.total);
          if (res.years) setAvailableYears(res.years);
          txCache.current.set(txCacheKey, { transactions: res.transactions, total: res.total });
          setLoading(false);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [page, accountFilter, search, yearFilter, monthFilter, categoryFilter, directionFilter, assetFilter, tagFilter, scope, fetchVersion]);

  // Totals per category, for the same filters as the list except the category itself
  const summaryKey = [accountFilter, search, scope, yearFilter, monthFilter, assetFilter, tagFilter].join('|');
  useEffect(() => {
    if (isInvestmentView) return;
    const controller = new AbortController();
    const params = new URLSearchParams();
    if (accountFilter) params.set('account_id', accountFilter);
    if (search) params.set('search', search);
    if (yearFilter) params.set('year', yearFilter);
    if (monthFilter) params.set('month', monthFilter);
    if (assetFilter) params.set('asset_id', assetFilter);
    if (tagFilter) params.set('tag', tagFilter);
    apiFetch(appendScope(`${API}/transactions/categories?${params}`), { signal: controller.signal })
      .then(r => (r.ok ? r.json() : null))
      .then(res => { if (!controller.signal.aborted) setSummary(Array.isArray(res?.expenses) ? { key: summaryKey, data: res } : null); })
      .catch(() => { if (!controller.signal.aborted) setSummary(null); });
    return () => controller.abort();
  }, [accountFilter, search, yearFilter, monthFilter, assetFilter, tagFilter, scope, isInvestmentView, summaryVersion, fetchVersion]);

  // Money in and out per tag, for the same filters as the list except the tag itself
  const tagSummaryKey = [accountFilter, search, scope, yearFilter, monthFilter, categoryFilter, assetFilter].join('|');
  useEffect(() => {
    if (isInvestmentView || overview !== 'tags') return;
    const controller = new AbortController();
    const params = new URLSearchParams();
    if (accountFilter) params.set('account_id', accountFilter);
    if (search) params.set('search', search);
    if (yearFilter) params.set('year', yearFilter);
    if (monthFilter) params.set('month', monthFilter);
    if (categoryFilter) params.set('category', categoryFilter);
    if (assetFilter) params.set('asset_id', assetFilter);
    apiFetch(appendScope(`${API}/transactions/tags?${params}`), { signal: controller.signal })
      .then(r => (r.ok ? r.json() : null))
      .then(res => { if (!controller.signal.aborted) setTagSummary(Array.isArray(res?.tags) ? { key: tagSummaryKey, data: res } : null); })
      .catch(() => { if (!controller.signal.aborted) setTagSummary(null); });
    return () => controller.abort();
  }, [overview, tagSummaryKey, isInvestmentView, summaryVersion, fetchVersion]);

  const fetchTags = () => {
    apiFetchJson(`${API}/tags`)
      .then((d: { tags?: Tag[] }) => setAllTags(d.tags || []))
      .catch(() => {});
  };
  useEffect(fetchTags, []);

  const reloadTags = () => {
    txCache.current.clear();
    fetchTags();
    setFetchVersion(v => v + 1);
  };
  const pickTag = (tag: string) => { setTagFilter(tag); setPage(0); };
  const pickOverview = (next: 'categories' | 'tags') => {
    setOverview(next);
    // The category picked in the overview has no other control once that view is gone
    if (pickedInOverview) { setCategoryFilter(''); setPickedInOverview(false); setPage(0); }
  };

  const pickCategory = (category: string) => {
    const clear = category === categoryFilter;
    setCategoryFilter(clear ? '' : category);
    setPickedInOverview(!clear);
    setPage(0);
  };
  const pickDirection = (next: Direction) => {
    if (next === direction) return;
    setDirection(next);
    if (pickedInOverview) setCategoryFilter('');
    setPickedInOverview(false);
    setPage(0);
  };
  const pickMonth = (month: number | null) => {
    setMonthFilter(month === null || monthFilter === String(month) ? '' : String(month));
    if (month !== null && !yearFilter) setYearFilter(latestYearOf(month));
    setPage(0);
  };

  // Keep the selected month in view on phones, where the strip scrolls
  const monthStrip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const strip = monthStrip.current;
    const on = strip?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (strip && on) strip.scrollLeft = on.offsetLeft - strip.offsetLeft - (strip.clientWidth - on.offsetWidth) / 2;
  }, [monthFilter, yearFilter]);

  // Fetch available categories for the filter and inline picker
  useEffect(() => {
    apiFetchJson(`${API}/categories`)
      .then((d: { categories?: CategoryOption[] }) => setCategories(d.categories || []))
      .catch(() => {});
  }, []);

  // Fetch assets for the filter and inline asset picker
  useEffect(() => {
    apiFetchJson(appendScope(`${API}/assets`))
      .then((d: any) => setAssets(Array.isArray(d) ? d : []))
      .catch(() => {});
  }, [scope, appendScope]);

  // Fetch accounts
  useEffect(() => {
    apiFetchJson(appendScope(API + '/bank/accounts'))
      .then((accs: Account[]) => setAccounts(accs))
      .catch(() => {});
  }, [scope, appendScope]);

  // Fetch investments when filtering to an investment account
  useEffect(() => {
    if (!isInvestmentView) {
      setInvestments([]);
      setInvestmentsTotal({ valuation: 0, diff: 0 });
      return;
    }

    const controller = new AbortController();

    // Only show loading if no cached data (cache is read synchronously in render above)
    if (!invCache.current.has(invCacheKey)) {
      setLoading(true);
    }

    apiFetch(`${API}/investments?account_id=${accountFilter}`, { signal: controller.signal })
      .then(r => r.json())
      .then((data: any) => {
        if (!controller.signal.aborted) {
          const inv = data.investments || [];
          const totVal = data.total_valuation || 0;
          const totDiff = data.total_diff || 0;
          setInvestments(inv);
          setInvestmentsTotal({ valuation: totVal, diff: totDiff });
          invCache.current.set(invCacheKey, { investments: inv, total_valuation: totVal, total_diff: totDiff });
          setLoading(false);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setInvestments([]);
          setInvestmentsTotal({ valuation: 0, diff: 0 });
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [accountFilter, isInvestmentView, fetchVersion]);

  const totalPages = Math.ceil(total / PAGE_SIZE);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    setSearch(searchInput);
    setPage(0);
  };

  const startEditCategory = (tx: Transaction) => {
    setEditingCategoryId(tx.id);
    setCategoryDraft(tx.category || 'autre');
    setAssetDraft(tx.asset_id != null ? String(tx.asset_id) : '');
    setApplyAllSimilar(false);
    setCategoryError(null);
  };

  const saveCategory = async (tx: Transaction) => {
    if (!categoryDraft) return;
    setSavingCategory(true);
    setCategoryError(null);
    try {
      const nextAssetId = assetDraft ? Number(assetDraft) : null;
      const res = await apiFetch(`${API}/transactions/${tx.id}/category`, {
        method: 'PATCH',
        body: JSON.stringify({
          category: categoryDraft,
          asset_id: nextAssetId,
          apply_to_counterparty: applyAllSimilar,
        }),
      });
      if (!res.ok) throw new Error(`API ${res.status}`);
      const payload = await res.json();
      const meta = categoryOptions.find(c => c.name === categoryDraft);
      const nextCategory = payload?.transaction?.category || categoryDraft;
      const nextIcon = meta?.icon || tx.icon;
      const nextColor = meta?.color || tx.color;
      const nextSource = applyAllSimilar ? 'user_rule' : 'override';
      const payloadAssetId = payload?.transaction?.asset_id !== undefined
        ? payload.transaction.asset_id
        : nextAssetId;
      const payloadAssetName = payload?.transaction?.asset_name !== undefined
        ? payload.transaction.asset_name
        : (assets.find(a => a.id === nextAssetId)?.name || null);
      if (applyAllSimilar) {
        txCache.current.clear();
        setFetchVersion(v => v + 1);
      } else {
        setTransactions(prev => {
          const next = prev.map(item => item.id === tx.id
            ? {
                ...item,
                category: nextCategory,
                category_override: categoryDraft,
                category_source: nextSource,
                icon: nextIcon,
                color: nextColor,
                asset_id: payloadAssetId ?? null,
                asset_name: payloadAssetId != null ? payloadAssetName : null,
                asset_source: applyAllSimilar ? 'rule' : (payloadAssetId != null ? 'direct' : null),
              }
            : item);
          txCache.current.set(txCacheKey, { transactions: next, total });
          return next;
        });
      }
      // The edit can move this row, or the other side of a transfer, in or out of the filtered list
      txCache.current.clear();
      if (categoryFilter) setFetchVersion(v => v + 1);
      else setSummaryVersion(v => v + 1);
      setEditingCategoryId(null);
    } catch {
      setCategoryError(t('category_update_error', 'Could not update category'));
    } finally {
      setSavingCategory(false);
    }
  };

  // Amounts are stored in EUR; show them in the user's display currency.
  const { formatCurrency: fmtCur } = usePreferences();
  const fmtPct = (p: number) => `${(p * 100).toFixed(1)}%`;

  const formatDate = (d: string) => {
    try {
      return new Date(d).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' });
    } catch { return d; }
  };

  const cryptoCurrencies = new Set(['BTC', 'ETH', 'SOL', 'XRP', 'POL', 'BNB', 'AVAX']);

  const formatAmount = (n: number, currency?: string | null): React.ReactNode => {
    let formatted: string;
    if (currency && cryptoCurrencies.has(currency)) {
      formatted = `${formatMoneyAmount(n, { minimumFractionDigits: 2 })} ${currency}`;
    } else {
      // Converts from the account's own currency, not just EUR.
      formatted = fmtCur(n, currency || 'EUR');
    }
    if (hideAmounts) return <span className="amount-masked">{formatted}</span>;
    return formatted;
  };

  return (
    <div>
      <div className="flex items-center justify-between gap-2 mb-2 h-10">
        <div className="flex items-center gap-2 min-w-0">
          <h1 className="text-xl font-semibold whitespace-nowrap">{isInvestmentView ? t('positions') : t('nav_transactions')}</h1>
          <EyeToggle hidden={hideAmounts} onToggle={toggleHideAmounts} />
          <span className="text-sm text-muted whitespace-nowrap">{isInvestmentView ? investments.length : total}</span>
        </div>
        <div className="flex items-center gap-2 flex-shrink-0">
          {/* Mobile: single Filtrer button */}
          <div className="md:hidden">
            <button
              onClick={() => setShowFilters(!showFilters)}
              className={`flex items-center gap-2 px-3 py-2.5 rounded-lg text-sm font-medium min-h-[44px] transition-colors ${
                hasActiveFilters ? 'bg-accent-500/20 text-accent-400' : 'bg-surface text-muted hover:text-white'
              }`}
            >
              <SlidersHorizontal size={16} />
              {t('filters')}
              {hasActiveFilters && (
                <span className="w-2 h-2 rounded-full bg-accent-500" />
              )}
              <ChevronDown size={14} aria-hidden />
            </button>
          </div>
          {/* Desktop: scope select */}
          <span className="hidden md:block"><ScopeSelect /></span>
        </div>
      </div>

      {/* Mobile filter panel */}
      {showFilters && (
        <div className="md:hidden mb-3 bg-surface rounded-xl border border-border p-3 space-y-3">
          <form onSubmit={handleSearch}>
            <div className="relative">
              <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
              <input
                type="text"
                value={searchInput}
                onChange={e => setSearchInput(e.target.value)}
                placeholder={t('search_transactions')}
                className="w-full bg-background border border-border rounded-lg pl-9 pr-4 py-2.5 text-sm text-white focus:outline-none focus:border-accent-500 transition-colors"
              />
            </div>
          </form>
          <select
            value={accountFilter}
            onChange={e => { setAccountFilter(e.target.value); setPage(0); }}
            className="w-full bg-background border border-border rounded-lg px-3 py-2.5 text-sm text-white focus:outline-none focus:border-accent-500"
          >
            <option value="">{t('all_accounts_filter')}</option>
            {accounts.map(acc => (
              <option key={acc.id} value={acc.id}>
                {acc.custom_name || acc.name}
              </option>
            ))}
          </select>
          <select
            value={categoryFilter}
            onChange={e => { setCategoryFilter(e.target.value); setPickedInOverview(false); setPage(0); }}
            className="w-full bg-background border border-border rounded-lg px-3 py-2.5 text-sm text-white focus:outline-none focus:border-accent-500"
          >
            <option value="">{t('all_categories', 'All categories')}</option>
            <option value="uncategorized">{t('uncategorized', 'Uncategorized')}</option>
            {categoryOptions.map(cat => (
              <option key={cat.name} value={cat.name}>
                {categoryLabel(cat.name)}
              </option>
            ))}
          </select>
          <select
            value={assetFilter}
            onChange={e => { setAssetFilter(e.target.value); setPage(0); }}
            className="w-full bg-background border border-border rounded-lg px-3 py-2.5 text-sm text-white focus:outline-none focus:border-accent-500"
          >
            <option value="">{t('all_assets', 'All assets')}</option>
            <option value="none">{t('unlinked_asset', 'Unlinked')}</option>
            {assets.map(asset => (
              <option key={asset.id} value={String(asset.id)}>
                {asset.name}
              </option>
            ))}
          </select>
          {allTags.length > 0 && (
            <select
              value={tagFilter}
              onChange={e => pickTag(e.target.value)}
              aria-label={t('tags')}
              className="w-full bg-background border border-border rounded-lg px-3 py-2.5 text-sm text-white focus:outline-none focus:border-accent-500"
            >
              <option value="">{t('all_tags')}</option>
              <option value="none">{t('tag_none')}</option>
              {allTags.map(tag => <option key={tag.id} value={String(tag.id)}>{tag.name}</option>)}
            </select>
          )}
          {availableYears.length > 0 && (
            <select
              value={yearFilter}
              onChange={e => { setYearFilter(e.target.value); setMonthFilter(''); setPage(0); }}
              className="w-full bg-background border border-border rounded-lg px-3 py-2.5 text-sm text-white focus:outline-none focus:border-accent-500"
            >
              <option value="">{t('all_years', 'All years')}</option>
              {availableYears.map(y => (
                <option key={y} value={y}>{y}</option>
              ))}
            </select>
          )}
          <ScopeSelect />
          {hasActiveFilters && (
            <button
              onClick={() => { setAccountFilter(''); setYearFilter(''); setMonthFilter(''); setCategoryFilter(''); setAssetFilter(''); setTagFilter(''); setSearch(''); setSearchInput(''); setPage(0); }}
              className="flex items-center gap-1 text-xs text-muted hover:text-white"
            >
              <X size={12} /> {t('clear_filters')}
            </button>
          )}
        </div>
      )}

      {/* Desktop filters */}
      <div className="hidden md:flex flex-row gap-3 mb-2">
        <form onSubmit={handleSearch} className="flex-1 min-w-[160px]">
          <div className="relative">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input
              type="text"
              value={searchInput}
              onChange={e => setSearchInput(e.target.value)}
              placeholder={t('search_transactions')}
              className="w-full bg-surface border border-border rounded-lg pl-9 pr-4 py-2 text-sm text-white focus:outline-none focus:border-accent-500 transition-colors"
            />
          </div>
        </form>
        <select
          value={accountFilter}
          onChange={e => { setAccountFilter(e.target.value); setPage(0); }}
          className="min-w-0 max-w-[180px] text-ellipsis bg-surface border border-border rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-accent-500"
        >
          <option value="">{t('all_accounts_filter')}</option>
          {accounts.map(acc => (
            <option key={acc.id} value={acc.id}>
              {acc.custom_name || acc.name}
            </option>
          ))}
        </select>
        <select
          value={categoryFilter}
          onChange={e => { setCategoryFilter(e.target.value); setPickedInOverview(false); setPage(0); }}
          className="min-w-0 max-w-[180px] text-ellipsis bg-surface border border-border rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-accent-500"
        >
          <option value="">{t('all_categories', 'All categories')}</option>
          <option value="uncategorized">{t('uncategorized', 'Uncategorized')}</option>
          {categoryOptions.map(cat => (
            <option key={cat.name} value={cat.name}>
              {categoryLabel(cat.name)}
            </option>
          ))}
        </select>
        <select
          value={assetFilter}
          onChange={e => { setAssetFilter(e.target.value); setPage(0); }}
          className="min-w-0 max-w-[180px] text-ellipsis bg-surface border border-border rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-accent-500"
        >
          <option value="">{t('all_assets', 'All assets')}</option>
          <option value="none">{t('unlinked_asset', 'Unlinked')}</option>
          {assets.map(asset => (
            <option key={asset.id} value={String(asset.id)}>
              {asset.name}
            </option>
          ))}
        </select>
        {allTags.length > 0 && (
          <select
            value={tagFilter}
            onChange={e => pickTag(e.target.value)}
            aria-label={t('tags')}
            className="min-w-0 max-w-[180px] text-ellipsis bg-surface border border-border rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-accent-500"
          >
            <option value="">{t('all_tags')}</option>
            <option value="none">{t('tag_none')}</option>
            {allTags.map(tag => <option key={tag.id} value={String(tag.id)}>{tag.name}</option>)}
          </select>
        )}
        {availableYears.length > 0 && (
          <select
            value={yearFilter}
            onChange={e => { setYearFilter(e.target.value); setMonthFilter(''); setPage(0); }}
            className="min-w-0 max-w-[180px] text-ellipsis bg-surface border border-border rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-accent-500"
          >
            <option value="">{t('all_years', 'All years')}</option>
            {availableYears.map(y => (
              <option key={y} value={y}>{y}</option>
            ))}
          </select>
        )}
      </div>

      {/* Month pills */}
      <div ref={monthStrip} className="flex gap-1 mb-3 overflow-x-auto scrollbar-none md:flex-wrap">
        {[null, ...MONTH_KEYS.keys()].map(index => {
          const month = index === null ? null : index + 1;
          const on = monthFilter === (month === null ? '' : String(month));
          return (
            <button
              key={month ?? 'all'}
              type="button"
              aria-pressed={on}
              title={month === null ? t('tx_overview_all_months') : undefined}
              onClick={() => pickMonth(month)}
              className={`flex-shrink-0 h-9 md:h-7 px-3 md:px-2.5 rounded-lg text-xs font-medium transition-colors ${
                on ? 'bg-accent-500/25 text-accent-400' : 'bg-surface text-muted hover:text-white'
              }`}
            >
              {index === null ? (yearFilter || t('all_years')) : t(MONTH_KEYS[index])}
            </button>
          );
        })}
      </div>

      {!isInvestmentView && (
        <div className="flex gap-1 mb-2">
          {(['categories', 'tags'] as const).map(id => (
            <button
              key={id}
              type="button"
              aria-pressed={overview === id}
              onClick={() => pickOverview(id)}
              className={`h-11 md:h-8 px-3 rounded-lg text-[13px] font-medium transition-colors ${
                overview === id ? 'bg-accent-500/25 text-accent-400' : 'text-muted hover:text-white'
              }`}
            >
              {t(id)}
            </button>
          ))}
        </div>
      )}
      {!isInvestmentView && overview === 'tags' && tagSummary && (
        <TransactionTags
          summary={tagSummary.data}
          loading={tagSummary.key !== tagSummaryKey}
          selected={tagFilter}
          onSelect={pickTag}
          onChanged={reloadTags}
          apiFetch={apiFetch}
        />
      )}
      {!isInvestmentView && overview === 'categories' && summary && (summary.data.expenses.length > 0 || summary.data.income.length > 0) && (
        <TransactionCategories
          summary={summary.data}
          loading={summary.key !== summaryKey}
          direction={direction}
          onDirection={pickDirection}
          selected={categoryFilter === 'uncategorized' ? 'autre' : categoryFilter}
          onSelect={pickCategory}
        />
      )}
      {!isInvestmentView && pickedInOverview && categoryFilter && (
        <button
          type="button"
          onClick={() => pickCategory(categoryFilter)}
          aria-label={`${t('clear_filters')}: ${categoryLabel(categoryFilter)}`}
          className="inline-flex items-center gap-2 h-9 px-3 mb-2 rounded-full bg-accent-500/15 text-accent-400 text-[13px]"
        >
          {categoryLabel(categoryFilter)} <X size={14} aria-hidden />
        </button>
      )}

      {/* Content: positions for investment accounts, transactions for others */}
      {loading ? (
        <div className="bg-surface rounded-xl border border-border p-8 text-center">
          <p className="text-muted text-sm">...</p>
        </div>
      ) : isInvestmentView ? (
        /* === POSITIONS VIEW === */
        investments.length === 0 ? (
          <div className="bg-surface rounded-xl border border-border p-8 text-center">
            {filteredAccount?.provider === 'blockchain' ? (
              <>
                <Bitcoin className="mx-auto text-muted mb-3" size={32} />
                <p className="text-muted text-sm">{t('no_transactions')}</p>
              </>
            ) : (
              <>
                <TrendingUp className="mx-auto text-muted mb-3" size={32} />
                <p className="text-muted text-sm mb-4">{t('no_investments')}</p>
                {!filteredAccount?.last_sync && (
                  <button
                    onClick={syncAccounts}
                    disabled={syncing}
                    className="inline-flex items-center gap-2 text-sm font-medium px-4 py-2 rounded-lg bg-accent-500 text-black transition-colors"
                  >
                    <RefreshCw size={14} className={syncing ? 'animate-spin' : ''} />
                    {t('sync')}
                  </button>
                )}
              </>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            {/* Portfolio summary — only show when multiple positions */}
            {investments.length > 1 && (
              <div className="bg-surface rounded-xl border border-border p-4">
                <div className="flex items-baseline justify-between">
                  <div>
                    <p className="text-xs text-muted uppercase tracking-wider mb-1">{t('total_value')}</p>
                    <p className="text-2xl font-bold text-white">
                      {hideAmounts
                        ? <span className="amount-masked">{fmtCur(investmentsTotal.valuation)}</span>
                        : fmtCur(investmentsTotal.valuation)
                      }
                    </p>
                  </div>
                  <div className="text-right">
                    <p className={`text-lg font-semibold ${investmentsTotal.diff >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                      {investmentsTotal.diff >= 0 ? '+' : ''}{hideAmounts
                        ? <span className="amount-masked">{fmtCur(investmentsTotal.diff)}</span>
                        : fmtCur(investmentsTotal.diff)
                      }
                    </p>
                    <p className="text-xs text-muted">{investments.length} {t('positions')}</p>
                  </div>
                </div>
              </div>
            )}

            {/* Positions list */}
            <div className="bg-surface rounded-xl border border-border overflow-hidden">
              <div className="divide-y divide-border">
                {investments.map(inv => {
                  const isExpanded = investments.length === 1 || expandedInvId === inv.id;
                  const totalCost = inv.quantity * inv.unit_price;
                  return (
                    <div key={inv.id}>
                      <div
                        onClick={investments.length > 1 ? () => setExpandedInvId(isExpanded ? null : inv.id) : undefined}
                        className={`flex items-center gap-3 px-4 py-3 ${investments.length > 1 ? 'hover:bg-surface-hover cursor-pointer' : ''} transition-colors`}
                      >
                        <div className={`flex-shrink-0 w-9 h-9 rounded-lg flex items-center justify-center text-xs font-bold ${inv.diff >= 0 ? 'bg-green-500/15 text-green-400' : 'bg-red-500/15 text-red-400'}`}>
                          {inv.diff >= 0 ? <TrendingUp size={16} /> : <TrendingDown size={16} />}
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-medium text-white truncate">{inv.label}</p>
                          <div className="flex items-center gap-1.5 text-xs text-muted">
                            {inv.isin_code && <span className="font-mono text-[10px] opacity-70">{inv.isin_code}</span>}
                            <span className="opacity-40">·</span>
                            <span>{inv.quantity} {t('units')}</span>
                          </div>
                        </div>
                        <div className="text-right flex-shrink-0">
                          <p className="text-sm font-semibold text-white">
                            {hideAmounts
                              ? <span className="amount-masked">{fmtCur(inv.valuation)}</span>
                              : fmtCur(inv.valuation)
                            }
                          </p>
                          <p className={`text-xs font-medium ${inv.diff >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                            {inv.diff >= 0 ? '+' : ''}{fmtCur(inv.diff)} <span className="opacity-70">({fmtPct(inv.diff_percent)})</span>
                          </p>
                        </div>
                        {investments.length > 1 && (
                          <ChevronDown size={14} className={`text-muted flex-shrink-0 transition-transform ${isExpanded ? 'rotate-180' : ''}`} />
                        )}
                      </div>
                      {/* Detail panel — always visible for single position, expandable for multiple */}
                      {isExpanded && (
                        <div className={`px-4 pb-4 pt-1 pl-[3.75rem] ${investments.length > 1 ? 'border-t border-border/50' : ''}`}>
                          <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-3 text-xs">
                            <div>
                              <span className="text-muted">{t('buy_price')}</span>
                              <p className="text-white font-medium">{fmtCur(inv.unit_price)}</p>
                            </div>
                            <div>
                              <span className="text-muted">{t('current_value')}</span>
                              <p className="text-white font-medium">{fmtCur(inv.unit_value)}</p>
                            </div>
                            <div>
                              <span className="text-muted">{t('units')}</span>
                              <p className="text-white font-medium">{inv.quantity}</p>
                            </div>
                            <div>
                              <span className="text-muted">{t('total_cost')}</span>
                              <p className="text-white font-medium">
                                {hideAmounts ? <span className="amount-masked">{fmtCur(totalCost)}</span> : fmtCur(totalCost)}
                              </p>
                            </div>
                            <div>
                              <span className="text-muted">{t('total_value')}</span>
                              <p className="text-white font-medium">
                                {hideAmounts ? <span className="amount-masked">{fmtCur(inv.valuation)}</span> : fmtCur(inv.valuation)}
                              </p>
                            </div>
                            <div>
                              <span className="text-muted">{t('pnl')}</span>
                              <p className={`font-semibold ${inv.diff >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                                {inv.diff >= 0 ? '+' : ''}{hideAmounts ? <span className="amount-masked">{fmtCur(inv.diff)}</span> : fmtCur(inv.diff)}
                                {' '}({fmtPct(inv.diff_percent)})
                              </p>
                            </div>
                            {investments.length > 1 && inv.portfolio_share > 0 && (
                              <div className="col-span-2 sm:col-span-3">
                                <span className="text-muted">{t('portfolio_weight')}</span>
                                <div className="flex items-center gap-2 mt-1">
                                  <div className="flex-1 h-1.5 bg-border rounded-full overflow-hidden">
                                    <div className="h-full bg-accent-500 rounded-full" style={{ width: `${Math.min(inv.portfolio_share * 100, 100)}%` }} />
                                  </div>
                                  <span className="text-white font-medium text-xs">{(inv.portfolio_share * 100).toFixed(1)}%</span>
                                </div>
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )
      ) : transactions.length === 0 ? (
        /* === EMPTY TRANSACTIONS === */
        <div className="bg-surface rounded-xl border border-border p-8 text-center">
          {filteredAccount?.connection_expired ? (
            <>
              <AlertTriangle className="mx-auto text-red-400 mb-3" size={32} />
              <p className="text-red-400 text-sm font-medium mb-1">{t('connection_expired_title')}</p>
              <p className="text-muted text-xs mb-4">{t('connection_expired_desc')}</p>
              <button
                onClick={syncAccounts}
                disabled={syncing}
                className="inline-flex items-center gap-2 text-sm font-medium px-4 py-2 rounded-lg bg-red-500/20 text-red-400 hover:bg-red-500/30 transition-colors"
              >
                <RefreshCw size={14} className={syncing ? 'animate-spin' : ''} />
                {t('reconnect')}
              </button>
            </>
          ) : filteredAccount?.provider === 'blockchain' ? (
            <>
              <Bitcoin className="mx-auto text-muted mb-3" size={32} />
              <p className="text-muted text-sm mb-4">{t('no_transactions')}</p>
              <button
                onClick={syncAccounts}
                disabled={syncing}
                className="inline-flex items-center gap-2 text-sm font-medium px-4 py-2 rounded-lg bg-accent-500 text-black transition-colors"
              >
                <RefreshCw size={14} className={syncing ? 'animate-spin' : ''} />
                {t('sync')}
              </button>
            </>
          ) : (filteredAccount?.provider === 'powens' && !filteredAccount.last_sync) || (!filteredAccount && hasPowensAccounts) ? (
            <>
              <ArrowLeftRight className="mx-auto text-muted mb-3" size={32} />
              <p className="text-muted text-sm mb-4">{t('no_transactions')}</p>
              <button
                onClick={syncAccounts}
                disabled={syncing}
                className="inline-flex items-center gap-2 text-sm font-medium px-4 py-2 rounded-lg bg-accent-500 text-black transition-colors"
              >
                <RefreshCw size={14} className={syncing ? 'animate-spin' : ''} />
                {t('sync')}
              </button>
            </>
          ) : (
            <>
              <ArrowLeftRight className="mx-auto text-muted mb-3" size={32} />
              <p className="text-muted text-sm">{t('no_transactions')}</p>
            </>
          )}
        </div>
      ) : (
        /* === TRANSACTIONS LIST === */
        <div className="bg-surface rounded-xl border border-border overflow-hidden">
          <div className="divide-y divide-border">
            {transactions.map(tx => (
              <div key={tx.id}>
                <div
                  onClick={() => setExpandedId(expandedId === tx.id ? null : tx.id)}
                  className="flex items-center gap-3 px-4 py-3 hover:bg-surface-hover transition-colors cursor-pointer"
                >
                  <div className={`flex-shrink-0 w-8 h-8 rounded-full flex items-center justify-center ${
                    tx.amount >= 0 ? 'bg-green-500/20' : 'bg-red-500/20'
                  }`}>
                    {tx.amount >= 0
                      ? <ArrowDownLeft size={14} className="text-green-400" />
                      : <ArrowUpRight size={14} className="text-red-400" />
                    }
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="text-sm text-white truncate">{tx.label || '—'}</p>
                      {tx.pending && <PendingBadge />}
                    </div>
                    <div className="flex items-center gap-1.5 text-xs text-muted min-w-0">
                      <span className="sm:hidden">{formatDate(tx.date)}</span>
                      <span className="hidden sm:inline">{formatDate(tx.date)}</span>
                      <span className="opacity-40">·</span>
                      <span className="truncate">{tx.account_custom_name || tx.account_name}</span>
                      {tx.category && (
                        <span className="inline-flex items-center gap-1 text-accent-400 truncate hidden sm:inline-flex">
                          {tx.category && <CategoryIcon category={tx.category} />}
                          {categoryLabel(tx.category)}
                        </span>
                      )}
                      {tx.is_recurring && (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-accent-500/15 text-accent-400 text-[10px] font-medium flex-shrink-0">
                          <Repeat size={10} />
                          {t('recurring_badge', 'Recurring')}
                        </span>
                      )}
                      {tx.asset_id != null && tx.asset_name && (
                        <span
                          title={t('linked_asset', 'Linked asset')}
                          className="hidden sm:inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-400 text-[10px] font-medium flex-shrink-0 max-w-[140px] truncate"
                        >
                          <Link2 size={10} />
                          {tx.asset_name}
                        </span>
                      )}
                      {!!tx.tags?.length && (
                        <span
                          title={tx.tags.map(tag => tag.name).join(', ')}
                          className="hidden sm:inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-accent-500/15 text-accent-400 text-[10px] font-medium flex-shrink-0 max-w-[160px]"
                        >
                          <TagIcon size={10} className="flex-shrink-0" />
                          <span className="truncate">{tx.tags[0].name}</span>
                          {tx.tags.length > 1 && <span>+{tx.tags.length - 1}</span>}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className={`text-sm font-semibold flex-shrink-0 text-right ${
                    tx.amount >= 0 ? 'text-green-400' : 'text-white'
                  }`}>
                    <span>{tx.amount >= 0 ? '+' : ''}{formatAmount(tx.amount, tx.account_currency)}</span>
                    {tx.category && <p className="text-[10px] text-accent-400 font-normal sm:hidden flex items-center justify-end gap-1 ml-auto max-w-[96px]"><CategoryIcon category={tx.category} size={12} /><span className="truncate">{categoryLabel(tx.category)}</span></p>}
                    {tx.is_recurring && <p className="text-[10px] text-accent-400 font-normal sm:hidden truncate max-w-[80px] inline-flex items-center gap-0.5"><Repeat size={10} />{t('recurring_badge', 'Recurring')}</p>}
                    {tx.asset_id != null && tx.asset_name && <p className="text-[10px] text-blue-400 font-normal sm:hidden truncate max-w-[80px] inline-flex items-center gap-0.5"><Link2 size={10} />{tx.asset_name}</p>}
                    {!!tx.tags?.length && <p className="text-[10px] text-accent-400 font-normal sm:hidden flex items-center justify-end gap-0.5 ml-auto max-w-[96px]"><TagIcon size={10} className="flex-shrink-0" /><span className="truncate">{tx.tags[0].name}</span>{tx.tags.length > 1 && <span>+{tx.tags.length - 1}</span>}</p>}
                  </div>
                </div>
                {expandedId === tx.id && (
                  <div className="px-4 pb-3 pl-[3.75rem] grid grid-cols-2 gap-x-6 gap-y-2 text-xs border-t border-border/50 pt-3">
                    <div>
                      <span className="text-muted">{t('date')}</span>
                      <p className="text-white">{formatDate(tx.date)}</p>
                    </div>
                    <div>
                      <span className="text-muted">{t('amount')}</span>
                      <p className={tx.amount >= 0 ? 'text-green-400' : 'text-red-400'}>
                        {tx.amount >= 0 ? '+' : ''}{formatAmount(tx.amount, tx.account_currency)}
                      </p>
                    </div>
                    <div>
                      <span className="text-muted">{t('account')}</span>
                      <p className="text-white">{tx.account_custom_name || tx.account_name}</p>
                    </div>
                    <div>
                      <span className="text-muted">{t('category')}</span>
                      {editingCategoryId === tx.id ? (
                        <div className="mt-1 space-y-2">
                          <select
                            value={categoryDraft}
                            onChange={e => setCategoryDraft(e.target.value)}
                            className="w-full bg-background border border-border rounded-lg px-2 py-1.5 text-xs text-white focus:outline-none focus:border-accent-500"
                          >
                            {categoryOptions.length === 0 && (
                              <option value={categoryDraft}>{categoryLabel(categoryDraft)}</option>
                            )}
                            {categoryOptions.map(cat => (
                              <option key={cat.name} value={cat.name}>
                                {categoryLabel(cat.name)}
                              </option>
                            ))}
                          </select>
                          <select
                            value={assetDraft}
                            onChange={e => setAssetDraft(e.target.value)}
                            aria-label={t('asset', 'Asset')}
                            className="w-full bg-background border border-border rounded-lg px-2 py-1.5 text-xs text-white focus:outline-none focus:border-accent-500"
                          >
                            <option value="">{t('no_asset', 'No asset')}</option>
                            {assets.map(asset => (
                              <option key={asset.id} value={String(asset.id)}>
                                {asset.name}
                              </option>
                            ))}
                          </select>
                          <label className="flex items-center gap-2 text-muted cursor-pointer">
                            <input
                              type="checkbox"
                              checked={applyAllSimilar}
                              onChange={e => setApplyAllSimilar(e.target.checked)}
                              className="accent-accent-500"
                            />
                            <span>{t('apply_to_all_similar', 'Apply to all similar')}</span>
                          </label>
                          {categoryError && <p className="text-red-400">{categoryError}</p>}
                          <div className="flex items-center gap-2">
                            <button
                              onClick={() => saveCategory(tx)}
                              disabled={savingCategory}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-accent-500 text-black text-xs font-medium disabled:opacity-40"
                            >
                              <Check size={12} />
                              {t('recurring_save', 'Save')}
                            </button>
                            <button
                              onClick={() => { setEditingCategoryId(null); setCategoryError(null); }}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-border text-xs text-muted hover:text-white"
                            >
                              <X size={12} />
                              {t('recurring_cancel', 'Cancel')}
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-center gap-2 mt-0.5">
                          <p className="text-accent-400 flex items-center gap-1">
                            {tx.category && <CategoryIcon category={tx.category} />}
                            {tx.category ? categoryLabel(tx.category) : '—'}
                          </p>
                          <button
                            onClick={() => startEditCategory(tx)}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-border text-muted hover:text-accent-400 hover:border-accent-500/50"
                          >
                            <Pencil size={10} />
                            {t('change_category', 'Change')}
                          </button>
                        </div>
                      )}
                    </div>
                    <div className="col-span-2">
                      <span className="text-muted">{t('tags')}</span>
                      <TagEditor
                        // Starts over when a tag is renamed or deleted, or saving would bring the old name back
                        key={allTags.map(tag => `${tag.id}:${tag.name}`).join('|')}
                        transactionId={tx.id}
                        label={tx.label}
                        tags={tx.tags ?? []}
                        allTags={allTags}
                        apiFetch={apiFetch}
                        onSaved={tags => {
                          setTransactions(prev => prev.map(item => (item.id === tx.id ? { ...item, tags } : item)));
                          reloadTags();
                        }}
                      />
                    </div>
                    <div className="col-span-2">
                      <span className="text-muted">{t('label')}</span>
                      <p className="text-white break-all">{tx.label || '—'}</p>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Pagination (transactions only) */}
      {!isInvestmentView && totalPages > 1 && (
        <div className="flex items-center justify-between mt-4">
          <button
            onClick={() => setPage(p => Math.max(0, p - 1))}
            disabled={page === 0}
            className="flex items-center gap-1 text-sm text-muted hover:text-white disabled:opacity-30 transition-colors p-3 min-w-[44px] min-h-[44px] justify-center"
          >
            <ChevronLeft size={16} />
          </button>
          <div className="flex items-center gap-3">
            <span className="text-sm text-muted">{page + 1} / {totalPages}</span>
            <button
              onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
              className="flex items-center gap-1 text-xs text-muted hover:text-white transition-colors px-2 py-1 rounded-lg hover:bg-surface-hover"
              title="Haut de page"
            >
              <ArrowUp size={14} />
              <span className="hidden sm:inline">Haut</span>
            </button>
          </div>
          <button
            onClick={() => setPage(p => Math.min(totalPages - 1, p + 1))}
            disabled={page >= totalPages - 1}
            className="flex items-center gap-1 text-sm text-muted hover:text-white disabled:opacity-30 transition-colors p-3 min-w-[44px] min-h-[44px] justify-center"
          >
            <ChevronRight size={16} />
          </button>
        </div>
      )}
    </div>
  );
}
