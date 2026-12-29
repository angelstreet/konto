import { useState, useEffect, useMemo, useCallback } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { ArrowLeft, Check, Pencil, X, AlertTriangle, RotateCcw, Ban, Link2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { usePreferences } from '../PreferencesContext';
import { useAuthFetch } from '../useApi';
import { API } from '../config';
import { useCategoryLabel, CADENCE_KEYS } from '../categoryI18n';
import CategoryIcon from '../components/CategoryIcon';
import IconTile from '../components/IconTile';
import { categoryIcon } from '../lib/icons';

interface RecurringSeries {
  id: number;
  counterparty_id: number;
  counterparty_key: string;
  display_name: string;
  kind: string | null;
  bank_account_id: number;
  account_name: string | null;
  usage: string | null;
  cadence: 'monthly' | 'quarterly' | 'semiannual' | 'annual';
  expected_amount: number;
  amount_varies: boolean;
  last_seen: string;
  next_expected: string;
  status: string;
  user_confirmed: boolean;
  asset_id: number | null;
  asset_name: string | null;
  category: string;
  icon: string;
  color: string;
  missed: boolean;
  occurrences: number;
  first_seen: string | null;
  sample_label: string | null;
  monthly_amount: number;
  yearly_amount: number;
}

interface RecurringResponse {
  series: RecurringSeries[];
  count: number;
  total_monthly: number;
  total_yearly: number;
  fixed_count: number;
  variable_count: number;
  missed_count: number;
  scope: string;
}

interface CategoryItem {
  name: string;
  icon: string;
  color: string;
}

interface AssetOption {
  id: number;
  name: string;
  type: string;
}

type Scope = 'personal' | 'professional';

function formatDate(dateStr: string | null, locale: string): string {
  if (!dateStr) return '—';
  const d = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' });
}

function formatMonthYear(dateStr: string | null, locale: string): string {
  if (!dateStr) return '—';
  const d = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString(locale, { month: 'short', year: 'numeric' });
}

export default function Subscriptions() {
  // Amounts are stored in EUR; show them in the user's display currency.
  const { formatCurrency } = usePreferences();
  const { t, i18n } = useTranslation();
  const locale = i18n.language === 'fr' ? 'fr-FR' : 'en-GB';
  const categoryLabel = useCategoryLabel();
  const navigate = useNavigate();
  const { search, pathname } = useLocation();
  const authFetch = useAuthFetch();

  const params = new URLSearchParams(search);
  const queryScope = params.get('scope');
  const initialScope: Scope =
    queryScope === 'pro' || queryScope === 'professional' ? 'professional' : 'personal';

  const [scope, setScope] = useState<Scope>(initialScope);
  const [data, setData] = useState<RecurringResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [categories, setCategories] = useState<CategoryItem[]>([]);
  const [assets, setAssets] = useState<AssetOption[]>([]);
  const [showIgnored, setShowIgnored] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editAmount, setEditAmount] = useState('');
  const [editCadence, setEditCadence] = useState<RecurringSeries['cadence']>('monthly');
  const [editCategory, setEditCategory] = useState('');
  const [editAsset, setEditAsset] = useState('');
  const [editNext, setEditNext] = useState('');
  const [savingId, setSavingId] = useState<number | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const backPath = scope === 'professional' ? '/analyse/pro' : '/analysis';

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch(`${API}/recurring?scope=${scope}`);
      if (!res.ok) throw new Error(`API ${res.status}`);
      const json: RecurringResponse = await res.json();
      setData(json);
    } catch {
      setError(t('recurring_error', 'Could not load recurring charges'));
    } finally {
      setLoading(false);
    }
  }, [authFetch, scope, t]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    authFetch(`${API}/categories`)
      .then((r) => (r.ok ? r.json() : { categories: [] }))
      .then((d: { categories?: CategoryItem[] }) => setCategories(d.categories || []))
      .catch(() => {});
  }, [authFetch]);

  useEffect(() => {
    authFetch(`${API}/assets`)
      .then((r) => (r.ok ? r.json() : []))
      .then((d: AssetOption[]) => setAssets(Array.isArray(d) ? d : []))
      .catch(() => {});
  }, [authFetch]);

  const switchScope = (next: Scope) => {
    setScope(next);
    setEditingId(null);
    navigate(next === 'professional' ? `${pathname}?scope=pro` : pathname, { replace: true });
  };

  const allSeries = data?.series || [];
  const visibleSeries = useMemo(
    () => allSeries.filter((s) => showIgnored || s.status !== 'ignored'),
    [allSeries, showIgnored],
  );
  const ignoredCount = useMemo(
    () => allSeries.filter((s) => s.status === 'ignored').length,
    [allSeries],
  );

  const grouped = useMemo(() => {
    const map = new Map<string, RecurringSeries[]>();
    for (const s of visibleSeries) {
      const cat = s.category || 'autre';
      if (!map.has(cat)) map.set(cat, []);
      map.get(cat)!.push(s);
    }
    const groups = Array.from(map.entries()).map(([category, items]) => ({
      category,
      items: items.sort((a, b) => b.monthly_amount - a.monthly_amount),
      monthly: items.reduce((sum, s) => sum + s.monthly_amount, 0),
    }));
    return groups.sort((a, b) => b.monthly - a.monthly);
  }, [visibleSeries]);

  const breakdown = useMemo(() => {
    const map: Record<string, { amt: number; color: string }> = {};
    for (const s of visibleSeries) {
      const cat = s.category || 'autre';
      if (!map[cat]) map[cat] = { amt: 0, color: s.color || '#6b7280' };
      map[cat].amt += s.monthly_amount;
    }
    const total = Object.values(map).reduce((a, b) => a + b.amt, 0);
    if (total <= 0) return [];
    return Object.entries(map)
      .sort((a, b) => b[1].amt - a[1].amt)
      .map(([cat, v]) => ({ cat, amt: v.amt, color: v.color, pct: (v.amt / total) * 100 }));
  }, [visibleSeries]);

  const patchSeries = async (id: number, body: Record<string, unknown>) => {
    setSavingId(id);
    setActionError(null);
    try {
      const res = await authFetch(`${API}/recurring/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(`API ${res.status}`);
      await load();
      return true;
    } catch {
      setActionError(t('recurring_update_error', 'Could not update recurring charge'));
      return false;
    } finally {
      setSavingId(null);
    }
  };

  const startEdit = (s: RecurringSeries) => {
    setEditingId(s.id);
    setEditAmount(String(s.expected_amount));
    setEditCadence(s.cadence);
    setEditCategory(s.category);
    setEditAsset(s.asset_id != null ? String(s.asset_id) : '');
    setEditNext(s.next_expected);
    setActionError(null);
  };

  const saveEdit = async (s: RecurringSeries) => {
    const amount = Number(editAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      setActionError(t('recurring_invalid_amount', 'Enter a positive amount'));
      return;
    }
    const ok = await patchSeries(s.id, {
      expected_amount: amount,
      cadence: editCadence,
      category: editCategory,
      asset_id: editAsset ? Number(editAsset) : null,
      next_expected: editNext,
      user_confirmed: true,
    });
    if (ok) setEditingId(null);
  };

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 mb-2 h-10">
        <div className="flex items-center gap-1 min-w-0">
          <button onClick={() => navigate(backPath)} className="md:hidden p-1">
            <ArrowLeft size={18} />
          </button>
          <h1 className="text-xl font-semibold whitespace-nowrap">{t('subscription_scanner', 'Recurring charges')}</h1>
        </div>
        <div className="flex items-center gap-1 flex-shrink-0 text-xs bg-surface p-1 rounded-lg border border-border">
          <button
            onClick={() => switchScope('personal')}
            className={`px-2 py-1 rounded-md transition-colors ${
              scope === 'personal' ? 'bg-accent-500/20 text-accent-400' : 'text-muted hover:text-foreground'
            }`}
          >
            {t('recurring_scope_personal', 'Personal')}
          </button>
          <button
            onClick={() => switchScope('professional')}
            className={`px-2 py-1 rounded-md transition-colors ${
              scope === 'professional' ? 'bg-accent-500/20 text-accent-400' : 'text-muted hover:text-foreground'
            }`}
          >
            {t('recurring_scope_pro', 'Pro')}
          </button>
        </div>
      </div>

      {loading && !data ? (
        <div className="bg-surface border border-border rounded-xl p-8 text-center text-muted text-sm">
          {t('recurring_loading', 'Loading recurring charges...')}
        </div>
      ) : error ? (
        <div className="bg-surface border border-border rounded-xl p-8 text-center text-red-400 text-sm">
          {error}
        </div>
      ) : (
        <div className="space-y-4">
          {/* Summary Card */}
          <div className="bg-surface border border-border rounded-xl p-4">
            <p className="text-muted text-xs uppercase tracking-wide mb-1">
              {t('recurring_total', 'Total recurring charges')}
            </p>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-foreground font-semibold text-lg">
                {data?.count ?? 0} {t('detected', 'detected')}
              </span>
              <span className="text-muted">•</span>
              <span className="font-medium text-red-400">
                {formatCurrency(data?.total_monthly ?? 0)}/{t('monthly_short', 'mo')}
              </span>
              <span className="text-muted">•</span>
              <span className="text-muted">
                {formatCurrency(data?.total_yearly ?? 0)}/{t('yearly_short', 'yr')}
              </span>
            </div>
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
              <span>{data?.fixed_count ?? 0} {t('recurring_fixed_count', 'fixed')}</span>
              <span>{data?.variable_count ?? 0} {t('recurring_variable_count', 'variable')}</span>
              {(data?.missed_count ?? 0) > 0 && (
                <span className="text-amber-400 flex items-center gap-1">
                  <AlertTriangle size={12} />
                  {data?.missed_count} {t('recurring_missed_short', 'missed')}
                </span>
              )}
            </div>
          </div>

          {/* Category Breakdown Bar */}
          {breakdown.length > 0 && (
            <div className="bg-surface border border-border rounded-xl p-4">
              <p className="text-muted text-xs uppercase tracking-wide mb-3">
                {t('recurring_category_breakdown', 'By category')}
              </p>
              <div className="flex rounded-full overflow-hidden h-4 mb-3">
                {breakdown.map(({ cat, pct, color }) => (
                  <div
                    key={cat}
                    style={{ width: `${pct}%`, backgroundColor: color }}
                    title={`${categoryLabel(cat)}: ${pct.toFixed(0)}%`}
                  />
                ))}
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {breakdown.map(({ cat, pct, color }) => (
                  <div key={cat} className="flex items-center gap-1 text-xs">
                    <div className="w-2 h-2 rounded-full flex-shrink-0" style={{ backgroundColor: color }} />
                    <span className="text-muted">{categoryLabel(cat)}</span>
                    <span className="text-foreground font-medium">{pct.toFixed(0)}%</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Detected list */}
          <div>
            <div className="flex items-center justify-between mb-3">
              <p className="font-semibold text-sm">{t('detected_subscriptions', 'Detected subscriptions')}</p>
              {ignoredCount > 0 && (
                <button
                  onClick={() => setShowIgnored((v) => !v)}
                  className="text-xs px-2 py-1 rounded-md border border-border text-muted hover:text-foreground"
                >
                  {showIgnored
                    ? t('recurring_ignored', 'Ignored')
                    : `${t('recurring_show_ignored', 'Show ignored')} (${ignoredCount})`}
                </button>
              )}
            </div>

            {actionError && (
              <p className="text-xs text-red-400 mb-2">{actionError}</p>
            )}

            {visibleSeries.length === 0 ? (
              <div className="bg-surface border border-border rounded-xl p-8 text-center text-muted text-sm">
                {t('recurring_no_results', 'No recurring charges detected')}
              </div>
            ) : (
              <div className="space-y-4">
                {grouped.map((group) => (
                  <div key={group.category}>
                    <div className="flex items-center justify-between px-1 mb-1.5">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-muted"><CategoryIcon category={group.category} size={16} /></span>
                        <span className="text-xs font-semibold uppercase tracking-wide text-muted truncate">
                          {categoryLabel(group.category)}
                        </span>
                        <span className="text-[11px] text-muted">({group.items.length})</span>
                      </div>
                      <span className="text-xs font-medium text-red-400">
                        {formatCurrency(group.monthly)}/{t('monthly_short', 'mo')}
                      </span>
                    </div>

                    <div className="bg-surface border border-border rounded-xl overflow-hidden divide-y divide-border">
                      {group.items.map((s) => {
                        const ignored = s.status === 'ignored';
                        const isEditing = editingId === s.id;
                        return (
                          <div key={s.id} className={`px-4 py-3 ${ignored ? 'opacity-60' : ''}`}>
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
                                <IconTile icon={categoryIcon(s.category)} small />
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5 min-w-0">
                                    <span className="font-semibold text-sm truncate">{s.display_name}</span>
                                    {s.user_confirmed && (
                                      <span title={t('recurring_confirmed', 'Confirmed')} className="text-green-400 flex-shrink-0">
                                        <Check size={14} />
                                      </span>
                                    )}
                                    {s.missed && (
                                      <span
                                        title={t('recurring_missed', 'Missed payment')}
                                        className="text-amber-400 flex items-center gap-0.5 text-[10px] font-medium flex-shrink-0"
                                      >
                                        <AlertTriangle size={12} />
                                        {t('recurring_missed_short', 'Missed')}
                                      </span>
                                    )}
                                    {s.asset_id != null && s.asset_name && (
                                      <span
                                        title={t('linked_asset', 'Linked asset')}
                                        className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-400 text-[10px] font-medium flex-shrink-0"
                                      >
                                        <Link2 size={10} />
                                        {s.asset_name}
                                      </span>
                                    )}
                                  </div>
                                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted">
                                    <span>{t(CADENCE_KEYS[s.cadence] || 'recurring_cadence_monthly', s.cadence)}</span>
                                    <span>•</span>
                                    <span
                                      className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                                        s.amount_varies
                                          ? 'bg-amber-500/15 text-amber-400'
                                          : 'bg-green-500/15 text-green-400'
                                      }`}
                                    >
                                      {s.amount_varies
                                        ? t('recurring_variable', 'Variable')
                                        : t('recurring_fixed', 'Fixed')}
                                    </span>
                                    {ignored && (
                                      <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-white/5 text-muted">
                                        {t('recurring_ignored', 'Ignored')}
                                      </span>
                                    )}
                                    {s.first_seen && (
                                      <>
                                        <span>•</span>
                                        <span>{t('since', 'since')} {formatMonthYear(s.first_seen, locale)}</span>
                                      </>
                                    )}
                                  </div>
                                </div>
                              </div>
                              <div className="text-right flex-shrink-0">
                                <span className="font-bold text-sm text-red-400">
                                  {formatCurrency(s.monthly_amount)}
                                </span>
                                <span className="text-muted text-xs">/{t('monthly_short', 'mo')}</span>
                                <p className="text-[10px] text-muted">
                                  {formatCurrency(s.yearly_amount)}/{t('yearly_short', 'yr')}
                                </p>
                              </div>
                            </div>

                            <div className="mt-2 ml-7 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                                <span>
                                  {t('next_expected', 'Next')}: {formatDate(s.next_expected, locale)}
                                </span>
                                <span>•</span>
                                <span>
                                  {s.occurrences} {t('recurring_occurrences', 'occurrences')}
                                </span>
                              </div>
                              <div className="flex items-center gap-1">
                                {!s.user_confirmed && !ignored && (
                                  <button
                                    onClick={() => patchSeries(s.id, { user_confirmed: true })}
                                    disabled={savingId === s.id}
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-border hover:border-green-500/50 hover:text-green-400 disabled:opacity-40"
                                  >
                                    <Check size={12} />
                                    {t('recurring_confirm', 'Confirm')}
                                  </button>
                                )}
                                {!ignored && (
                                  <button
                                    onClick={() => startEdit(s)}
                                    disabled={savingId === s.id}
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-border hover:border-accent-500/50 hover:text-accent-400 disabled:opacity-40"
                                  >
                                    <Pencil size={12} />
                                    {t('recurring_edit', 'Edit')}
                                  </button>
                                )}
                                {ignored ? (
                                  <button
                                    onClick={() => patchSeries(s.id, { status: 'active' })}
                                    disabled={savingId === s.id}
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-border hover:border-green-500/50 hover:text-green-400 disabled:opacity-40"
                                  >
                                    <RotateCcw size={12} />
                                    {t('recurring_restore', 'Restore')}
                                  </button>
                                ) : (
                                  <button
                                    onClick={() => patchSeries(s.id, { status: 'ignored' })}
                                    disabled={savingId === s.id}
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-border hover:border-red-500/50 hover:text-red-400 disabled:opacity-40"
                                  >
                                    <Ban size={12} />
                                    {t('recurring_ignore', 'Ignore')}
                                  </button>
                                )}
                              </div>
                            </div>

                            {isEditing && (
                              <div className="mt-3 ml-7 p-3 rounded-lg border border-border bg-background/50 space-y-2">
                                <div className="grid grid-cols-2 gap-2">
                                  <label className="text-[11px] text-muted space-y-1">
                                    <span>{t('recurring_expected_amount', 'Expected amount')}</span>
                                    <input
                                      type="number"
                                      step="0.01"
                                      min="0"
                                      value={editAmount}
                                      onChange={(e) => setEditAmount(e.target.value)}
                                      className="w-full bg-background border border-border rounded-md px-2 py-1.5 text-xs text-white focus:outline-none focus:border-accent-500"
                                    />
                                  </label>
                                  <label className="text-[11px] text-muted space-y-1">
                                    <span>{t('recurring_cadence', 'Frequency')}</span>
                                    <select
                                      value={editCadence}
                                      onChange={(e) => setEditCadence(e.target.value as RecurringSeries['cadence'])}
                                      className="w-full bg-background border border-border rounded-md px-2 py-1.5 text-xs text-white focus:outline-none focus:border-accent-500"
                                    >
                                      {(['monthly', 'quarterly', 'semiannual', 'annual'] as const).map((c) => (
                                        <option key={c} value={c}>
                                          {t(CADENCE_KEYS[c], c)}
                                        </option>
                                      ))}
                                    </select>
                                  </label>
                                  <label className="text-[11px] text-muted space-y-1">
                                    <span>{t('recurring_category', 'Category')}</span>
                                    <select
                                      value={editCategory}
                                      onChange={(e) => setEditCategory(e.target.value)}
                                      className="w-full bg-background border border-border rounded-md px-2 py-1.5 text-xs text-white focus:outline-none focus:border-accent-500"
                                    >
                                      {categories.length === 0 && <option value={editCategory}>{categoryLabel(editCategory)}</option>}
                                      {categories.map((c) => (
                                        <option key={c.name} value={c.name}>
                                          {categoryLabel(c.name)}
                                        </option>
                                      ))}
                                    </select>
                                  </label>
                                  <label className="text-[11px] text-muted space-y-1">
                                    <span>{t('asset', 'Asset')}</span>
                                    <select
                                      value={editAsset}
                                      onChange={(e) => setEditAsset(e.target.value)}
                                      className="w-full bg-background border border-border rounded-md px-2 py-1.5 text-xs text-white focus:outline-none focus:border-accent-500"
                                    >
                                      <option value="">{t('no_asset', 'No asset')}</option>
                                      {assets.map((a) => (
                                        <option key={a.id} value={String(a.id)}>
                                          {a.name}
                                        </option>
                                      ))}
                                    </select>
                                  </label>
                                  <label className="text-[11px] text-muted space-y-1">
                                    <span>{t('next_expected', 'Next')}</span>
                                    <input
                                      type="date"
                                      value={editNext}
                                      onChange={(e) => setEditNext(e.target.value)}
                                      className="w-full bg-background border border-border rounded-md px-2 py-1.5 text-xs text-white focus:outline-none focus:border-accent-500"
                                    />
                                  </label>
                                </div>
                                <div className="flex items-center justify-end gap-2">
                                  <button
                                    onClick={() => setEditingId(null)}
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-border text-xs text-muted hover:text-foreground"
                                  >
                                    <X size={12} />
                                    {t('recurring_cancel', 'Cancel')}
                                  </button>
                                  <button
                                    onClick={() => saveEdit(s)}
                                    disabled={savingId === s.id}
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-accent-500 text-black text-xs font-medium disabled:opacity-40"
                                  >
                                    <Check size={12} />
                                    {t('recurring_save', 'Save')}
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
