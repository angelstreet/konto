import { API } from '../config';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent, KeyboardEvent as ReactKeyboardEvent, ChangeEvent, DragEvent, ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  ArrowLeft,
  Check,
  ChevronDown,
  CircleAlert,
  House,
  LayoutGrid,
  Loader2,
  PieChart,
  SlidersHorizontal,
  Upload,
} from 'lucide-react';
import { invalidateApiPrefix, useApi, useAuthFetch } from '../useApi';
import { usePreferences } from '../PreferencesContext';
import { useAmountVisibility } from '../AmountVisibilityContext';
import LoanAmortizationChart from '../components/LoanAmortizationChart';
import {
  buildChartTimeline,
  computeLoanView,
  draftFromData,
  draftToForm,
  draftsEqual,
  formatDuration,
  formatMonthYear,
  formatISOMonthYear,
  formsEqual,
  lastPaidDate,
  monthsBetween,
  parseISODate,
  splitLoanShares,
  validateDateField,
  validateNumericField,
} from '../lib/loanView';
import type {
  FormStrings,
  LoanDetailResponse,
  LoanDraft,
  LoanListItem,
  LoanView,
  NumericField,
} from '../lib/loanView';
import './LoanDetail.css';

type Tab = 'apercu' | 'analyse' | 'parametres';
type FieldKey = keyof FormStrings;

const TABS: { id: Tab; labelKey: string; Icon: typeof LayoutGrid }[] = [
  { id: 'apercu', labelKey: 'ld_tab_overview', Icon: LayoutGrid },
  { id: 'analyse', labelKey: 'ld_tab_analysis', Icon: PieChart },
  { id: 'parametres', labelKey: 'ld_tab_settings', Icon: SlidersHorizontal },
];

const NBSP = '\u00a0';
const RING_RADIUS = 26;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
const DONUT_RADIUS = 78;
const DONUT_CIRCUMFERENCE = 2 * Math.PI * DONUT_RADIUS;
const DONUT_STROKE = 20;
const TICK_COUNT = 40;

function acquisitionYear(iso: string | null): number | null {
  const date = parseISODate(iso);
  return date ? date.getFullYear() : null;
}

function KvRow({ label, value, mask }: { label: string; value: string; mask?: boolean }) {
  const masked = !!mask && value !== '—';
  return (
    <div className="ld-kv">
      <span>{label}</span>
      <span className={masked ? 'amount-masked' : undefined}>{value}</span>
    </div>
  );
}

function StatCell({
  label,
  value,
  gold,
  masked,
}: {
  label: string;
  value: string;
  gold?: boolean;
  masked?: boolean;
}) {
  return (
    <div className="ld-stat-cell">
      <div className="ld-eyebrow">{label}</div>
      <div className={`ld-stat-value num${gold ? ' is-gold' : ''}${masked ? ' amount-masked' : ''}`}>
        {value}
      </div>
    </div>
  );
}

export default function LoanDetail() {
  const { loanId } = useParams();
  return <LoanDetailView key={loanId ?? 'none'} loanId={loanId ?? ''} />;
}

