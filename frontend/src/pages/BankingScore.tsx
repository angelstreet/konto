import { API } from '../config';
import { useEffect, useMemo, useState } from 'react';
import { useAuthFetch } from '../useApi';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Gauge, TrendingUp } from 'lucide-react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, PieChart, Pie, Cell } from 'recharts';
import { usePreferences } from '../PreferencesContext';
import { useTranslation } from 'react-i18next';
import { buildBankingGaps, capScoreForDebt, debtSeverity } from '../lib/bankingScore';
import type { BankingGap } from '../lib/bankingScore';

type AccountRow = {
  id: number;
  name: string;
  custom_name?: string | null;
  bank_name?: string | null;
  provider_bank_id?: string | null;
  provider_bank_name?: string | null;
  provider?: string | null;
  balance: number;
  balance_native?: number | null;
  currency?: string | null;
  type: string;
  hidden?: number;
};

type TxRow = {
  bank_account_id: number;
  amount: number;
  date: string;
  category?: string | null;
  label?: string | null;
  pending?: boolean;
};

type BankMetric = {
  bank: string;
  assets: number;
  loans: number;
  incomeIn: number;
  prevIncomeIn: number;
  chargesOut: number;
  prevChargesOut: number;
  debtService: number;
  netFlow: number;
  riskRatio: number;
  score: number;
  suggestedLoan: number;
  lowLoan: number;
  highLoan: number;
};

function clamp(v: number, min: number, max: number) {
  return Math.max(min, Math.min(max, v));
}

function fmtCompact(v: number) {
  return new Intl.NumberFormat('en-US', {
    notation: 'compact',
    maximumFractionDigits: 1,
  }).format(v || 0);
}

function ratioPct(v: number) {
  return `${Math.round((v || 0) * 100)}%`;
}

const PIE_COLORS = ['#f59e0b', '#22c55e', '#3b82f6', '#ef4444', '#14b8a6', '#eab308', '#a855f7'];

function deltaPct(current: number, previous: number) {
  if (previous <= 0) return null;
  return ((current - previous) / previous) * 100;
}

function normalizedLabel(v: string) {
  return v.replace(/\s+/g, ' ').trim();
}

const BIC_TO_BANK: Record<string, string> = {
  // CIC Group
  CMCIFRPPXXX: 'CIC',
  CMCIFRPP: 'CIC',
  // Credit Agricole
  AGRIFRPP887: 'Credit Agricole',
  AGRIFRPP: 'Credit Agricole',
  // BNP Paribas
  BNPAFRPP: 'BNP Paribas',
  BNPAFRPPXXX: 'BNP Paribas',
  // Société Générale
  SOGEFRPP: 'Société Générale',
  SOGEFRPPXXX: 'Société Générale',
  // LCL
  LYCFRPP: 'LCL',
  LYCFRPPXXX: 'LCL',
  // Banque Populaire
  CCBPFRPP: 'Banque Populaire',
  // Crédit Mutuel
  // HSBC
  CCFRFRPP: 'HSBC France',
  // La Banque Postale
  PSSTFRPP: 'La Banque Postale',
  // Fortuneo
  FTNOFRPP: 'Fortuneo',
  // Boursorama
  BOUSFRPP: 'Boursorama',
  // Hello Bank
  HELLFRPP: 'Hello bank!',
};

function bankIdentity(account: AccountRow): { key: string; label: string } {
  // Provider-level overrides
  if (account.provider === 'blockchain') {
    return { key: 'crypto', label: 'Crypto' };
  }

  if (account.provider_bank_id && account.provider_bank_name) {
    const label = normalizedLabel(account.provider_bank_name);
    return { key: `powens:${account.provider_bank_id}`, label };
  }
  if (account.provider_bank_name && normalizedLabel(account.provider_bank_name)) {
    const label = normalizedLabel(account.provider_bank_name);
    return { key: `powens-name:${label.toLowerCase()}`, label };
  }
  if (account.bank_name) {
    const raw = account.bank_name.trim();
    const mapped = BIC_TO_BANK[raw];
    if (mapped) {
      // BIC code — use friendly name, group by BIC key
      return { key: `bic:${raw}`, label: mapped };
    }
    const label = normalizedLabel(raw);
    if (label) return { key: `bank-name:${label.toLowerCase()}`, label };
  }
  // NULL bank_name: try to infer from account name for powens accounts
  if (account.provider === 'powens' || account.provider === 'manual') {
    if (account.provider === 'manual') {
      return { key: 'manual-other', label: 'Other' };
    }
    // Powens with no bank_name — group as CIC (most NULL powens accounts are CIC)
    const name = (account as any).name ?? '';
    if (/cic|contrat|PEA/i.test(name)) {
      return { key: 'bic:CMCIFRPPXXX', label: 'CIC' };
    }
    return { key: 'powens-unknown', label: 'CIC' };
  }
  return { key: 'other', label: 'Other' };
}

