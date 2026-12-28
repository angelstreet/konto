import { API } from '../config';
import { useState, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronRight, Download, Volume2, VolumeX, Landmark, TrendingUp, Home, CreditCard, PlusCircle } from 'lucide-react';
import { Link } from 'react-router-dom';
import EyeToggle from '../components/EyeToggle';
import { useApi, useAuthFetch } from '../useApi';
import { useFilter } from '../FilterContext';
import { usePreferences } from '../PreferencesContext';
import { useAmountVisibility } from '../AmountVisibilityContext';
import ScopeSelect from '../components/ScopeSelect';
import PatrimoineChart, { CHART_RANGES, type ChartRange } from '../components/PatrimoineChart';
import { TYPE_COLORS } from '../lib/patrimoineRows';
import DistributionDonut from '../components/DistributionDonut';
import PatrimoineBreakdown from '../components/PatrimoineBreakdown';
import PatrimoineTable from '../components/PatrimoineTable';
import ExportPdfButton from '../components/ExportPdfButton';


interface DashboardAccount {
  id: number;
  name: string;
  balance: number;
  type: string;
  subtype: string | null;
  currency: string;
  bankName?: string | null;
  nativeBalance?: number | null;
  nativeCurrency?: string | null;
  gain?: number | null;
  gainPercent?: number | null;
}

interface DashboardAsset {
  id: number;
  type: string;
  name: string;
  currentValue: number;
  loanBalance: number;
  address?: string | null;
  propertyUsage?: string | null;
  acquisitionCost?: number | null;
  gain?: number | null;
  gainPercent?: number | null;
}

interface DashboardData {
  financial: {
    brutBalance: number;
    netBalance: number;
    accountsByType: Record<string, DashboardAccount[]>;
  };
  patrimoine: {
    brutValue: number;
    netValue: number;
    count: number;
    assets: DashboardAsset[];
  };
  totals: {
    brut: number;
    net: number;
  };
  accountCount: number;
  companyCount: number;
  distribution: { personal: number; pro: number };
}

const QUOTE_COUNT = 20;
const sizeClasses: Record<string, string> = { sm: 'text-sm', base: 'text-base', lg: 'text-lg' };