function LoanDetailView({ loanId }: { loanId: string }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const authFetch = useAuthFetch();
  const { prefs, convertToDisplay, formatCurrency, formatCurrencyRounded } = usePreferences();
  const { hideAmounts } = useAmountVisibility();
  const english = (i18n.language || 'fr').startsWith('en');
  const locale = english ? 'en-GB' : 'fr-FR';

  const nf0 = useMemo(() => new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }), [locale]);
  const nf1 = useMemo(
    () => new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }),
    [locale],
  );
  const nf2 = useMemo(() => new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }), [locale]);
  const displayCurrency = prefs?.display_currency || 'EUR';
  const axisFormatter = useMemo(
    () => new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: displayCurrency,
      currencyDisplay: 'narrowSymbol',
      notation: 'compact',
      maximumFractionDigits: 1,
    }),
    [displayCurrency, locale],
  );
  const fmtAxis = useCallback(
    (value: number) => (value === 0 ? '0' : axisFormatter.format(convertToDisplay(value, 'EUR'))),
    [axisFormatter, convertToDisplay],
  );

  const usageLabel = useCallback((usage: string | null): string | null => {
    switch (usage) {
      case 'principal':
        return t('ld_usage_principal');
      case 'rented_long':
        return t('ld_usage_rented_long');
      case 'rented_short':
        return t('ld_usage_rented_short');
      case 'vacant':
        return t('ld_usage_vacant');
      default:
        return usage;
    }
  }, [t]);

  const { data, loading, refetch } = useApi<LoanDetailResponse>(`${API}/loans/${loanId}`);
  const { data: loansData, refetch: refetchLoans } = useApi<{ loans: LoanListItem[] }>(`${API}/loans`);

  const initialDraft = data ? draftFromData(data) : null;
  const initialForm = initialDraft ? draftToForm(initialDraft) : null;

  const [tab, setTab] = useState<Tab>('apercu');
  const [draft, setDraft] = useState<LoanDraft | null>(initialDraft);
  const [savedDraft, setSavedDraft] = useState<LoanDraft | null>(initialDraft);
  const [form, setForm] = useState<FormStrings | null>(initialForm);
  const [savedForm, setSavedForm] = useState<FormStrings | null>(initialForm);
  const [invalidFields, setInvalidFields] = useState<Set<FieldKey>>(new Set());
  const [saving, setSaving] = useState(false);
  const [savedFlash, setSavedFlash] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const busy = saving || uploading || syncing;
  const [pdfStatus, setPdfStatus] = useState<{ name: string; ok: boolean; message: string } | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [toast, setToast] = useState<{ message: string; ok: boolean } | null>(null);

  const fileRef = useRef<HTMLInputElement>(null);
  const toastTimer = useRef<number | null>(null);
  const dirtyRef = useRef(false);
  const forceSyncRef = useRef(false);
  const tabRefs = useRef<Record<Tab, HTMLButtonElement | null>>({
    apercu: null,
    analyse: null,
    parametres: null,
  });

  const showToast = useCallback((message: string, ok: boolean) => {
    setToast({ message, ok });
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 3600);
  }, []);

  useEffect(() => () => {
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
  }, []);

  // Refresh the form whenever the server payload changes, without clobbering
  // edits the user is still typing.
  useEffect(() => {
    if (!data) return;
    const nextDraft = draftFromData(data);
    const nextForm = draftToForm(nextDraft);
    setSavedDraft(nextDraft);
    setSavedForm(nextForm);
    if (!dirtyRef.current || forceSyncRef.current) {
      forceSyncRef.current = false;
      setDraft(nextDraft);
      setForm(nextForm);
      setInvalidFields(new Set());
      setSyncing(false);
    }
  }, [data]);

  const dirty = useMemo(() => {
    if (!draft || !savedDraft || !form || !savedForm) return false;
    return !draftsEqual(draft, savedDraft) || !formsEqual(form, savedForm);
  }, [draft, savedDraft, form, savedForm]);

  useEffect(() => { dirtyRef.current = dirty; }, [dirty]);

  const view = useMemo<LoanView | null>(() => {
    if (!data || !draft) return null;
    return computeLoanView(data, draft);
  }, [data, draft]);

  const timeline = useMemo(() => {
    if (!data || !view) return [];
    return buildChartTimeline(view, data.timeline);
  }, [data, view]);

  const handlePdf = useCallback(async (file: File) => {
    if (saving || uploading) return;
    const isPdf = /\.pdf$/i.test(file.name) || file.type === 'application/pdf';
    if (!isPdf) {
      const message = t('ld_pdf_bad_format');
      setPdfStatus({ name: file.name, ok: false, message });
      showToast(message, false);
      return;
    }
    if (dirtyRef.current && !window.confirm(t('ld_pdf_confirm_discard'))) return;
    setUploading(true);
    setPdfStatus(null);
    try {
      const body = new FormData();
      body.append('file', file);
      const res = await authFetch(`${API}/loans/${loanId}/enrich`, { method: 'POST', body });
      if (!res.ok) {
        const payload = await res.json().catch(() => null);
        const rawError = payload?.error as string | undefined;
        const message = rawError === 'sandbox_enrich_unavailable'
          ? t('ld_pdf_demo_unavailable')
          : rawError || t('ld_error_generic', { status: res.status });
        setPdfStatus({ name: file.name, ok: false, message: t('ld_pdf_failed', { message }) });
        showToast(t('ld_pdf_import_error', { message }), false);
        return;
      }
      setPdfStatus({ name: file.name, ok: true, message: t('ld_pdf_analyzed') });
      setSavedFlash(false);
      forceSyncRef.current = true;
      dirtyRef.current = false;
      setSyncing(true);
      invalidateApiPrefix(`${API}/loans`);
      void refetch().catch(() => {
        forceSyncRef.current = false;
        setSyncing(false);
        showToast(t('ld_network_error'), false);
      });
      refetchLoans();
      showToast(t('ld_pdf_imported', { name: file.name }), true);
    } catch {
      setPdfStatus({ name: file.name, ok: false, message: t('ld_pdf_failed_network') });
      showToast(t('ld_network_error'), false);
    } finally {
      setUploading(false);
    }
  }, [authFetch, loanId, refetch, refetchLoans, saving, showToast, t, uploading]);
  const openFilePicker = () => {
    if (saving || uploading) return;
    const input = fileRef.current;
    if (!input) return;
    input.value = '';
    input.click();
  };

  const onFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) void handlePdf(file);
    event.target.value = '';
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragOver(false);
    const file = event.dataTransfer.files?.[0];
    if (file) void handlePdf(file);
  };

  const handleSave = async () => {
    if (!data || !draft || !savedDraft || saving || uploading || invalidFields.size > 0) return;
    setSaving(true);
    try {
      // Send only the fields the user changed so newer server values in the
      // other fields are not overwritten.
      const payload: Record<string, number | string | null> = {};
      if (draft.principal !== savedDraft.principal) payload.principal_amount = draft.principal;
      if (draft.rate !== savedDraft.rate) payload.interest_rate = draft.rate;
      if (draft.payment !== savedDraft.payment) payload.monthly_payment = draft.payment;
      if (draft.insurance !== savedDraft.insurance) payload.insurance_monthly = draft.insurance;
      const startChanged = draft.start !== savedDraft.start;
      const endChanged = draft.end !== savedDraft.end;
      if (startChanged) payload.start_date = draft.start;
      if (endChanged) payload.end_date = draft.end;
      // Keep the stored duration in sync when the dates change so the server's
      // installments_left and totals match the live preview.
      if (startChanged || endChanged) payload.duration_months = monthsBetween(draft.start, draft.end);
      const res = await authFetch(`${API}/loans/${loanId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const payload = await res.json().catch(() => null);
        showToast((payload?.error as string | undefined) || t('ld_error_generic', { status: res.status }), false);
        return;
      }
      dirtyRef.current = false;
      setSavedDraft(draft);
      setSavedForm(form);
      setInvalidFields(new Set());
      setSavedFlash(true);
      invalidateApiPrefix(`${API}/loans`);
      refetch();
      refetchLoans();
      showToast(t('ld_saved_toast'), true);
    } catch {
      showToast(t('ld_network_error'), false);
    } finally {
      setSaving(false);
    }
  };

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void handleSave();
  };

  const handleCancel = () => {
    if (!savedDraft || !savedForm) return;
    setDraft(savedDraft);
    setForm(savedForm);
    setInvalidFields(new Set());
    setSavedFlash(false);
    dirtyRef.current = false;
  };

  const handleNavigate = (to: string) => {
    if (dirty && !window.confirm(t('ld_leave_confirm'))) return;
    navigate(to);
  };

  const onFieldChange = (field: FieldKey, raw: string) => {
    if (!form || !draft) return;
    setSavedFlash(false);
    setForm({ ...form, [field]: raw });

    const parsed = field === 'start' || field === 'end'
      ? validateDateField(field, raw, draft)
      : validateNumericField(field as NumericField, raw);

    if (parsed.ok) {
      const nextDraft: LoanDraft = { ...draft, [field]: parsed.value };
      const nextInvalid = new Set(invalidFields);
      nextInvalid.delete(field);
      // A corrected date can unblock the other date field: e.g. moving the end
      // after the start, or the start before the end, in either order.
      if (field === 'start' || field === 'end') {
        const other: 'start' | 'end' = field === 'start' ? 'end' : 'start';
        if (nextInvalid.has(other)) {
          const otherParsed = validateDateField(other, form[other], nextDraft);
          if (otherParsed.ok) {
            nextDraft[other] = otherParsed.value;
            nextInvalid.delete(other);
          }
        }
      }
      setDraft(nextDraft);
      setInvalidFields(nextInvalid);
      dirtyRef.current = true;
    } else {
      const nextInvalid = new Set(invalidFields);
      nextInvalid.add(field);
      setInvalidFields(nextInvalid);
      dirtyRef.current = true;
    }
  };

  const onTabsKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    const idx = TABS.findIndex((item) => item.id === tab);
    const next = TABS[(idx + (event.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length];
    event.preventDefault();
    setTab(next.id);
    tabRefs.current[next.id]?.focus();
  };

  if (loading && !data) return <div className="text-center text-muted py-10">{t('ld_loading')}</div>;
  if (!data) return <div className="text-center text-muted py-10">{t('loan_not_found')}</div>;
  if (!view || !draft || !form) return <div className="text-center text-muted py-10">{t('ld_loading')}</div>;

  const mask = hideAmounts ? ' amount-masked' : '';
  const fmtMoney = (value: number) => (
    Math.abs(value - Math.round(value)) < 0.005
      ? formatCurrencyRounded(value)
      : formatCurrency(value)
  );
  const fmtEur = (value: number | null | undefined) =>
    value == null || !Number.isFinite(value) ? '—' : fmtMoney(value);
  const fmtSignedEur = (value: number) => {
    const rounded = Math.round(Math.abs(value) * 100) / 100;
    if (rounded === 0) return fmtMoney(0);
    return (value < 0 ? '−' : '') + fmtMoney(rounded);
  };
  const nbsp = english ? ' ' : NBSP;
  const pct1 = (value: number | null | undefined) =>
    value == null || !Number.isFinite(value) ? '—' : `${nf1.format(value)}${nbsp}%`;
  const pctInt = (value: number) => `${nf0.format(Math.round(value))}${nbsp}%`;
  const fmtRate = (value: number | null | undefined) =>
    value == null || !Number.isFinite(value) ? '—' : `${nf2.format(value)}${nbsp}%`;

  const isAmount = (value: number | null | undefined): boolean => hideAmounts && value != null;

  /* ── Aperçu ─────────────────────────────────────────────────────────── */
  const repaidLabel = pct1(view.repaidPct);
  const ringOffset = view.repaidPct != null
    ? RING_CIRCUMFERENCE * (1 - Math.max(0, Math.min(100, view.repaidPct)) / 100)
    : RING_CIRCUMFERENCE;
  const endMonthLabel = formatISOMonthYear(view.end, english);

  const chartAria = timeline.length >= 2 && !hideAmounts
    ? t('ld_chart_aria_value', {
        from: fmtEur(view.remaining),
        fromYear: timeline[0].year,
        toYear: timeline[timeline.length - 1].year,
      }) + (view.repaidPct != null ? t('ld_chart_aria_repaid', { pct: repaidLabel }) : '')
    : t('ld_chart_aria');

  /* ── Analyse ────────────────────────────────────────────────────────── */
  const donutSegs = [
    { key: 'capital', value: view.monthlyCapital },
    { key: 'interest', value: view.monthlyInterest },
    { key: 'insurance', value: view.monthlyInsurance },
  ];
  const donutSum = donutSegs.reduce((sum, seg) => sum + Math.max(0, seg.value ?? 0), 0);
  const donutTotal = view.monthlyTotal ?? (donutSum > 0 ? donutSum : null);
  const donutGap = donutSum > 0 ? 3 : 0;
  let donutOffset = 0;
  const donutCircles = donutSegs.map((seg) => {
    const value = Math.max(0, seg.value ?? 0);
    const fraction = donutSum > 0 ? value / donutSum : 0;
    const length = Math.max(0, fraction * DONUT_CIRCUMFERENCE - donutGap);
    const dashOffset = -donutOffset;
    donutOffset += fraction * DONUT_CIRCUMFERENCE;
    if (length <= 0.5) return null;
    return (
      <circle
        key={seg.key}
        cx="100"
        cy="100"
        r={DONUT_RADIUS}
        fill="none"
        strokeWidth={DONUT_STROKE}
        strokeDasharray={`${length.toFixed(2)} ${(DONUT_CIRCUMFERENCE - length).toFixed(2)}`}
        strokeDashoffset={dashOffset.toFixed(2)}
        transform="rotate(-90 100 100)"
        strokeLinecap="butt"
        className={`ld-donut-seg is-${seg.key}`}
      />
    );
  });

  const tickRows = [
    { key: 'capital', label: t('loan_capital'), value: view.monthlyCapital },
    { key: 'interest', label: t('loan_interest'), value: view.monthlyInterest },
    { key: 'insurance', label: t('loan_insurance'), value: view.monthlyInsurance },
  ];

  const totalMonths = view.paid != null && view.left != null ? view.paid + view.left : view.durationMonths;
  const paidPct = totalMonths && totalMonths > 0 && view.paid != null
    ? Math.min(100, (view.paid / totalMonths) * 100)
    : 0;
  const paidLastDate = lastPaidDate(view.start, view.paid);
  /* ── Actifs liés ────────────────────────────────────────────────────── */
  const assets = data.linked_assets;
  const firstUsage = assets.length > 0 ? usageLabel(assets[0].usage) : null;
  const assetsTag = assets.length === 0
    ? null
    : assets.length > 1
      ? t('ld_linked_asset_count', { count: assets.length })
      : firstUsage || t('ld_linked_asset_one');

  /* ── Paramètres ─────────────────────────────────────────────────────── */
  let formStatus = t('ld_status_default');
  if (invalidFields.size > 0) formStatus = t('ld_status_invalid');
  else if (saving) formStatus = t('ld_status_saving');
  else if (dirty) formStatus = t('ld_status_dirty');
  else if (savedFlash) formStatus = t('ld_status_saved');

  const inputClass = (field: FieldKey) => `ld-input${invalidFields.has(field) ? ' invalid' : ''}`;
  const invalidAttr = (field: FieldKey) => (invalidFields.has(field) ? true : undefined);

  const loans = loansData?.loans ?? [];
  const currentInList = loans.some((loan) => String(loan.loan_id) === loanId);

  return (
    <div className="loan-detail">
      <header className="flex items-center gap-2.5 pt-0.5 pb-3.5 flex-wrap">
        <button
          type="button"
          className="icon-btn -ml-2"
          onClick={() => handleNavigate('/loans')}
          aria-label={t('ld_back')}
          title={t('ld_back')}
        >
          <ArrowLeft size={18} />
        </button>
        <h1 className="text-xl font-semibold truncate max-w-[340px]">{data.loan.name}</h1>

        <div className="relative inline-flex items-center">
          <select
            className="ld-switcher-select"
            aria-label={t('ld_switch_loan')}
            value={loanId}
            onChange={(event) => handleNavigate(`/loans/${event.target.value}`)}
          >
            {!currentInList && <option value={loanId}>{data.loan.name}</option>}
            {loans.map((loan) => (
              <option key={loan.loan_id} value={String(loan.loan_id)}>
                {loan.name}
              </option>
            ))}
          </select>
          <ChevronDown size={14} className="absolute right-3 text-muted pointer-events-none" aria-hidden />
        </div>

        <span className="flex-1" />

        <input
          ref={fileRef}
          type="file"
          accept=".pdf,application/pdf"
          className="hidden"
          onChange={onFileChange}
        />
        <button
          type="button"
          className="pill disabled:opacity-60 disabled:cursor-not-allowed"
          onClick={openFilePicker}
          disabled={uploading || saving}
        >
          {uploading ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
          {uploading ? t('ld_importing') : t('ld_import_pdf')}
        </button>
      </header>

      <nav className="ld-tabs" role="tablist" aria-label={t('ld_tabs_aria')} onKeyDown={onTabsKeyDown}>
        {TABS.map(({ id, labelKey, Icon }) => (
          <button
            key={id}
            ref={(el) => { tabRefs.current[id] = el; }}
            type="button"
            role="tab"
            id={`ld-tab-${id}`}
            aria-controls={`ld-panel-${id}`}
            aria-selected={tab === id}
            tabIndex={tab === id ? 0 : -1}
            className="ld-tab"
            onClick={() => setTab(id)}
          >
            <Icon size={16} aria-hidden />
            {t(labelKey)}
          </button>
        ))}
      </nav>

      {/* ── ONGLET APERÇU ─────────────────────────────────────────── */}
      <section
        className="ld-panel"
        id="ld-panel-apercu"
        role="tabpanel"
        aria-labelledby="ld-tab-apercu"
        hidden={tab !== 'apercu'}
      >
        <div className="card ld-hero">
          <div className="ld-hero-grid">
            <div className="ld-hero-main">
              <div className="ld-eyebrow">{t('ld_remaining_principal')}</div>
              <div className={`ld-hero-amount num${mask}`}>{fmtEur(view.remaining)}</div>
              <div className="ld-hero-sub">
                {view.principal != null ? (
                  <>
                    {t('ld_borrowed_on_prefix')}
                    <span className={hideAmounts ? 'amount-masked' : undefined}>{fmtEur(view.principal)}</span>
                    {t('ld_borrowed_on_suffix')}
                  </>
                ) : t('ld_principal_missing')}
              </div>
              <p className="ld-hero-sentence">
                {view.repaidPct != null ? (
                  <>
                    {t('ld_repaid_prefix')} <strong>{repaidLabel}</strong> {t('ld_repaid_suffix')}
                    {endMonthLabel !== '—' && (
                      <> {t('ld_ends_in')} <strong>{endMonthLabel}</strong></>
                    )}
                  </>
                ) : (
                  <>
                    {t('ld_complete_principal_prefix')}{' '}
                    <button type="button" className="ld-link-btn" onClick={() => setTab('parametres')}>
                      {t('ld_tab_settings')}
                    </button>{' '}
                    {t('ld_complete_principal_suffix')}
                  </>
                )}
              </p>
            </div>
            <div className="ld-hero-ring-block">
              <div className="ld-ring" aria-hidden="true">
                <svg className="ld-ring-svg" viewBox="0 0 64 64">
                  <circle className="ld-ring-track" cx="32" cy="32" r={RING_RADIUS} fill="none" strokeWidth="6" />
                  <circle
                    className="ld-ring-bar"
                    cx="32"
                    cy="32"
                    r={RING_RADIUS}
                    fill="none"
                    strokeWidth="6"
                    strokeDasharray={RING_CIRCUMFERENCE.toFixed(2)}
                    strokeDashoffset={ringOffset.toFixed(2)}
                  />
                </svg>
                <span className={`ld-ring-label${mask}`}>{repaidLabel}</span>
              </div>
              <span className="ld-hero-ring-cap">{t('ld_repaid_caption')}</span>
            </div>
          </div>
        </div>

        <div className="card ld-chart-card">
          <div className="ld-chart-head">
            <h2 className="ld-card-title">{t('ld_chart_title')}</h2>
            <span className="ld-chart-legend">
              <span className="dot" aria-hidden="true" />
              {t('ld_chart_legend')}
            </span>
          </div>
          <LoanAmortizationChart
            points={timeline}
            formatValue={fmtEur}
            formatAxis={fmtAxis}
            valueLabel={t('ld_remaining_principal')}
            ariaLabel={chartAria}
            hidden={hideAmounts}
          />
        </div>

        <div className="card ld-stat-bar" aria-label={t('ld_stats_aria')}>
          <StatCell label={t('ld_interest_rate')} value={fmtRate(view.rate)} />
          <StatCell label={t('ld_monthly_payment')} value={fmtEur(view.payment)} masked={isAmount(view.payment)} />
          <StatCell label={t('ld_total_cost_short')} value={fmtEur(view.totalCost)} masked={isAmount(view.totalCost)} />
          <StatCell label={t('ld_repaid')} value={repaidLabel} />
          <StatCell label={t('ld_remaining_principal')} value={fmtEur(view.remaining)} gold masked={isAmount(view.remaining)} />
        </div>
      </section>

      {/* ── ONGLET ANALYSE ────────────────────────────────────────── */}
      <section
        className="ld-panel"
        id="ld-panel-analyse"
        role="tabpanel"
        aria-labelledby="ld-tab-analyse"
        hidden={tab !== 'analyse'}
      >
        <div className="ld-ana-top">
          <div className="card ld-card-pad">
            <div className="ld-card-head">
              <h2 className="ld-card-title">{t('ld_monthly_payment')}</h2>
              <div className="ld-repaid-note">
                {view.repaidPct != null ? (
                  <>{t('ld_repaid_prefix')} <strong>{repaidLabel}</strong> {t('ld_repaid_suffix')}</>
                ) : (
                  t('ld_repaid_unavailable')
                )}
              </div>
            </div>
            <div className="ld-monthly-body">
              <div className="ld-donut-wrap">
                <svg
                  viewBox="0 0 200 200"
                  role="img"
                  aria-label={t('ld_monthly_breakdown_aria')}
                >
                  <circle cx="100" cy="100" r={DONUT_RADIUS} fill="none" strokeWidth={DONUT_STROKE} className="ld-donut-track" />
                  {donutCircles}
                </svg>
                <div className="ld-donut-center">
                  <div className={`ld-donut-total num${isAmount(donutTotal) ? ' amount-masked' : ''}`}>
                    {fmtEur(donutTotal)}
                  </div>
                  <div className="ld-donut-sub">{t('ld_per_month')}</div>
                </div>
              </div>
              <div className="ld-tick-rows">
                {tickRows.map((row) => {
                  const share = donutSum > 0 && row.value != null ? row.value / donutSum : null;
                  let filled = share != null ? Math.round(share * TICK_COUNT) : 0;
                  if (filled === 0 && share != null && share > 0) filled = 1;
                  filled = Math.max(0, Math.min(TICK_COUNT, filled));
                  return (
                    <div className="ld-tick-row" data-key={row.key} key={row.key}>
                      <div className="ld-tick-head">
                        <span className="ld-tick-name">
                          <span className={`ld-swatch is-${row.key}`} aria-hidden="true" />
                          {row.label}
                        </span>
                        <span className="ld-tick-vals">
                          <span className={`ld-tick-amount num${isAmount(row.value) ? ' amount-masked' : ''}`}>
                            {fmtEur(row.value)}
                          </span>
                          <span className="ld-tick-share">
                            {share != null ? pctInt(share * 100) : '—'}
                          </span>
                        </span>
                      </div>
                      <div className="ld-ticks" aria-hidden="true">
                        {Array.from({ length: TICK_COUNT }, (_, idx) => (
                          <span key={idx} className={`ld-tick${idx < filled ? ' is-on' : ''}`} />
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="card ld-card-pad">
            <div className="ld-card-head">
              <h2 className="ld-card-title">{t('ld_past_installments')}</h2>
            </div>
            <div className="ld-kv-list">
              <KvRow label={t('ld_installments_paid_plural')} value={view.paid != null ? String(view.paid) : '—'} />
              <KvRow label={t('ld_installments_left_plural')} value={view.left != null ? String(view.left) : '—'} />
              <KvRow label={t('ld_last_installment')} value={formatMonthYear(paidLastDate, english)} />
              <KvRow label={t('ld_total_duration')} value={formatDuration(totalMonths, english)} />
            </div>
            <div className="ld-ech-progress">
              <div className="ld-ech-bar">
                <div className="ld-ech-bar-fill" style={{ width: `${paidPct.toFixed(1)}%` }} />
              </div>
              <div className="ld-ech-progress-label">
                <span>
                  {view.paid != null && totalMonths != null
                    ? t('ld_installments_count', {
                        paid: view.paid,
                        total: totalMonths,
                        plural: view.paid > 1 ? 's' : '',
                      })
                    : '—'}
                </span>
                <span>{totalMonths ? pctInt(paidPct) : '—'}</span>
              </div>
            </div>
          </div>
        </div>

        <div className="ld-ana-mid">
          <div className="card ld-card-pad">
            <div className="ld-card-head" style={{ marginBottom: 10 }}>
              <h2 className="ld-card-title">{t('ld_total_cost_loan')}</h2>
            </div>
            <div className={`ld-big-value num${isAmount(view.totalCost) ? ' amount-masked' : ''}`}>
              {fmtEur(view.totalCost)}
            </div>
            <div className="ld-card-caption">{t('ld_over_loan_term')}</div>
            <div className="ld-kv-list">
              <KvRow label={t('loan_capital')} value={fmtEur(view.principal)} mask={hideAmounts} />
              <KvRow label={t('loan_interest')} value={fmtEur(view.totalInterest)} mask={hideAmounts} />
              <KvRow label={t('loan_insurance')} value={fmtEur(view.totalInsurance)} mask={hideAmounts} />
              <KvRow label={t('loan_fees')} value={fmtEur(view.fees)} mask={hideAmounts} />
            </div>
          </div>

          <div className="card ld-card-pad">
            <div className="ld-card-head" style={{ marginBottom: 10 }}>
              <h2 className="ld-card-title">{t('ld_total_repaid')}</h2>
            </div>
            <div className={`ld-big-value num${isAmount(view.repaidTotal) ? ' amount-masked' : ''}`}>
              {fmtEur(view.repaidTotal)}
            </div>
            <div className="ld-card-caption">
              {view.paid != null
                ? t('ld_total_repaid_installments', {
                    count: view.paid,
                    plural: view.paid > 1 ? 's' : '',
                  })
                : t('ld_installments_paid_plural')}
            </div>
            <div className="ld-kv-list">
              <KvRow label={t('loan_capital')} value={fmtEur(view.repaidCapital)} mask={hideAmounts} />
              <KvRow label={t('loan_interest')} value={fmtEur(view.repaidInterest)} mask={hideAmounts} />
              <KvRow label={t('loan_insurance')} value={fmtEur(view.repaidInsurance)} mask={hideAmounts} />
            </div>
          </div>

          <div className="card ld-card-pad">
            <div className="ld-card-head" style={{ marginBottom: 10 }}>
              <h2 className="ld-card-title">{t('loan_remaining_total')}</h2>
            </div>
            <div className={`ld-big-value is-gold num${isAmount(view.remainingToRepay) ? ' amount-masked' : ''}`}>
              {fmtEur(view.remainingToRepay)}
            </div>
            <div className="ld-card-caption">
              {view.left != null
                ? t('ld_remaining_installments', {
                    count: view.left,
                    plural: view.left > 1 ? 's' : '',
                  })
                : '—'}
            </div>
            <div className="ld-kv-list">
              <KvRow label={t('ld_outstanding_balance')} value={fmtEur(view.remaining)} mask={hideAmounts} />
              <KvRow label={t('ld_outstanding_balance_pct')} value={pct1(view.remainingPct)} />
            </div>
          </div>
        </div>

        <div className="card ld-card-pad">
          <div className="ld-card-head" style={{ marginBottom: 12 }}>
            <h2 className="ld-card-title">{t('loan_tabs_linked_assets')}</h2>
            {assetsTag && <span className="ld-chip">{assetsTag}</span>}
          </div>
          {assets.length === 0 ? (
            <div className="ld-empty">
              <div className="ld-empty-icon" aria-hidden="true">
                <House size={18} />
              </div>
              <div className="ld-empty-title">{t('ld_no_linked_asset_title')}</div>
              <div className="ld-empty-sub">
                {t('ld_no_linked_asset_sub')}
              </div>
            </div>
          ) : (
            <div className="ld-asset-list">
              {(() => {
                const linkedValues = assets.map((asset) => {
                  if (asset.current_value != null && asset.current_value > 0) return asset.current_value;
                  if (asset.allocation_amount != null && asset.allocation_amount > 0) return asset.allocation_amount;
                  return null;
                });
                const loanShares = splitLoanShares(view.remaining, linkedValues);
                return assets.map((asset, assetIndex) => {
                const assetValue = linkedValues[assetIndex];
                // A loan linked to several properties is split between them so the
                // same outstanding balance is not deducted once per property.
                const loanShare = loanShares[assetIndex] ?? 0;
                const equity = assetValue != null ? assetValue - loanShare : null;
                const cashflow = (asset.monthly_revenues || 0) - (asset.monthly_costs || 0);
                const rent = asset.monthly_revenues > 0
                  ? asset.monthly_revenues
                  : (asset.usage === 'rented_long' ? (asset.monthly_rent ?? 0) : 0);
                const grossYield = assetValue != null && assetValue > 0 && rent > 0
                  ? (rent * 12 / assetValue) * 100
                  : null;
                const metaParts: ReactNode[] = [];
                if (asset.surface) metaParts.push(t('ld_surface', { surface: asset.surface }));
                const boughtYear = acquisitionYear(asset.purchase_date);
                if (boughtYear) metaParts.push(t('ld_meta_bought', { year: boughtYear }));
                if (rent > 0) {
                  metaParts.push(
                    <span key="rent">
                      {t('ld_meta_rent_prefix')}
                      <span className={hideAmounts ? 'amount-masked' : undefined}>{fmtEur(rent)}</span>
                      {t('ld_meta_rent_suffix')}
                    </span>,
                  );
                }
                const tagForAsset = usageLabel(asset.usage);
                const metaItems = (assets.length > 1 ? [tagForAsset, ...metaParts] : metaParts)
                  .filter((item): item is ReactNode => Boolean(item));
                return (
                  <div className="ld-asset" key={asset.asset_id}>
                    <div className="ld-asset-id">
                      <div className="ld-asset-icon" aria-hidden="true">
                        <House size={20} />
                      </div>
                      <div>
                        <div className="ld-asset-name">{asset.name}</div>
                        <div className="ld-asset-meta">
                          {metaItems.length > 0
                            ? metaItems.map((item, itemIndex) => (
                                <Fragment key={itemIndex}>
                                  {itemIndex > 0 ? ' · ' : null}
                                  {item}
                                </Fragment>
                              ))
                            : '—'}
                        </div>
                      </div>
                    </div>
                    <div className="ld-asset-stats">
                      <div className="ld-asset-stat">
                        <div className="ld-eyebrow">{t('ld_asset_value')}</div>
                        <div className={`ld-asset-val num${isAmount(assetValue) ? ' amount-masked' : ''}`}>
                          {fmtEur(assetValue)}
                        </div>
                      </div>
                      <div className="ld-asset-stat">
                        <div className="ld-eyebrow">{t('ld_net_equity')}</div>
                        <div className={`ld-asset-val is-gold num${isAmount(equity) ? ' amount-masked' : ''}`}>
                          {equity != null ? fmtSignedEur(equity) : '—'}
                        </div>
                      </div>
                      <div className="ld-asset-stat">
                        <div className="ld-eyebrow">{t('ld_monthly_cashflow')}</div>
                        <div className={`ld-asset-val num${cashflow < 0 ? ' is-neg' : ''}${hideAmounts ? ' amount-masked' : ''}`}>
                          {fmtSignedEur(cashflow)}
                        </div>
                      </div>
                      <div className="ld-asset-stat">
                        <div className="ld-eyebrow">{t('ld_gross_yield')}</div>
                        <div className="ld-asset-val num">{grossYield != null ? pct1(grossYield) : '—'}</div>
                      </div>
                    </div>
                  </div>
                );
                });
              })()}
            </div>
          )}
        </div>
      </section>

      {/* ── ONGLET PARAMÈTRES ─────────────────────────────────────── */}
      <section
        className="ld-panel"
        id="ld-panel-parametres"
        role="tabpanel"
        aria-labelledby="ld-tab-parametres"
        hidden={tab !== 'parametres'}
      >
        <div className="ld-params-layout">
          <div className="card ld-card-pad">
            <div className="ld-card-head">
              <div>
                <h2 className="ld-card-title">{t('ld_info_title')}</h2>
                <div className="ld-card-sub">
                  {t('ld_info_sub')}
                </div>
              </div>
            </div>
            <form id="ld-loan-form" autoComplete="off" noValidate onSubmit={onSubmit}>
              <div className="ld-form-grid">
                <div className="ld-field">
                  <label htmlFor="ld-f-principal">{t('ld_field_principal')}</label>
                  <div className="ld-input-wrap ld-has-suffix">
                    <input
                      id="ld-f-principal"
                      name="principal"
                      className={inputClass('principal')}
                      type={hideAmounts ? 'password' : 'number'}
                      min="0"
                      step="100"
                      inputMode="decimal"
                      value={form.principal}
                      aria-invalid={invalidAttr('principal')}
                      disabled={busy}
                      onChange={(event) => onFieldChange('principal', event.target.value)}
                    />
                    <span className="ld-input-suffix" aria-hidden="true">€</span>
                  </div>
                </div>
                <div className="ld-field">
                  <label htmlFor="ld-f-rate">{t('ld_interest_rate')}</label>
                  <div className="ld-input-wrap ld-has-suffix">
                    <input
                      id="ld-f-rate"
                      name="rate"
                      className={inputClass('rate')}
                      type="number"
                      min="0"
                      max="20"
                      step="0.01"
                      inputMode="decimal"
                      value={form.rate}
                      aria-invalid={invalidAttr('rate')}
                      disabled={busy}
                      onChange={(event) => onFieldChange('rate', event.target.value)}
                    />
                    <span className="ld-input-suffix" aria-hidden="true">%</span>
                  </div>
                </div>
                <div className="ld-field">
                  <label htmlFor="ld-f-monthly">{t('ld_monthly_payment')}</label>
                  <div className="ld-input-wrap ld-has-suffix">
                    <input
                      id="ld-f-monthly"
                      name="payment"
                      className={inputClass('payment')}
                      type={hideAmounts ? 'password' : 'number'}
                      min="0"
                      step="1"
                      inputMode="decimal"
                      value={form.payment}
                      aria-invalid={invalidAttr('payment')}
                      disabled={busy}
                      onChange={(event) => onFieldChange('payment', event.target.value)}
                    />
                    <span className="ld-input-suffix" aria-hidden="true">€</span>
                  </div>
                </div>
                <div className="ld-field">
                  <label htmlFor="ld-f-insurance">{t('ld_field_insurance')}</label>
                  <div className="ld-input-wrap ld-has-suffix">
                    <input
                      id="ld-f-insurance"
                      name="insurance"
                      className={inputClass('insurance')}
                      type={hideAmounts ? 'password' : 'number'}
                      min="0"
                      step="1"
                      inputMode="decimal"
                      value={form.insurance}
                      aria-invalid={invalidAttr('insurance')}
                      disabled={busy}
                      onChange={(event) => onFieldChange('insurance', event.target.value)}
                    />
                    <span className="ld-input-suffix" aria-hidden="true">€</span>
                  </div>
                </div>
                <div className="ld-field">
                  <label htmlFor="ld-f-start">{t('ld_field_start')}</label>
                  <div className="ld-input-wrap">
                    <input
                      id="ld-f-start"
                      name="start"
                      className={inputClass('start')}
                      type="date"
                      value={form.start}
                      aria-invalid={invalidAttr('start')}
                      disabled={busy}
                      onChange={(event) => onFieldChange('start', event.target.value)}
                    />
                  </div>
                </div>
                <div className="ld-field">
                  <label htmlFor="ld-f-end">{t('loan_end_date')}</label>
                  <div className="ld-input-wrap">
                    <input
                      id="ld-f-end"
                      name="end"
                      className={inputClass('end')}
                      type="date"
                      value={form.end}
                      aria-invalid={invalidAttr('end')}
                      disabled={busy}
                      onChange={(event) => onFieldChange('end', event.target.value)}
                    />
                  </div>
                </div>
                <div className="ld-field">
                  <label>{t('ld_field_duration')}</label>
                  <div className="ld-field-static num" id="ld-f-duration">
                    {view.durationMonths != null
                      ? `${formatDuration(view.durationMonths, english)} (${t('ld_months_count', { count: Math.round(view.durationMonths) })})`
                      : '—'}
                  </div>
                </div>
              </div>
              <div className="ld-form-foot">
                <span className={`ld-form-hint${invalidFields.size > 0 ? ' is-error' : dirty && !busy ? ' is-dirty' : ''}`}>
                  {formStatus}
                </span>
                <div className="ld-actions">
                  <button type="button" className="ld-btn" onClick={handleCancel} disabled={!dirty || busy}>
                    {t('ld_cancel')}
                  </button>
                  <button
                    type="submit"
                    className="ld-btn ld-btn-primary"
                    disabled={!dirty || busy || invalidFields.size > 0}
                  >
                    {saving ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
                    {saving ? t('ld_saving') : t('ld_save')}
                  </button>
                </div>
              </div>
            </form>
          </div>

          <div className="card ld-card-pad">
            <div className="ld-card-head">
              <div>
                <h2 className="ld-card-title">{t('ld_pdf_title')}</h2>
                <div className="ld-card-sub">
                  {t('ld_pdf_sub')}
                </div>
              </div>
            </div>
            <div
              className={`ld-dropzone${dragOver ? ' is-drag' : ''}`}
              role="button"
              tabIndex={0}
              aria-label={t('ld_dropzone_aria')}
              onClick={openFilePicker}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  openFilePicker();
                }
              }}
              onDragEnter={(event) => { event.preventDefault(); setDragOver(true); }}
              onDragOver={(event) => { event.preventDefault(); setDragOver(true); }}
              onDragLeave={(event) => { event.preventDefault(); setDragOver(false); }}
              onDrop={onDrop}
            >
              <div className="ld-dz-icon" aria-hidden="true">
                <Upload size={20} />
              </div>
              <div className="ld-dz-title">
                {uploading ? t('ld_pdf_analyzing') : t('ld_drop_title')}
              </div>
              <div className="ld-dz-sub">{t('ld_drop_sub')}</div>
              <button
                type="button"
                className="ld-btn ld-btn-primary"
                disabled={uploading || saving}
                onClick={(event) => { event.stopPropagation(); openFilePicker(); }}
              >
                {uploading ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
                {uploading ? t('ld_importing') : t('ld_choose_pdf')}
              </button>
              {pdfStatus && (
                <div className={`ld-dz-status${pdfStatus.ok ? '' : ' is-error'}`}>
                  {pdfStatus.ok ? <Check size={14} aria-hidden /> : <CircleAlert size={14} aria-hidden />}
                  <span>
                    {pdfStatus.ok ? `${pdfStatus.name} — ${pdfStatus.message}` : pdfStatus.message}
                  </span>
                </div>
              )}
            </div>
            <div className="ld-dz-foot">{t('ld_pdf_foot')}</div>
          </div>
        </div>
      </section>

      <div
        className={`ld-toast${toast ? ' show' : ''}${toast && !toast.ok ? ' is-error' : ''}`}
        role="status"
        aria-live="polite"
      >
        {toast && (
          <>
            {toast.ok ? <Check size={16} aria-hidden /> : <CircleAlert size={16} aria-hidden />}
            <span>{toast.message}</span>
          </>
        )}
      </div>
    </div>
  );
}