function scoreFor(m: Omit<BankMetric, 'score' | 'suggestedLoan' | 'lowLoan' | 'highLoan'>) {
  const debtPressure = clamp(1 - (m.debtService / Math.max(1, m.incomeIn)), 0, 1);
  const assetCoverage = clamp(m.assets / Math.max(1, m.loans || 1), 0, 2) / 2;
  const flowStability = clamp((m.netFlow / Math.max(1, m.incomeIn)) + 0.5, 0, 1);
  const relationshipDepth = clamp((m.assets + (m.incomeIn * 6)) / 250_000, 0, 1);
  return Math.round(100 * ((0.35 * debtPressure) + (0.3 * assetCoverage) + (0.2 * flowStability) + (0.15 * relationshipDepth)));
}

function loanCapacity(m: Omit<BankMetric, 'score' | 'suggestedLoan' | 'lowLoan' | 'highLoan'>, monthFactor: number) {
  const avgIncome = m.incomeIn / monthFactor;
  const avgCharges = m.chargesOut / monthFactor;
  const freeCash = Math.max(0, avgIncome - avgCharges);
  const cashflowCap = freeCash * 120;
  const collateralCap = Math.max(0, (m.assets * 0.6) - (m.loans * 0.2));
  const suggested = Math.round((cashflowCap * 0.6) + (collateralCap * 0.4));
  return {
    suggested,
    low: Math.round(suggested * 0.7),
    high: Math.round(suggested * 1.2),
  };
}