export default function Dashboard() {
  const { t, i18n } = useTranslation();
  const { appendScope } = useFilter();
  const { prefs, formatCurrencyRounded } = usePreferences();
  const hideCrypto = !!prefs?.hide_crypto;
  const authFetch = useAuthFetch();
  const { data, loading } = useApi<DashboardData>(appendScope(`${API}/dashboard`));
  const { hideAmounts, toggleHideAmounts } = useAmountVisibility();
  const [showNet, setShowNet] = useState(() => localStorage.getItem('konto_show_net') !== 'false');
  const [range, setRange] = useState<ChartRange>('6m');
  const [speaking, setSpeaking] = useState(false);
  const fc = (n: number) => hideAmounts ? <span className="amount-masked">{formatCurrencyRounded(n)}</span> : formatCurrencyRounded(n);

  const quoteIndex = (Math.floor(Date.now() / 86400000) % QUOTE_COUNT) + 1;
  const quoteText = t(`quote_${quoteIndex}`);
  const quoteSize = localStorage.getItem('konto_quote_size') || 'base';

  const toggleSpeak = useCallback(() => {
    if (window.speechSynthesis.speaking) {
      window.speechSynthesis.cancel();
      setSpeaking(false);
      return;
    }
    const utterance = new SpeechSynthesisUtterance(quoteText);
    utterance.lang = i18n.language === 'fr' ? 'fr-FR' : 'en-US';
    utterance.onend = () => setSpeaking(false);
    setSpeaking(true);
    window.speechSynthesis.speak(utterance);
  }, [quoteText, i18n.language]);

  // Compute summary values
  // /api/dashboard returns balances already converted to EUR; formatCurrencyRounded
  // applies the display-currency conversion once at render time.
  const convertAcc = (a: DashboardAccount) => a.balance;
  
  const accountsByType = data?.financial?.accountsByType || {};
  const checking = (accountsByType.checking || []).reduce((s: number, a: DashboardAccount) => s + convertAcc(a), 0);
  const savings = (accountsByType.savings || []).reduce((s: number, a: DashboardAccount) => s + convertAcc(a), 0);
  const investmentAccounts = accountsByType.investment || [];
  const cryptoAccounts = investmentAccounts.filter(a => a.subtype === 'crypto');
  const stockAccounts = investmentAccounts.filter(a => a.subtype !== 'crypto');
  const investments = stockAccounts.reduce((s: number, a: DashboardAccount) => s + convertAcc(a), 0);
  const crypto = hideCrypto ? 0 : cryptoAccounts.reduce((s: number, a: DashboardAccount) => s + convertAcc(a), 0);
  const loans = (accountsByType.loan || []).reduce((s: number, a: DashboardAccount) => s + convertAcc(a), 0);
  
  const immoAssets = data ? data.patrimoine.assets.filter(a => a.type === 'real_estate') : [];
  const immoValue = immoAssets.reduce((s, a) => s + a.currentValue, 0);
  const immoNetValue = immoAssets.reduce((s, a) => s + a.currentValue + a.loanBalance, 0);
  // Crypto = blockchain/coinbase accounts (type investment with crypto currencies)
  // For now include all investments as "Stocks" and patrimoine real_estate as "Real Estate"
  const cashTotal = checking + savings;

  const brutTotal = cashTotal + investments + crypto + immoValue + (data ? data.patrimoine.assets.filter(a => a.type !== 'real_estate').reduce((s, a) => s + a.currentValue, 0) : 0);
  const netTotal = brutTotal + loans;

  // Summary blocks
  const summaryBlocks = data ? [
    { icon: Landmark, label: t('summary_cash'), value: cashTotal, color: TYPE_COLORS.checking, to: '/accounts' },
    { icon: TrendingUp, label: t('summary_stocks'), value: investments, color: TYPE_COLORS.investment, to: '/actions-fonds' },
    { icon: Home, label: t('immobilier'), value: showNet ? immoNetValue : immoValue, color: TYPE_COLORS.real_estate, to: '/assets' },
    { icon: CreditCard, label: t('total_loans'), value: loans, color: TYPE_COLORS.loan, to: '/loans' },
  ] : [];

  // Donut data
  const donutData = data ? (() => {
    const distData: { key: string; value: number }[] = [];
    if (checking > 0) distData.push({ key: 'checking', value: checking });
    if (savings > 0) distData.push({ key: 'savings', value: savings });
    if (investments > 0) distData.push({ key: 'investment', value: investments });
    if (crypto > 0) distData.push({ key: 'crypto', value: crypto });
    for (const asset of data.patrimoine.assets) {
      const val = showNet ? asset.currentValue + asset.loanBalance : asset.currentValue;
      distData.push({ key: asset.type || 'other', value: val });
    }
    const merged: Record<string, number> = {};
    for (const d of distData) merged[d.key] = (merged[d.key] || 0) + d.value;
    return Object.entries(merged).map(([key, value]) => ({ key, value }));
  })() : [];
  const posTotal = donutData.filter(d => d.value > 0).reduce((s, d) => s + d.value, 0);

  // Show loading state while data is being fetched
  if (loading && !data) {
    return (
      <div className="text-center py-20 px-4">
        <div className="text-muted text-sm">Chargement...</div>
      </div>
    );
  }

  // Only show welcome screen if not loading and no accounts exist
  // This prevents the flash when changing filters
  if (!loading && (!data || data.accountCount === 0)) {
    const connectBank = async () => {
      const res = await authFetch(appendScope(`${API}/bank/connect`), { credentials: "include" });
      const responseData = await res.json();
      if (responseData.url) {
        window.location.href = responseData.url;
      }
    };

    return (
      <div className="text-center py-20 px-4">
        <div className="text-6xl mb-8 mx-auto">🦎</div>
        <h2 className="text-3xl font-bold mb-6 text-accent-400">{t("welcome_konto")}</h2>
        <p className="text-muted mb-12 text-lg max-w-md mx-auto">{t("no_accounts", "Aucun compte lié. Ajoutez-en un pour commencer.")}</p>
        <div className="max-w-md mx-auto space-y-4">
          <button
            onClick={connectBank}
            className="w-full flex items-center justify-center gap-3 px-8 py-5 bg-accent-500 hover:bg-accent-600 text-white rounded-2xl transition-all font-semibold shadow-xl h-14"
          >
            <Landmark size={24} />
            <span>{t("connect_bank")}</span>
          </button>
          <button
            onClick={() => window.location.href = "/accounts"}
            className="w-full flex items-center justify-center gap-3 px-8 py-5 border-2 border-accent-500/50 bg-surface hover:bg-surface-hover text-accent-400 rounded-2xl transition-all font-semibold shadow-lg h-14"
          >
            <PlusCircle size={24} />
            <span>{t("add_account", "Ajouter votre premier compte")}</span>
          </button>
          <button
            onClick={() => window.location.href = "/import"}
            className="w-full flex items-center justify-center gap-3 px-8 py-5 border border-border/50 hover:border-accent-400/50 bg-surface/50 hover:bg-surface text-muted hover:text-accent-400 rounded-2xl transition-all font-medium h-14"
          >
            <Download size={24} />
            <span>{t("nav_import", "Importer depuis fichier")}</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div>
      {/* Period pills: centred in the title row on wide screens, a row of their own below that. */}
      <div className="grid grid-cols-[1fr_auto] xl:grid-cols-[1fr_auto_1fr] items-center gap-y-2 min-h-[44px] mt-1 mb-3">
        <div className="flex items-center sm:gap-2 min-w-0">
          <h1 className="num text-xl sm:text-2xl font-medium">{t('nav_dashboard')}</h1>
          <EyeToggle hidden={hideAmounts} onToggle={toggleHideAmounts} />
          <button
            onClick={() => setShowNet(v => { const n = !v; localStorage.setItem('konto_show_net', String(n)); return n; })}
            className="h-9 px-2 sm:px-3 rounded-full text-sm font-medium text-muted transition-colors hover:text-white hover:bg-white/5"
            title="Net / Brut"
          >
            {showNet ? 'Net' : 'Brut'}
          </button>
        </div>
        <div className="flex order-last xl:order-none col-span-2 xl:col-span-1">
          {CHART_RANGES.map(r => (
            <button
              key={r}
              onClick={() => setRange(r)}
              aria-pressed={range === r}
              className={`flex-1 xl:flex-none h-[38px] xl:min-w-[60px] px-3 rounded-full text-sm font-medium transition-colors ${
                range === r ? 'bg-white/10 text-accent-400' : 'text-white/80 hover:bg-white/5'
              }`}
            >
              {t(`chart_range_${r}`)}
            </button>
          ))}
        </div>
        <div className="flex items-center justify-end sm:gap-2">
          <ExportPdfButton />
          <ScopeSelect />
        </div>
      </div>

      {loading ? (
        <div className="text-center text-muted py-8">Loading...</div>
      ) : data ? (
        <>
          <div className="card px-4 py-4 sm:py-5 mb-4 text-center">
            <p className="text-sm text-muted">{showNet ? t('net_worth') : t('gross_worth')}</p>
            <p className="num text-3xl sm:text-4xl font-medium tracking-tight mt-1">{fc(showNet ? netTotal : brutTotal)}</p>
          </div>

          <div className="grid grid-cols-2 xl:grid-cols-4 gap-2.5 sm:gap-4 mb-4">
            {summaryBlocks.map(({ icon: Icon, label, value, color, to }) => (
              <Link key={label} to={to} className="card group p-3 sm:p-4 flex items-center gap-2.5 sm:gap-3 min-w-0 transition-colors hover:border-white/20">
                <span className="icon-tile w-8 h-8 sm:w-10 sm:h-10" style={{ color }}>
                  <Icon size={19} strokeWidth={1.6} aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-xs sm:text-sm text-muted truncate">{label}</span>
                  <span className="num block text-[15px] sm:text-lg font-medium">{fc(value)}</span>
                </span>
                <ChevronRight size={18} className="hidden sm:block text-muted/70 group-hover:text-white" aria-hidden />
              </Link>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <PatrimoineChart total={showNet ? netTotal : brutTotal} range={range} showNet={showNet} hideAmounts={hideAmounts} />
            {donutData.length > 0 && (
              <DistributionDonut data={donutData} total={showNet ? netTotal : posTotal} loans={showNet ? loans : 0} hideAmounts={hideAmounts} />
            )}
          </div>

          {/* Daily quote */}
          <div className="my-3.5 flex items-center justify-center gap-1 text-center">
            <p className={`text-muted ${sizeClasses[quoteSize] || 'text-base'}`}>{quoteText}</p>
            <button
              onClick={toggleSpeak}
              className="icon-btn"
              title={speaking ? 'Stop' : 'Listen'}
              aria-label={speaking ? 'Stop' : 'Listen'}
            >
              {speaking ? <VolumeX size={18} /> : <Volume2 size={18} />}
            </button>
          </div>

          {/* Detailed patrimoine breakdown */}
          <div className="space-y-4">
            <PatrimoineBreakdown
              accountsByType={accountsByType}
              assets={data.patrimoine.assets}
              showNet={showNet}
              hideCrypto={hideCrypto}
              formatCurrency={formatCurrencyRounded}
              hideAmounts={hideAmounts}
            />
            <PatrimoineTable
              accountsByType={accountsByType}
              assets={data.patrimoine.assets}
              showNet={showNet}
              hideCrypto={hideCrypto}
              formatCurrency={formatCurrencyRounded}
              hideAmounts={hideAmounts}
            />
          </div>
        </>
      ) : null}
    </div>
  );
}