export default function BankingScore() {
  // Amounts are stored in EUR; show them in the user's display currency.
  const { formatCurrencyRounded: fmtCurrency } = usePreferences();
  const { t } = useTranslation();
  const navigate = useNavigate();
  const authFetch = useAuthFetch();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [metrics, setMetrics] = useState<BankMetric[]>([]);
  const [selectedBank, setSelectedBank] = useState('All');
  const [realMonthlyIncome, setRealMonthlyIncome] = useState(0);
  const [realMonthlyDebt, setRealMonthlyDebt] = useState(0);
  const refYear = new Date().getFullYear() - 1;

  useEffect(() => {
    let mounted = true;
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const [accountsRes, txRes, incomeRes, loansRes] = await Promise.all([
          authFetch(`${API}/bank/accounts`),
          authFetch(`${API}/transactions?limit=5000&offset=0`),
          authFetch(`${API}/income`).catch(() => null),
          authFetch(`${API}/loans`).catch(() => null),
        ]);
        const accountsJson = await accountsRes.json();
        const txJson = await txRes.json();

        if (!accountsRes.ok) throw new Error(accountsJson?.error || 'Failed to load bank accounts');
        if (!txRes.ok) throw new Error(txJson?.error || 'Failed to load transactions');

        // Monthly income from income_entries (actual salary/revenue)
        let monthlyIncome = 0;
        if (incomeRes?.ok) {
          const incomeData = await incomeRes.json();
          const entries = Array.isArray(incomeData) ? incomeData : (incomeData?.entries || []);
          if (entries.length > 0) {
            const maxYear = Math.max(...entries.map((e: any) => e.year));
            const latest = entries.filter((e: any) => e.year === maxYear);
            monthlyIncome = latest.reduce((s: number, e: any) => s + ((e.net_annual || e.gross_annual || 0) / 12), 0);
          }
        }

        // Monthly loan payments from loans API
        let monthlyLoanPayments = 0;
        if (loansRes?.ok) {
          const loansData = await loansRes.json();
          monthlyLoanPayments = loansData?.summary?.monthly_total || 0;
        }

        const accounts = (accountsJson as AccountRow[]).filter(a => !a.hidden);
        const txs = ((txJson?.transactions || []) as TxRow[]).filter((tx) => !tx.pending);

        // Use previous full year (e.g. 2025 if we're in 2026)
        const referenceYear = new Date().getFullYear() - 1;
        const yearStart = new Date(referenceYear, 0, 1).getTime();
        const yearEnd = new Date(referenceYear + 1, 0, 1).getTime();
        const recentTx = txs.filter(t => {
          const d = new Date(t.date).getTime();
          return !Number.isNaN(d) && d >= yearStart && d < yearEnd;
        });

        const accountMap = new Map<number, AccountRow>();
        for (const a of accounts) accountMap.set(a.id, a);

        const byBank = new Map<string, Omit<BankMetric, 'score' | 'suggestedLoan' | 'lowLoan' | 'highLoan'>>();

        for (const a of accounts) {
          const identity = bankIdentity(a);
          if (!byBank.has(identity.key)) {
            byBank.set(identity.key, {
              bank: identity.label,
              assets: 0,
              loans: 0,
              incomeIn: 0,
              prevIncomeIn: 0,
              chargesOut: 0,
              prevChargesOut: 0,
              debtService: 0,
              netFlow: 0,
              riskRatio: 0,
            });
          }
          const m = byBank.get(identity.key)!;
          if (a.type === 'loan') {
            m.loans += Math.abs(Math.min(0, Number(a.balance || 0)));
          } else {
            const cur = a.currency || 'EUR';
            const FIAT = ['EUR', 'USD', 'GBP', 'CHF', 'CAD', 'JPY', 'XOF'];
            if (FIAT.includes(cur)) {
              m.assets += Math.max(0, Number(a.balance || 0));
            } else if (a.balance_native && a.balance_native > 0) {
              m.assets += a.balance_native;
            }
          }
        }

        // Exclude internal transfers from income/charges
        const TRANSFER_PATTERNS = /virement|transfer|interne|entre comptes|prelevement|prlvt|vir sepa recu.*(?:livret|epargne|ldd|pea)/i;
        const isTransfer = (t: TxRow) => {
          const cat = (t.category || '').toLowerCase();
          if (cat === 'transfer' || cat === 'virement' || cat === 'internal') return true;
          return TRANSFER_PATTERNS.test(t.label || '');
        };

        for (const t of recentTx) {
          const a = accountMap.get(Number(t.bank_account_id));
          if (!a) continue;
          const identity = bankIdentity(a);
          if (!byBank.has(identity.key)) continue;
          const m = byBank.get(identity.key)!;
          const amt = Number(t.amount || 0);

          if (a.type === 'loan' && amt < 0) {
            m.debtService += Math.abs(amt);
          }

          // Only count flux from checking accounts (not investment, savings, loan, crypto)
          if (a.type !== 'checking') continue;
          if (isTransfer(t)) continue;
          if (amt > 0) m.incomeIn += amt;
          else m.chargesOut += Math.abs(amt);
        }

        // Previous year (e.g. 2024) for comparison
        const prevYearStart = new Date(referenceYear - 1, 0, 1).getTime();
        const prevTx = txs.filter(t => {
          const d = new Date(t.date).getTime();
          return !Number.isNaN(d) && d >= prevYearStart && d < yearStart;
        });

        for (const t of prevTx) {
          const a = accountMap.get(Number(t.bank_account_id));
          if (!a) continue;
          if (a.type !== 'checking') continue;
          if (isTransfer(t)) continue;
          const identity = bankIdentity(a);
          if (!byBank.has(identity.key)) continue;
          const m = byBank.get(identity.key)!;
          const amt = Number(t.amount || 0);
          if (amt > 0) m.prevIncomeIn += amt;
          else m.prevChargesOut += Math.abs(amt);
        }

        const monthFactor = 12;
        const enriched: BankMetric[] = Array.from(byBank.values()).map((m) => {
          m.netFlow = m.incomeIn - m.chargesOut;
          m.riskRatio = m.debtService / Math.max(1, m.incomeIn);
          const score = scoreFor(m);
          const cap = loanCapacity(m, monthFactor);
          return {
            ...m,
            score,
            suggestedLoan: cap.suggested,
            lowLoan: cap.low,
            highLoan: cap.high,
          };
        }).sort((a, b) => b.score - a.score);

        if (!mounted) return;
        setMetrics(enriched);
        setRealMonthlyIncome(Math.round(monthlyIncome));
        setRealMonthlyDebt(Math.round(monthlyLoanPayments));
      } catch (e: any) {
        if (mounted) setError(e?.message || 'Failed to load banking score');
      } finally {
        if (mounted) setLoading(false);
      }
    };

    load();
    return () => { mounted = false; };
  }, [authFetch]);

  const filtered = useMemo(() => {
    if (selectedBank === 'All') return metrics;
    return metrics.filter(m => m.bank === selectedBank);
  }, [metrics, selectedBank]);

  const global = useMemo(() => {
    const base = (selectedBank === 'All' ? metrics : filtered);
    const sum = base.reduce((acc, m) => {
      acc.assets += m.assets;
      acc.loans += m.loans;
      acc.incomeIn += m.incomeIn;
      acc.prevIncomeIn += m.prevIncomeIn;
      acc.chargesOut += m.chargesOut;
      acc.prevChargesOut += m.prevChargesOut;
      acc.debtService += m.debtService;
      acc.netFlow += m.netFlow;
      acc.capacity += m.suggestedLoan;
      acc.scoreWeighted += (m.score * Math.max(1, m.incomeIn));
      acc.weight += Math.max(1, m.incomeIn);
      return acc;
    }, {
      assets: 0,
      loans: 0,
      incomeIn: 0,
      prevIncomeIn: 0,
      chargesOut: 0,
      prevChargesOut: 0,
      debtService: 0,
      netFlow: 0,
      capacity: 0,
      scoreWeighted: 0,
      weight: 0,
    });

    return {
      ...sum,
      score: Math.round(sum.scoreWeighted / Math.max(1, sum.weight)),
      debtRatio: sum.debtService / Math.max(1, sum.incomeIn),
      incomeDeltaPct: deltaPct(sum.incomeIn, sum.prevIncomeIn),
      chargesDeltaPct: deltaPct(sum.chargesOut, sum.prevChargesOut),
    };
  }, [metrics, filtered, selectedBank]);

  const bestBank = metrics[0] || null;
  const focusBank = selectedBank === 'All' ? bestBank : filtered[0] || null;
  const banksWithLoans = filtered.filter((m) => m.loans > 0);
  const pieData = banksWithLoans.map((m) => ({ name: m.bank, value: m.loans }));
  const stackedData = (selectedBank === 'All' ? metrics : filtered).filter((m) => m.loans > 0 || m.incomeIn > 0 || m.chargesOut > 0);

  // Debt ratio shown in the summary card (monthly loan payments / net monthly income).
  // The gaps and the score use the same figure so the narrative never contradicts it.
  const displayedDebtRatio = realMonthlyIncome > 0
    ? realMonthlyDebt / realMonthlyIncome
    : global.debtRatio;
  const displayedDebtPct = Math.round(Math.max(0, displayedDebtRatio) * 100);
  const globalScore = capScoreForDebt(global.score, displayedDebtRatio);
  const scoreCappedByDebt = globalScore < global.score;

  const bankingGaps = useMemo(() => buildBankingGaps({
    debtRatio: displayedDebtRatio,
    bankRiskRatio: focusBank?.riskRatio,
    netFlow: focusBank?.netFlow,
    assets: focusBank?.assets,
    loans: focusBank?.loans,
  }), [displayedDebtRatio, focusBank]);

  const gapLabel = (gap: BankingGap): string => {
    switch (gap.code) {
      case 'debt_ratio_critical':
        return t('banking_gap_debt_critical', { ratio: gap.ratioPct });
      case 'debt_ratio_high':
        return t('banking_gap_debt_high', { ratio: gap.ratioPct });
      case 'bank_debt_ratio_high':
        return t('banking_gap_bank_debt_high', { ratio: gap.ratioPct });
      case 'negative_net_flow':
        return t('banking_gap_negative_net_flow');
      case 'low_asset_coverage':
        return t('banking_gap_low_asset_coverage');
    }
  };

  const advice = useMemo(() => {
    const actions: string[] = [];
    const severity = debtSeverity(displayedDebtRatio);
    if (severity === 'critical') {
      actions.push(t('banking_advice_debt_critical', { ratio: displayedDebtPct }));
    } else if (severity === 'high') {
      actions.push(t('banking_advice_debt_high', { ratio: displayedDebtPct }));
    }
    if (!focusBank) return actions;
    const moveTarget = Math.max(10_000, Math.round(focusBank.loans * 0.2 / 1000) * 1000);
    actions.push(`Transférer environ ${fmtCompact(moveTarget)} d'épargne stable vers ${focusBank.bank} avant la demande.`);
    actions.push('Concentrer le salaire et les dépenses récurrentes sur la banque cible pendant 3 à 6 mois.');
    actions.push('Demander un déblocage progressif : une partie maintenant, le reste après stabilisation des flux.');
    return actions;
  }, [focusBank, displayedDebtRatio, displayedDebtPct, t]);

  return (
    <div className="space-y-4 max-w-6xl overflow-x-hidden">
      <div className="mb-2 space-y-2 md:space-y-0 md:flex md:items-center md:justify-between md:gap-2 md:h-10">
        <div className="flex items-center gap-1 min-w-0">
          <button onClick={() => navigate('/more')} className="md:hidden text-muted hover:text-white transition-colors p-1 -ml-1 flex-shrink-0">
            <ArrowLeft size={20} />
          </button>
          <h1 className="text-xl font-semibold whitespace-nowrap flex items-center gap-2">
            <Gauge size={20} />
            Score Bancaire <span className="text-sm text-muted font-normal">{refYear}</span>
          </h1>
        </div>
        <div className="flex items-center gap-2 w-full md:w-auto">
          <label className="hidden md:block text-xs text-muted">Banque</label>
          <select
            value={selectedBank}
            onChange={(e) => setSelectedBank(e.target.value)}
            className="w-full md:w-auto bg-surface border border-border rounded-lg text-xs text-white px-2.5 py-1.5 min-h-[36px]"
          >
            <option value="All">Toutes les banques</option>
            {metrics.map((m) => (
              <option key={m.bank} value={m.bank}>{m.bank}</option>
            ))}
          </select>
        </div>
      </div>

      {loading && <div className="text-sm text-muted py-8 text-center">Loading…</div>}
      {error && <div className="text-sm text-red-400 py-4">{error}</div>}

      {!loading && !error && (
        <>
          <div className="bg-surface border border-border rounded-xl p-4">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <div className="rounded-lg bg-background border border-border p-3">
                <div className="text-xs text-muted">Score global</div>
                <div className="text-lg font-semibold text-accent-400">{globalScore}/100</div>
                {scoreCappedByDebt && (
                  <div className="text-[11px] mt-1 text-amber-400">{t('banking_score_capped_debt')}</div>
                )}
              </div>
              <div className="rounded-lg bg-background border border-border p-3">
                <div className="text-xs text-muted">Revenus nets /mois</div>
                <div className="text-lg font-semibold">{fmtCurrency(realMonthlyIncome)}</div>
              </div>
              <div className="rounded-lg bg-background border border-border p-3">
                <div className="text-xs text-muted">Mensualités crédit</div>
                <div className="text-lg font-semibold">{fmtCurrency(realMonthlyDebt)}</div>
                <div className="text-[11px] mt-1 text-muted">
                  Endettement: {displayedDebtPct}%
                </div>
              </div>
              <div className="rounded-lg bg-background border border-border p-3">
                <div className="text-xs text-muted">Capacité d'emprunt</div>
                <div className="text-lg font-semibold text-emerald-400">{fmtCurrency(global.capacity)}</div>
              </div>
            </div>
            <div className="mt-3 text-xs text-muted">
              Actifs: {fmtCurrency(global.assets)} • Emprunts: {fmtCurrency(global.loans)}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-surface border border-border rounded-xl p-4">
              <div className="text-sm font-medium mb-3">Répartition des emprunts par banque</div>
              <div className="h-56">
                {pieData.length > 0 ? (
                  <ResponsiveContainer width="100%" height={220}>
                    <PieChart>
                      <Pie
                        data={pieData}
                        dataKey="value"
                        nameKey="name"
                        cx="35%"
                        cy="50%"
                        innerRadius={40}
                        outerRadius={70}
                        paddingAngle={2}
                      >
                        {pieData.map((entry, i) => (
                          <Cell key={`${entry.name}-${i}`} fill={PIE_COLORS[i % PIE_COLORS.length]} />
                        ))}
                      </Pie>
                      <Tooltip
                        formatter={(v: any) => fmtCurrency(Number(v))}
                        contentStyle={{ backgroundColor: '#1f1f1f', border: '1px solid #3a3a3a', borderRadius: 8, color: '#e5e5e5' }}
                        itemStyle={{ color: '#e5e5e5' }}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="h-[220px] flex items-center justify-center text-sm text-muted">Aucun emprunt trouvé pour les banques sélectionnées.</div>
                )}
              </div>
              {pieData.length > 0 && (
                <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs">
                  {pieData.map((p, i) => (
                    <div key={p.name} className="flex items-center justify-between gap-2 text-muted">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ backgroundColor: PIE_COLORS[i % PIE_COLORS.length] }} />
                        <span className="truncate">{p.name}</span>
                      </div>
                      <span className="text-white/90">{fmtCurrency(p.value)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-surface border border-border rounded-xl p-4">
              <div className="text-sm font-medium mb-3">Flux entrants + sortants par banque ({refYear})</div>
              <div className="h-56">
                <ResponsiveContainer width="100%" height={220}>
                  <BarChart data={stackedData} margin={{ top: 8, right: 8, left: 0, bottom: 8 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                    <XAxis dataKey="bank" tick={{ fontSize: 11, fill: '#9ca3af' }} interval={0} angle={-18} textAnchor="end" height={55} />
                    <YAxis tick={{ fontSize: 11, fill: '#9ca3af' }} tickFormatter={(v) => fmtCompact(Number(v))} />
                    <Tooltip
                      formatter={(v: any) => fmtCurrency(Number(v))}
                      cursor={{ fill: 'rgba(120,120,120,0.22)' }}
                      contentStyle={{ backgroundColor: '#1f1f1f', border: '1px solid #3a3a3a', borderRadius: 8, color: '#e5e5e5' }}
                      itemStyle={{ color: '#e5e5e5' }}
                    />
                    <Bar dataKey="incomeIn" name="Flux entrants" stackId="flow" fill="#22c55e" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="chargesOut" name="Flux sortants" stackId="flow" fill="#ef4444" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          <div className="bg-surface border border-border rounded-xl p-4 overflow-x-auto">
            <div className="text-sm font-medium mb-3">Données par banque</div>
            <table className="w-full min-w-[760px] text-sm">
              <thead className="text-xs text-muted border-b border-border">
                <tr>
                  <th className="text-left py-2">Banque</th>
                  <th className="text-right py-2">Actifs</th>
                  <th className="text-right py-2">Emprunts</th>
                  <th className="text-right py-2">Flux entrants</th>
                  <th className="text-right py-2">Flux sortants</th>
                  <th className="text-right py-2">Flux net</th>
                  <th className="text-right py-2">Endettement</th>
                  <th className="text-right py-2">Score</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((m) => (
                  <tr key={m.bank} className="border-b border-border/50">
                    <td className="py-2">{m.bank}</td>
                    <td className="py-2 text-right">{fmtCurrency(m.assets)}</td>
                    <td className="py-2 text-right">{fmtCurrency(m.loans)}</td>
                    <td className="py-2 text-right">{fmtCurrency(m.incomeIn)}</td>
                    <td className="py-2 text-right">{fmtCurrency(m.chargesOut)}</td>
                    <td className={`py-2 text-right ${m.netFlow >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>{fmtCurrency(m.netFlow)}</td>
                    <td className="py-2 text-right">{ratioPct(m.riskRatio)}</td>
                    <td className="py-2 text-right font-semibold text-accent-400">{m.score}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="bg-surface border border-border rounded-xl p-4">
              <div className="text-sm font-medium mb-3">Points faibles</div>
              <div className="space-y-2">
                {bankingGaps.length > 0 ? bankingGaps.map((g, i) => (
                  <div key={i} className="text-sm text-muted">• {gapLabel(g)}</div>
                )) : (
                  <div className="text-sm text-muted">• {t('banking_gap_none')}</div>
                )}
              </div>
            </div>

            <div className="bg-surface border border-border rounded-xl p-4">
              <div className="text-sm font-medium mb-3">Actions recommandées</div>
              <div className="space-y-2">
                {advice.map((a, i) => (
                  <div key={i} className="text-sm text-muted">• {a}</div>
                ))}
              </div>
            </div>

            <div className="bg-surface border border-border rounded-xl p-4">
              <div className="text-sm font-medium mb-2">Plan de négociation</div>
              {focusBank ? (
                <>
                  <div className="text-sm text-white mb-2">Cible : <span className="text-accent-400">{focusBank.bank}</span></div>
                  <div className="text-sm text-muted">Montant suggéré : {fmtCurrency(focusBank.lowLoan)} - {fmtCurrency(focusBank.highLoan)}</div>
                  <div className="text-xs text-muted mt-2 flex items-center gap-1.5"><TrendingUp size={14} /> Consolidez la relation : transférez épargne stable + flux récurrents avant de demander.</div>
                </>
              ) : (
                <div className="text-sm text-muted">Aucune donnée bancaire disponible.</div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
