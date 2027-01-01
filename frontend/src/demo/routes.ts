// Demo mode's answers for the API routes that need more than a stored list.
// Shapes follow the backend; figures are derived from the demo transactions, so
// the budget, trends, year-end and property pages all tell the same story.

import { isCashAccount as isCountedAccount, ownTransferIds } from '../../../backend/src/transactions/ownTransfers';
import { previousMonth, summarizeCategories } from '../../../backend/src/transactions/categorySummary';
import {
  changeRules, cleanTagName, makeTagResolver, ruleMatches, sameTagName, summarizeTags, tagChanges, tagMatcher, tagMatchKey, directionOf,
} from '../../../backend/src/transactions/tags';
import type { Tag, TagScope } from '../../../backend/src/transactions/tags.types';
import {
  CRYPTO_EUR, DEMO_CATEGORIES, frenchIncomeTax, isoDate, loanPayment,
  NIGHT_PRICE, perMonth, round2, type Cadence, type DemoTx,
} from './data';
import { demoCalendarRoute } from './calendar';

const NOT_HANDLED = undefined;
const CATEGORY = new Map(DEMO_CATEGORIES.map(c => [c.name, c]));
const TRANSFERS = new Set(['virement', 'retrait']);
// Day-to-day accounts. Savings, investments and wallets have their own pages.
const isCashAccount = (a: any) => a.type === 'checking';

const sum = <T,>(rows: T[], f: (row: T) => number) => round2(rows.reduce((s, r) => s + f(r), 0));
const round4 = (n: number) => Math.round(n * 10000) / 10000;
const income = (rows: any[]) => sum(rows, t => Math.max(0, t.amount));
const expense = (rows: any[]) => sum(rows, t => Math.max(0, -t.amount));
const pct = (part: number, whole: number) => (whole ? Math.round((part / whole) * 1000) / 10 : 0);
const monthOf = (t: { date: string }) => t.date.slice(0, 7);
const failure = (status: number, error: string, code?: string) =>
  ({ __sandboxResponse: true, status, body: { error, ...(code ? { code } : {}) } });
const nextId = (rows: any[]) => Math.max(0, ...rows.map(r => Number(r.id) || 0)) + 1;
const form = (body: any, key: string) =>
  (typeof FormData !== 'undefined' && body instanceof FormData ? body.get(key) : null);

function monthsBack(now: Date, count: number): string[] {
  return Array.from({ length: count }, (_, i) =>
    isoDate(new Date(now.getFullYear(), now.getMonth() - (count - 1 - i), 1)).slice(0, 7));
}

export function accountsIn(data: any, params: URLSearchParams): any[] {
  const usage = params.get('usage') || (['personal', 'professional'].includes(params.get('scope') || '') ? params.get('scope') : null);
  const companyId = params.get('company_id');
  return (data.accounts || []).filter((a: any) =>
    (!usage || (a.usage || 'personal') === usage) && (!companyId || String(a.company_id ?? '') === companyId));
}

function cashTransactions(data: any, params: URLSearchParams, keepTransfers = false): DemoTx[] {
  const ids = new Set(accountsIn(data, params).filter(isCashAccount).map((a: any) => a.id));
  return (data.transactions || []).filter((t: DemoTx) =>
    ids.has(t.bank_account_id) && (keepTransfers || !TRANSFERS.has(t.category)));
}

const sortedTags = (data: any): Tag[] =>
  [...(data.tags || [])].sort((a, b) => a.name.localeCompare(b.name, 'fr', { numeric: true, sensitivity: 'base' }));

function decorate(data: any, rows: DemoTx[]) {
  const accounts = new Map<number, any>((data.accounts || []).map((a: any) => [a.id, a]));
  const assets = new Map<number, any>((data.assets || []).map((a: any) => [a.id, a]));
  const tagsOf = makeTagResolver(sortedTags(data), data.tag_rules || []);
  return rows.map(t => {
    const account = accounts.get(t.bank_account_id);
    const cat = CATEGORY.get(t.category);
    return {
      ...t, category: t.category || null, icon: null, color: cat?.color ?? null,
      account_name: account?.name ?? null, account_custom_name: account?.custom_name ?? null,
      account_currency: account?.currency ?? 'EUR', asset_id: t.asset_id ?? null,
      asset_name: t.asset_id ? assets.get(t.asset_id)?.name ?? null : null, is_recurring: !!t.recurring_id,
      tags: tagsOf(t), tag_links: undefined,
    };
  });
}

function groupByCategory(rows: any[]) {
  const groups = new Map<string, any[]>();
  for (const t of rows) {
    const key = t.category || 'autre';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(t);
  }
  return [...groups].map(([category, list]) => ({
    category, icon: null, color: CATEGORY.get(category)?.color ?? '#9ca3af',
    income: income(list), outcome: expense(list), net: sum(list, t => t.amount), count: list.length, list,
  }));
}

// ---------- Tax ----------

const DOC_TYPES: [RegExp, string][] = [
  [/pv|assembl/i, 'pv_assemblee'], [/special|spécial/i, 'rapport_special'], [/gestion/i, 'rapport_gestion'],
  [/affect/i, 'affectation_resultat'], [/titre|portef/i, 'releve_titres'], [/compte|bilan/i, 'comptes_annuels'], [/liasse/i, 'liasse_fiscale'],
];

function addCompanyDocument(data: any, companyId: number, filename: string, source: 'upload' | 'drive', now: Date) {
  const docType = DOC_TYPES.find(([re]) => re.test(filename))?.[1] ?? 'autre';
  const year = Number(filename.match(/20\d\d/)?.[0]) || now.getFullYear() - 1;
  const id = nextId(data.fiscal_documents);
  // The demo cannot read a PDF. It keeps the file's name and shows no figures.
  const blank = {
    docType, companyName: null, siren: null, fiscalYear: year, periodStart: null, periodEnd: null, accountant: null,
    accounts: [], keyFigures: null, attested: null, tax: null, legal: null, portfolio: null, checks: [],
  };
  const document = {
    id, company_id: companyId, fiscal_year: year, doc_type: docType, source, drive_file_id: null, filename,
    created_at: now.toISOString().slice(0, 19).replace('T', ' '), extracted: blank,
  };
  data.fiscal_documents = [document, ...data.fiscal_documents];
  return { document };
}

function saveFiscalRow(data: any, input: any) {
  const stamp = new Date().toISOString().slice(0, 19).replace('T', ' ');
  const b = input.breakdown || {};
  const year = Number(input.year);
  const residency = input.fiscalResidency || 'FR';
  const existing = data.fiscal.find((r: any) => r.year === year && r.fiscal_residency === residency);
  const taxable = Number(input.revenuImposable) || 0;
  const average = Number(input.tauxMoyen) || 0;
  const row = {
    deductions: null, cantonal_tax: null, federal_tax: null, created_at: stamp, ...existing,
    id: existing?.id ?? nextId(data.fiscal), year, fiscal_residency: residency,
    revenu_brut_global: Number(input.revenuBrutGlobal) || 0, revenu_imposable: taxable,
    parts_fiscales: Number(input.partsFiscales) || 1, taux_marginal: Number(input.tauxMarginal) || 0, taux_moyen: average,
    breakdown_salaries: Number(b.salaries) || 0, breakdown_lmnp: Number(b.lmnp) || 0,
    breakdown_dividendes: Number(b.dividendes) || 0, breakdown_revenus_fonciers: Number(b.revenusFonciers) || 0,
    total_imposition: input.totalImposition ?? Math.round((taxable * average) / 100), updated_at: stamp,
  };
  data.fiscal = [row, ...data.fiscal.filter((r: any) => r !== existing)];
  return { fiscalData: row };
}

function eligibilities(data: any, id: string | null) {
  const rows = [...data.fiscal].sort((a: any, b: any) => b.year - a.year);
  const row = id ? rows.find((r: any) => r.id === Number(id)) : rows[0];
  if (!row) return { eligibilities: [], message: 'No fiscal data available' };
  const taxable = row.revenu_imposable || 0;
  const perPart = taxable / (row.parts_fiscales || 1);
  const entry = (name: string, description: string, estimatedAmount: number | null, frequency: string, conditions: string) =>
    ({ name, description, eligible: true, estimatedAmount, frequency, conditions });
  const out = [];
  if (perPart < 28000) out.push(entry("Prime d'activité", 'Bonus for low-to-medium income workers', Math.round(Math.max(0, Math.min(1000, (28000 - perPart) / 30))), 'monthly', 'Working, income below threshold, French resident'));
  if (perPart < 30000) out.push(entry('MaPrimeRénov', 'Government grant for home energy renovation', null, 'one-time', 'Owner-occupied residence, energy work by certified professional'));
  if (perPart < 35000 && taxable > 0) out.push(entry('APL', 'Personalized housing allowance', null, 'monthly', 'Tenant in France, rent below ceiling, income below threshold'));
  return { eligibilities: out, fiscalYear: row.year, fiscalResidency: row.fiscal_residency };
}

function fiscalRoutes(route: string, method: string, params: URLSearchParams, input: any, body: any, data: any, now: Date) {
  if (route === '/fiscal' && method === 'GET') return { fiscalData: [...data.fiscal].sort((a: any, b: any) => b.year - a.year) };
  if (route === '/fiscal' && method === 'POST') return saveFiscalRow(data, input);
  if (route === '/fiscal/upload' && method === 'POST') {
    // No PDF is read in the demo: import a sample assessment, one year before the oldest.
    const year = Math.min(...data.fiscal.map((r: any) => r.year), now.getFullYear()) - 1;
    const { tax, marginal, average } = frenchIncomeTax(28400, 1);
    return saveFiscalRow(data, {
      year, fiscalResidency: 'FR', revenuBrutGlobal: 28400, revenuImposable: 28400, partsFiscales: 1,
      tauxMarginal: marginal, tauxMoyen: average, totalImposition: tax, breakdown: { salaries: 28400 },
    });
  }
  if (route === '/fiscal/eligibilities') return eligibilities(data, params.get('id'));
  if (route === '/fiscal/documents' && method === 'GET') {
    const companyId = params.get('company_id');
    return { documents: data.fiscal_documents.filter((d: any) => !companyId || String(d.company_id) === companyId) };
  }
  if (route === '/fiscal/documents/upload') {
    const file = form(body, 'file') as File | null;
    return addCompanyDocument(data, Number(form(body, 'company_id')) || 1, file?.name || 'document.pdf', 'upload', now);
  }
  if (route === '/fiscal/documents/drive-search') {
    return { folder: 'Demo', files: [
      { id: 'demo-accounts', name: 'Comptes annuels.pdf', folder: 'Demo / Bilans', modifiedTime: now, likely: true, imported: false },
      { id: 'demo-minutes', name: 'PV assemblée.pdf', folder: 'Demo / Juridique', modifiedTime: now, likely: true, imported: false },
    ] };
  }
  if (route === '/fiscal/documents/link') {
    if (!/drive\.google\.com|docs\.google\.com/.test(input.url || '')) return failure(400, 'Not a Google Drive link', 'invalid_link');
    return addCompanyDocument(data, Number(input.company_id) || 1, 'document-drive.pdf', 'drive', now);
  }
  const doc = route.match(/^\/fiscal\/documents\/(\d+)$/);
  if (doc && method === 'DELETE') {
    data.fiscal_documents = data.fiscal_documents.filter((d: any) => d.id !== Number(doc[1]));
    return { ok: true };
  }
  const row = route.match(/^\/fiscal\/(\d+)$/);
  if (row && method === 'DELETE') {
    data.fiscal = data.fiscal.filter((r: any) => r.id !== Number(row[1]));
    return { ok: true };
  }
  return NOT_HANDLED;
}

const CH_CANTONS: Record<string, number> = { ZH: 1.19, GE: 1.48, VD: 1.55, BE: 1.54, BS: 1.26, LU: 1.05, AG: 1.09, SG: 1.15, TI: 1.3, VS: 1.25 };
const CH_FEDERAL: [number, number][] = [
  [17800, 0], [31600, 0.0077], [41400, 0.0088], [55200, 0.026], [72500, 0.0307], [78100, 0.0334],
  [103600, 0.0361], [134600, 0.0388], [176000, 0.0415], [755200, 0.1315], [Infinity, 0.135],
];
const FR_BRACKETS: [number, number][] = [[11294, 0], [28797, 0.11], [82341, 0.3], [177106, 0.41], [Infinity, 0.45]];

/** Same simplified estimate as the backend's POST /api/tax/estimate. */
function estimateTax(input: any) {
  const gross = Number(input.gross_annual);
  if (!gross || !input.country) return failure(400, 'Missing fields');
  const kids = Number(input.children) || 0;
  const married = input.situation === 'married';
  const parts = (married ? 2 : 1) + kids * 0.5 + (kids >= 3 ? (kids - 2) * 0.5 : 0);
  let tax = 0;
  const brackets: { rate: number; amount: number }[] = [];
  const swiss = input.country === 'CH';
  const base = swiss ? Math.max(0, gross - (married ? 5400 : 2700) - kids * 6700) : (gross * 0.9) / parts;
  let previous = 0;
  for (const [limit, rate] of swiss ? CH_FEDERAL : FR_BRACKETS) {
    const slice = Math.max(0, Math.min(base, limit) - previous);
    const amount = slice * rate * (swiss ? 1 : parts);
    if (!swiss && slice > 0) brackets.push({ rate: rate * 100, amount });
    tax += amount;
    previous = limit;
    if (base <= limit) break;
  }
  if (swiss) {
    const canton = CH_CANTONS[input.canton] ?? 1.19;
    tax *= 1 + canton;
    brackets.push({ rate: canton * 100, amount: tax });
  }
  return {
    gross_annual: gross, tax: Math.round(tax), netIncome: Math.round(gross - tax), effectiveRate: round2((tax / gross) * 100),
    brackets, country: input.country, situation: input.situation, children: kids, parts,
  };
}

// ---------- Budget and analysis ----------

function budgetCashflow(data: any, params: URLSearchParams, now: Date) {
  const from = params.get('from') || `${monthsBack(now, 6)[0]}-01`;
  const to = params.get('to') || isoDate(now);
  const rows = cashTransactions(data, params).filter(t => t.date >= from && t.date <= to);
  const byCategory = Object.fromEntries(groupByCategory(rows).map(g => [g.category, { income: g.income, expense: g.outcome, count: g.count }]));
  const months = [...new Set(rows.map(monthOf))].sort();
  return {
    totalIncome: income(rows), totalExpense: expense(rows), net: sum(rows, t => t.amount), byCategory,
    byMonth: months.map(month => {
      const list = rows.filter(t => monthOf(t) === month);
      return { month, income: income(list), expense: expense(list) };
    }),
    from, to,
  };
}

function categoryAnalysis(data: any, params: URLSearchParams, now: Date) {
  const months = monthsBack(now, Number(params.get('months')) || 6);
  const from = `${months[0]}-01`;
  const rows = cashTransactions(data, params).filter(t => t.date >= from && t.amount < 0);
  const total = expense(rows);
  const known = rows.filter(t => t.category && t.category !== 'autre');
  const other = rows.filter(t => !t.category || t.category === 'autre');
  return {
    categories: groupByCategory(known).map(g => ({
      name: g.category, icon: g.icon, color: g.color, total: -g.outcome, count: g.count, pct: pct(g.outcome, total),
    })).sort((a, b) => a.total - b.total),
    uncategorized: { total: -expense(other), count: other.length, pct: pct(expense(other), total) },
    period: { from, to: isoDate(now) },
  };
}

function dailyCashflow(data: any, params: URLSearchParams, now: Date) {
  const month = params.get('month') || isoDate(now).slice(0, 7);
  const [y, m] = month.split('-').map(Number);
  const rows = cashTransactions(data, params).filter(t => monthOf(t) === month);
  return {
    month,
    days: Array.from({ length: new Date(y, m, 0).getDate() }, (_, i) => {
      const date = isoDate(new Date(y, m - 1, i + 1));
      const list = rows.filter(t => t.date === date);
      return { date, income: income(list), expense: -expense(list), net: sum(list, t => t.amount) };
    }),
  };
}

function analytics(data: any, params: URLSearchParams, now: Date) {
  const period = params.get('period') || isoDate(now).slice(0, 7);
  const all = cashTransactions(data, params);
  const inPeriod = (p: string) => all.filter(t => t.date.startsWith(p));
  const shift = (p: string, months: number) => {
    const [y, m] = p.split('-').map(Number);
    return m ? isoDate(new Date(y, m - 1 + months, 1)).slice(0, 7) : String(y + months / 12);
  };
  const rows = inPeriod(period);
  const totalIncome = income(rows);
  const totalExpenses = expense(rows);
  const change = (now_: number, then: number) => (then ? Math.round(((now_ - then) / then) * 100) : 0);
  const before = inPeriod(shift(period, period.length === 4 ? -12 : -1));
  const lastYear = inPeriod(shift(period, -12));
  const lastMonth = period.length === 4 ? (period === String(now.getFullYear()) ? isoDate(now).slice(0, 7) : `${period}-12`) : period;
  const accountIds = new Set(accountsIn(data, params).map((a: any) => a.id));
  return {
    totalIncome, totalExpenses,
    savingsRate: totalIncome ? Math.round(((totalIncome - totalExpenses) / totalIncome) * 100) : 0,
    topCategories: groupByCategory(rows.filter(t => t.amount < 0)).sort((a, b) => b.outcome - a.outcome).slice(0, 8)
      .map(g => ({ category: g.category, amount: g.outcome, percentage: Math.round(pct(g.outcome, totalExpenses)) })),
    recurring: data.recurring.filter((r: any) => r.cadence === 'monthly' && !r.missed && accountIds.has(r.bank_account_id)).slice(0, 10)
      .map((r: any) => ({ label: r.display_name, avgAmount: r.expected_amount, months: r.occurrences })),
    trends: Array.from({ length: 12 }, (_, i) => shift(lastMonth, i - 11))
      .map(p => ({ period: p, income: income(inPeriod(p)), expenses: expense(inPeriod(p)) })),
    mom: { income: change(totalIncome, income(before)), expenses: change(totalExpenses, expense(before)) },
    yoy: {
      income: income(lastYear), expenses: expense(lastYear),
      incomeChange: change(totalIncome, income(lastYear)), expensesChange: change(totalExpenses, expense(lastYear)),
    },
    computed_at: now.toISOString(), cached: false,
  };
}

function trends(data: any, params: URLSearchParams, now: Date) {
  const allMonths = monthsBack(now, Number(params.get('months')) || 12);
  const rows = cashTransactions(data, params).filter(t => t.amount < 0 && monthOf(t) >= allMonths[0]);
  const categories = groupByCategory(rows).sort((a, b) => b.outcome - a.outcome).slice(0, 6).map(g => {
    const amounts = allMonths.map(m => expense(g.list.filter(t => monthOf(t) === m)));
    return {
      category: g.category, totalSpend: g.outcome,
      months: allMonths.map((month, i) => {
        const avgLast3 = i >= 3 ? round2((amounts[i - 1] + amounts[i - 2] + amounts[i - 3]) / 3) : null;
        return { month, amount: amounts[i], avgLast3, changePercent: avgLast3 ? Math.round(((amounts[i] - avgLast3) / avgLast3) * 100) : null };
      }),
    };
  });
  return { categories, allMonths, scope: params.get('usage') || (params.get('company_id') ? 'professional' : 'all') };
}

function recurring(data: any, params: URLSearchParams) {
  const accounts = new Map<number, any>(accountsIn(data, params).map((a: any) => [a.id, a]));
  const assets = new Map<number, any>((data.assets || []).map((a: any) => [a.id, a]));
  const series = data.recurring.filter((r: any) => accounts.has(r.bank_account_id)).map((r: any) => {
    const account = accounts.get(r.bank_account_id);
    const cat = CATEGORY.get(r.category);
    const monthly = perMonth(r.expected_amount, r.cadence as Cadence);
    return {
      ...r, account_name: account.custom_name || account.name, usage: account.usage,
      asset_name: r.asset_id ? assets.get(r.asset_id)?.name ?? null : null,
      icon: null, color: cat?.color ?? null, monthly_amount: monthly, yearly_amount: round2(monthly * 12),
    };
  });
  const active = series.filter((r: any) => r.status !== 'ignored');
  return {
    series, count: active.length, total_monthly: sum(active, (r: any) => r.monthly_amount), total_yearly: sum(active, (r: any) => r.yearly_amount),
    fixed_count: active.filter((r: any) => !r.amount_varies).length, variable_count: active.filter((r: any) => r.amount_varies).length,
    missed_count: active.filter((r: any) => r.missed).length, scope: params.get('scope') || 'all',
  };
}

// ---------- Property ----------

interface CashflowPeriod {
  key: string;
  from: string | null;
  to: string | null;
  months: number | null;
}

function resolveCashflowPeriod(period: string | null, now: Date, allowMonth: boolean): CashflowPeriod | null {
  const raw = String(period || '12m').trim();
  if (raw === '12m') return { key: '12m', from: `${monthsBack(now, 12)[0]}-01`, to: isoDate(now), months: 12 };
  if (raw === 'ytd') return { key: 'ytd', from: `${now.getFullYear()}-01-01`, to: isoDate(now), months: now.getMonth() + 1 };
  if (raw === 'all') return { key: 'all', from: null, to: null, months: 13 + now.getMonth() };
  if (!allowMonth) return null;
  const ym = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(raw);
  if (!ym) return null;
  const y = Number(ym[1]);
  const m = Number(ym[2]);
  const lastDay = new Date(y, m, 0).getDate();
  return {
    key: `${ym[1]}-${ym[2]}`,
    from: `${ym[1]}-${ym[2]}-01`,
    to: `${ym[1]}-${ym[2]}-${String(lastDay).padStart(2, '0')}`,
    months: 1,
  };
}

function monthsForAllPeriod(rows: DemoTx[], now: Date): number {
  const dates = rows.map(t => String(t.date || '').slice(0, 10)).filter(d => /^\d{4}-\d{2}/.test(d)).sort();
  if (dates.length === 0) return 12;
  const [y, m] = dates[0].slice(0, 7).split('-').map(Number);
  if (!Number.isFinite(y) || !Number.isFinite(m)) return 12;
  return Math.max(1, (now.getFullYear() - y) * 12 + (now.getMonth() + 1 - m) + 1);
}

const inCashflowPeriod = (t: DemoTx, period: CashflowPeriod) => {
  const day = String(t.date || '').slice(0, 10);
  if (period.from && day < period.from) return false;
  if (period.to && day > period.to) return false;
  return true;
};

const linkedLoan = (data: any, asset: any) =>
  (data.loan_details || []).find((d: any) => d.bank_account_id === asset.linked_loan_account_id) ?? null;
const assetTransactions = (data: any, asset: any, period: CashflowPeriod): DemoTx[] =>
  data.transactions.filter((t: DemoTx) => t.asset_id === asset.id && inCashflowPeriod(t, period));

const LOAN_REPAYMENT_RE = /(?<![a-z0-9])(?:(?:[ée]ch[ée]ance|ech\.?)\s*(?:de\s*)?pr[eê]t|remboursement\s*(?:de\s*)?pr[eê]t|[ée]ch[ée]ance\s+cr[ée]dit)\b/i;
const isMortgageTransaction = (t: { bank_account_id?: number | string | null; category?: string | null; label?: string | null }, asset: any) =>
  (asset.linked_loan_account_id != null && Number(t.bank_account_id) === Number(asset.linked_loan_account_id))
  || t.category === 'prêt' || t.category === 'assurance emprunteur'
  || LOAN_REPAYMENT_RE.test(String(t.label || ''));

const manualMonthlyAmount = (amount: any, frequency: string) => {
  const value = Number(amount) || 0;
  if (frequency === 'yearly') return value / 12;
  if (frequency === 'one_time') return 0;
  return value;
};

function cashflowSummary(data: any, params: URLSearchParams, now: Date) {
  const period = resolveCashflowPeriod(params.get('period'), now, false);
  if (!period) return failure(400, 'invalid period');
  const rawType = params.get('asset_type') || 'real_estate';
  if (rawType !== 'real_estate' && rawType !== 'all') return failure(400, 'invalid asset_type');
  const type = rawType;
  const companyId = params.get('company_id');
  const loanAccountIds = new Set<number>((data.accounts || [])
    .filter((a: any) => a.type === 'loan')
    .map((a: any) => Number(a.id)));
  const loansByAccount = new Map<number, number>((data.loan_details || [])
    .filter((d: any) => loanAccountIds.has(Number(d.bank_account_id)))
    .map((d: any) => [Number(d.bank_account_id), Number(d.monthly_payment) || 0]));
  const build = (keep: (a: any) => boolean) => {
    const assets = (data.assets || []).filter((a: any) => keep(a) && (type === 'all' || a.type === type)
      && (!companyId || String(a.company_id ?? '') === companyId));
    const assetIds = new Set<number>(assets.map((a: any) => a.id));
    const rows = (data.transactions || []).filter((t: DemoTx) =>
      t.asset_id != null && assetIds.has(t.asset_id) && inCashflowPeriod(t, period));
    const months = period.months ?? monthsForAllPeriod(rows, now);
    const loans = expense(rows.filter((t: DemoTx) => assets.some((a: any) => a.id === t.asset_id && isMortgageTransaction(t, a))));
    const outflows = expense(rows);
    const net = sum(rows, (t: any) => t.amount);
    const value = sum(assets, (a: any) => Number(a.current_value) || Number(a.purchase_price) || 0);
    const annual = round2((net / months) * 12);
    const linkedLoanIds = new Set<number>();
    let annualizedNetSum = 0;
    let roiBasisSum = 0;
    const lines = assets.map((a: any) => {
      const assetRows = rows.filter((t: DemoTx) => t.asset_id === a.id);
      const inflow = income(assetRows);
      const loanOut = expense(assetRows.filter((t: DemoTx) => isMortgageTransaction(t, a)));
      const otherOut = round2(expense(assetRows) - loanOut);
      const assetNet = round2(inflow - loanOut - otherOut);
      if (a.type === 'real_estate') {
        const assetAnnual = round2((assetNet / months) * 12);
        annualizedNetSum += assetAnnual;
        const basis = Number(a.current_value) > 0
          ? Number(a.current_value)
          : Number(a.purchase_price) > 0
            ? Number(a.purchase_price) + Number(a.notary_fees || 0) + Number(a.travaux || 0)
            : 0;
        if (basis > 0) roiBasisSum += basis;
      }
      if (a.linked_loan_account_id != null && loansByAccount.has(Number(a.linked_loan_account_id))) {
        linkedLoanIds.add(Number(a.linked_loan_account_id));
      }
      return {
        id: a.id,
        name: a.name,
        usage_scope: (a.usage === 'professional' || a.company_id != null) ? 'professional' : 'personal',
        actual_inflows: inflow,
        loan_outflows: loanOut,
        other_outflows: otherOut,
        net_cashflow: assetNet,
      };
    });
    let monthlyMortgage = 0;
    for (const id of linkedLoanIds) monthlyMortgage += loansByAccount.get(id) || 0;
    const roiRatio = roiBasisSum > 0 ? annualizedNetSum / roiBasisSum : null;
    return {
      months,
      bucket: {
        asset_count: assets.length, total_valuation: value, actual_inflows: income(rows), loan_outflows: loans,
        other_outflows: round2(outflows - loans), total_outflows: outflows, net_cashflow: net,
        annualized_net_cashflow: annual,
        actual_roi: roiRatio != null ? round4(roiRatio) : null,
        actual_roi_pct: roiRatio != null ? round2(roiRatio * 100) : null,
        linked_mortgage_payments: {
          monthly_total: round2(monthlyMortgage), period_estimate: round2(monthlyMortgage * months),
          annualized_total: round2(monthlyMortgage * 12), loan_count: linkedLoanIds.size,
        },
        assets: lines,
      },
    };
  };
  const personal = build(a => a.usage !== 'professional' && a.company_id == null);
  const professional = build(a => a.usage === 'professional' || a.company_id != null);
  const all = build(() => true);
  return {
    period: { key: period.key, from: period.from, to: period.to, months: all.months },
    asset_type: type,
    personal: personal.bucket,
    professional: professional.bucket,
    all: all.bucket,
    months: all.months,
  };
}

function assetCashflow(data: any, asset: any, params: URLSearchParams, now: Date) {
  const period = resolveCashflowPeriod(params.get('period'), now, true);
  if (!period) return failure(400, 'invalid period');
  const rows = assetTransactions(data, asset, period);
  const months = period.months ?? monthsForAllPeriod(rows, now);
  const inflow = income(rows);
  const outflow = expense(rows);
  const net = round2(inflow - outflow);
  const scale = (n: number, by: number) => round2((n / months) * by);
  const monthlyIncome = scale(inflow, 1);
  const monthlyOutcome = scale(outflow, 1);
  const monthlyNet = round2(monthlyIncome - monthlyOutcome);
  const annualizedIncome = scale(inflow, 12);
  const annualizedOutcome = scale(outflow, 12);
  const annualizedNet = scale(net, 12);
  const acquisitionCost = Number(asset.purchase_price) > 0
    ? Number(asset.purchase_price) + Number(asset.notary_fees || 0) + Number(asset.travaux || 0)
    : 0;
  let basis: number | null = null;
  let basisSource: 'current_value' | 'acquisition_cost' | null = null;
  if (Number(asset.current_value) > 0) {
    basis = Number(asset.current_value);
    basisSource = 'current_value';
  } else if (acquisitionCost > 0) {
    basis = acquisitionCost;
    basisSource = 'acquisition_cost';
  }
  const roiApplicable = asset.type === 'real_estate' && basis != null && basis > 0;
  const roiRatio = roiApplicable && basis ? round4(annualizedNet / basis) : null;
  const roiPercent = roiRatio != null ? round2(roiRatio * 100) : null;
  const loanDetails = linkedLoan(data, asset);
  const loanAccount = asset.linked_loan_account_id != null
    ? (data.accounts || []).find((a: any) => a.id === asset.linked_loan_account_id && a.type === 'loan')
    : null;
  const mortgage = rows.filter(t => isMortgageTransaction(t, asset));
  const payouts = rows.filter(t => t.amount > 0);
  const rented = asset.property_usage === 'rented_short';
  const byCategory = groupByCategory(rows)
    .map(({ list: _list, ...g }) => g)
    .sort((a, b) => (b.income + b.outcome) - (a.income + a.outcome));
  const recById = new Map<number, any>((data.recurring || []).map((r: any) => [Number(r.id), r]));
  const accountsById = new Map<number, any>((data.accounts || []).map((a: any) => [Number(a.id), a]));
  const seriesBuckets = new Map<number, any>();
  for (const t of rows) {
    if (t.recurring_id == null) continue;
    const id = Number(t.recurring_id);
    if (!seriesBuckets.has(id)) {
      const r = recById.get(id);
      seriesBuckets.set(id, {
        recurring_id: id, display_name: r?.display_name || '—', cadence: r?.cadence || 'monthly',
        income: 0, outcome: 0, count: 0,
      });
    }
    const bucket = seriesBuckets.get(id);
    const amount = Number(t.amount) || 0;
    if (amount >= 0) bucket.income += amount;
    else bucket.outcome += Math.abs(amount);
    bucket.count += 1;
  }
  const byRecurring = [...seriesBuckets.values()]
    .map(b => ({ ...b, income: round2(b.income), outcome: round2(b.outcome), net: round2(b.income - b.outcome) }))
    .sort((a, b) => (b.income + b.outcome) - (a.income + a.outcome));
  const linkedRecurring = (data.recurring || [])
    .filter((r: any) => r.asset_id != null && Number(r.asset_id) === asset.id)
    .map((r: any) => {
      const bucket = seriesBuckets.get(Number(r.id));
      const account = accountsById.get(Number(r.bank_account_id));
      const monthlyAmount = round2(perMonth(Number(r.expected_amount) || 0, r.cadence as Cadence));
      return {
        id: r.id, display_name: r.display_name, counterparty_key: r.counterparty_key,
        account_name: account ? (account.custom_name || account.name) : null,
        cadence: r.cadence, expected_amount: r.expected_amount, amount_varies: r.amount_varies,
        monthly_amount: monthlyAmount, yearly_amount: round2(monthlyAmount * 12),
        status: r.status, user_confirmed: r.user_confirmed, usage: account?.usage ?? r.usage ?? 'personal',
        category: r.category, icon: null, color: CATEGORY.get(r.category)?.color ?? r.color ?? null,
        asset_id: r.asset_id, asset_name: asset.name,
        period_income: bucket ? round2(bucket.income) : 0,
        period_outcome: bucket ? round2(bucket.outcome) : 0,
        period_net: bucket ? round2(bucket.income - bucket.outcome) : 0,
        period_count: bucket ? bucket.count : 0,
      };
    });
  const assetCosts = asset.costs || [];
  const assetRevenues = asset.revenues || [];
  const monthlyCosts = round2(assetCosts.reduce((s: number, c: any) => s + manualMonthlyAmount(c.amount, c.frequency), 0));
  const monthlyRent = asset.property_usage === 'rented_long' && asset.monthly_rent ? Number(asset.monthly_rent) : 0;
  const monthlyRevenues = round2(monthlyRent + assetRevenues.reduce((s: number, r: any) => s + manualMonthlyAmount(r.amount, r.frequency), 0));
  let loan: any = {
    linked: false,
    included_in_actual_totals: false,
    mortgage_transaction_count: mortgage.length,
    mortgage_transactions_total: expense(mortgage),
    overlaps_linked_mortgage_transactions: mortgage.length > 0,
  };
  if (loanAccount) {
    const monthlyPayment = Number(loanDetails?.monthly_payment) || 0;
    const insurance = Number(loanDetails?.insurance_monthly) || 0;
    loan = {
      ...loan,
      linked: true,
      account_id: Number(loanAccount.id),
      name: loanAccount.name,
      balance: Math.abs(Math.min(Number(loanAccount.balance) || 0, 0)),
      interest_rate: loanDetails?.interest_rate != null ? Number(loanDetails.interest_rate) : null,
      monthly_payment: round2(monthlyPayment),
      insurance_monthly: round2(insurance),
      // Demo loan payments are already built with insurance included.
      monthly_total: round2(monthlyPayment),
      annualized_total: round2(monthlyPayment * 12),
    };
  } else if (asset.linked_loan_account_id != null) {
    loan = { ...loan, linked: true, unavailable: true, account_id: Number(asset.linked_loan_account_id), name: null };
  }
  return {
    asset: {
      id: asset.id, name: asset.name, type: asset.type,
      current_value: asset.current_value != null ? Number(asset.current_value) : null,
      purchase_price: asset.purchase_price != null ? Number(asset.purchase_price) : null,
      notary_fees: asset.notary_fees != null ? Number(asset.notary_fees) : null,
      travaux: asset.travaux != null ? Number(asset.travaux) : null,
      acquisition_cost: acquisitionCost || null,
    },
    period: { key: period.key, from: period.from, to: period.to, months },
    actual: {
      income: inflow, outcome: outflow, net_cashflow: net,
      monthly_income: monthlyIncome, monthly_outcome: monthlyOutcome, monthly_net_cashflow: monthlyNet,
      annualized_income: annualizedIncome, annualized_outcome: annualizedOutcome, annualized_net_cashflow: annualizedNet,
      transaction_count: rows.length, actual_roi: roiRatio, actual_roi_percent: roiPercent,
      by_category: byCategory, by_recurring: byRecurring,
    },
    income: inflow, outcome: outflow, net_cashflow: net, actual_income: inflow, actual_outcome: outflow,
    monthly: { income: monthlyIncome, outcome: monthlyOutcome, net_cashflow: monthlyNet },
    annualized: { income: annualizedIncome, outcome: annualizedOutcome, net_cashflow: annualizedNet },
    actual_roi: roiRatio, actual_roi_percent: roiPercent, actual_yield: roiRatio, actual_yield_percent: roiPercent,
    roi: {
      applicable: roiApplicable, basis, basis_source: basisSource,
      ratio: roiRatio, percent: roiPercent,
    },
    cost_of_ownership: {
      total_outcome: outflow, total_income: inflow, net_cost_of_ownership: round2(outflow - inflow),
      annualized_outcome: annualizedOutcome, annualized_income: annualizedIncome,
      annualized_net_cost_of_ownership: round2(annualizedOutcome - annualizedIncome),
    },
    net_cost_of_ownership: round2(outflow - inflow), total_outcome: outflow, total_income: inflow,
    booking_match: {
      matched_bookings: rented ? payouts.length : 0, total_bookings: rented ? payouts.length : 0,
      last_run_at: now.toISOString(), last_error: null, refreshing: false, stale: false,
    },
    breakdown: { by_category: byCategory, by_recurring: byRecurring },
    recurring: linkedRecurring,
    transactions: decorate(data, rows).map(t => {
      const r = t.recurring_id != null ? recById.get(Number(t.recurring_id)) : null;
      return {
        ...t,
        recurring_name: r?.display_name ?? null,
        recurring_cadence: r?.cadence ?? null,
        is_mortgage: isMortgageTransaction(t, asset),
        is_booking_payout: false,
        booking_match_count: 0,
        booking_channels: [],
      };
    }),
    manual: {
      included_in_actual_totals: false,
      costs: assetCosts.map((r: any) => ({
        id: r.id, label: r.label, amount: Number(r.amount), frequency: r.frequency, category: r.category ?? null,
      })),
      revenues: assetRevenues.map((r: any) => ({
        id: r.id, label: r.label, amount: Number(r.amount), frequency: r.frequency,
      })),
      monthly_rent: round2(monthlyRent),
      monthly_costs: monthlyCosts,
      monthly_revenues: monthlyRevenues,
      monthly_net: round2(monthlyRevenues - monthlyCosts),
      annual_costs: round2(monthlyCosts * 12),
      annual_revenues: round2(monthlyRevenues * 12),
      annual_net: round2((monthlyRevenues - monthlyCosts) * 12),
    },
    loan,
  };
}

const yearlyAmount = (row: any) => {
  const amount = Number(row.amount) || 0;
  if (row.frequency === 'monthly') return amount * 12;
  if (row.frequency === 'yearly') return amount;
  return 0; // one_time is not a recurring cost
};

const LEGACY_GUESS_SOURCES = new Set(['inferred', 'estimated']);

function arbitrage(data: any, id: number) {
  const a = (data.assets || []).find((x: any) => x.id === id && x.type === 'real_estate');
  if (!a) return failure(404, 'Property not found');
  const details = linkedLoan(data, a);
  const loanAccount = a.linked_loan_account_id != null
    ? (data.accounts || []).find((x: any) => x.id === a.linked_loan_account_id && x.type === 'loan')
    : null;
  let loan: any = null;
  if (loanAccount) {
    const balance = Math.abs(Math.min(Number(loanAccount.balance) || 0, 0));
    const payment = Number(details?.monthly_payment) || 0;
    const source = String(details?.source || '');
    const isGuessSource = LEGACY_GUESS_SOURCES.has(source);
    // sanitizeLoanRaw clears the schedule fields on legacy guessed rows.
    const duration = isGuessSource ? 0 : Number(details?.duration_months) || 0;
    const estimated = isGuessSource
      || (duration > 0 && payment > 0 && Math.abs(payment - balance / duration) < 0.5);
    loan = {
      account_id: Number(loanAccount.id), name: loanAccount.name, balance,
      rate: isGuessSource ? 0 : Number(details?.interest_rate) || 0,
      payment,
      insurance: isGuessSource ? 0 : Number(details?.insurance_monthly) || 0,
      source: source || 'manual', estimated,
      incomplete: !(balance > 0 && payment > 0) || estimated,
    };
  }
  const charges = sum(a.costs || [], yearlyAmount);
  const rentFromMonthly = a.property_usage === 'rented_long' && a.monthly_rent ? Number(a.monthly_rent) * 12 : 0;
  const rent = rentFromMonthly + sum(a.revenues || [], yearlyAmount);
  const value = Number(a.current_value) || Number(a.estimated_value) || 0;
  const estimatedValue = Number(a.estimated_value) || null;
  const warnings: string[] = [];
  if (a.linked_loan_account_id == null) warnings.push('no_loan_linked');
  else if (loan?.estimated) warnings.push('loan_estimated');
  else if (loan?.incomplete) warnings.push('loan_details_missing');
  if (a.property_usage !== 'principal' && rent === 0) warnings.push('no_rent_recorded');
  if (charges === 0) warnings.push('no_charges_recorded');
  if (value > 0 && estimatedValue && Math.abs(value - estimatedValue) / value > 0.2) warnings.push('value_far_from_estimate');
  return {
    property: {
      id: a.id, name: a.name, usage: a.property_usage || 'principal', property_type: a.property_type || null,
      surface: a.surface ? Number(a.surface) : null, value, value_source: a.current_value ? 'declared' : 'estimated',
      estimated_value: estimatedValue, purchase_price: Number(a.purchase_price) || 0,
      notary_fees: Number(a.notary_fees) || 0, works: Number(a.travaux) || 0,
      purchase_date: a.purchase_date || null, is_primary_residence: (a.property_usage || 'principal') === 'principal',
    },
    loan,
    defaults: {
      annual_rent: Math.round(rent), annual_cost: Math.round(charges),
      selling_costs: Math.round(value * 0.04),
      max_value: a.purchase_price ? Math.round(Number(a.purchase_price) * 1.3) : 0,
    },
    recorded: {
      annual_charges: Math.round(charges), annual_revenues: Math.round(rent),
      costs: (a.costs || []).map((c: any) => ({ label: c.label, amount: Number(c.amount) || 0, frequency: c.frequency })),
    },
    warnings,
  };
}

function propertiesRoi(data: any, params: URLSearchParams, now: Date) {
  const year = Number(params.get('year')) || null;
  let months = monthsBack(now, Number(params.get('months')) || 12);
  if (year) {
    const count = year === now.getFullYear() ? now.getMonth() + 1 : 12;
    months = Array.from({ length: count }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
  }
  const usage = params.get('usage');
  const companyId = params.get('company_id');
  const properties = (data.assets || [])
    .filter((a: any) => a.type === 'real_estate' && /^rented/.test(a.property_usage || '')
      && (!usage || a.usage === usage) && (!companyId || String(a.company_id ?? '') === companyId))
    .map((a: any) => {
      const rows: DemoTx[] = data.transactions.filter((t: DemoTx) => t.asset_id === a.id
        && monthOf(t) >= months[0] && monthOf(t) <= months[months.length - 1]);
      const byMonth = (f: (rows: DemoTx[]) => number) => Object.fromEntries(months.map(m => [m, f(rows.filter(t => monthOf(t) === m))]));
      const revenue = income(rows);
      const costs = expense(rows);
      const days = months.reduce((s, m) => { const [y, mo] = m.split('-').map(Number); return s + new Date(y, mo, 0).getDate(); }, 0);
      const nights = a.property_usage === 'rented_short' ? Math.min(days, Math.round(revenue / NIGHT_PRICE)) : days;
      return {
        id: a.id, asset_id: a.id, name: a.name, revenue, costs, net: round2(revenue - costs),
        monthlyRevenue: round2(revenue / months.length), monthlyCosts: round2(costs / months.length), monthlyNet: round2((revenue - costs) / months.length),
        occupancyRate: Math.round((nights / Math.max(1, days)) * 100), nights,
        bookings: a.property_usage === 'rented_short' ? Math.round(nights / 3) : 1,
        revenueByMonth: byMonth(income), costsByMonth: byMonth(expense),
        costsBreakdown: groupByCategory(rows.filter(t => t.amount < 0)).sort((x, y) => y.outcome - x.outcome)
          .map(g => ({ category: g.category === 'prêt' ? 'Prêt immobilier' : g.category, amount: g.outcome, items: g.list.map(t => ({ label: t.label, amount: -t.amount, date: t.date })) })),
      };
    });
  const totalRevenue = sum(properties, (p: any) => p.revenue);
  const totalCosts = sum(properties, (p: any) => p.costs);
  return {
    properties, summary: { totalRevenue, totalCosts, totalNet: round2(totalRevenue - totalCosts), propertyCount: properties.length },
    period: { from: `${months[0]}-01`, to: year && year < now.getFullYear() ? `${year}-12-31` : isoDate(now), months: months.length },
  };
}

function passiveIncome(data: any, params: URLSearchParams, now: Date) {
  const year = Number(params.get('year')) || now.getFullYear();
  const ids = new Set(accountsIn(data, params).map((a: any) => a.id));
  const kindOf = (t: DemoTx) => {
    if (t.amount <= 0 || !ids.has(t.bank_account_id)) return null;
    if (['loyer', 'location courte durée'].includes(t.category)) return 'rental';
    if (/^DIVIDENDE/.test(t.label)) return 'dividend';
    return /^INTERETS/.test(t.label) ? 'interest' : null;
  };
  // This year means the last twelve months, so that early January is not empty.
  const from = year === now.getFullYear() ? `${monthsBack(now, 13)[0]}-32` : `${year}-01-01`;
  const to = year === now.getFullYear() ? isoDate(now) : `${year}-12-31`;
  const rows = (data.transactions as DemoTx[]).filter(t => t.date >= from && t.date <= to && kindOf(t));
  const months = 12;
  const total = income(rows);
  const labels: Record<string, string> = { rental: 'Revenus locatifs', dividend: 'Dividendes', interest: 'Intérêts' };
  const source = (t: DemoTx) => (kindOf(t) === 'rental'
    ? data.assets.find((a: any) => a.id === t.asset_id)?.name ?? 'Loyer'
    : t.label.toLowerCase().replace(/^./, c => c.toUpperCase()));
  const invested = sum(data.assets.filter((a: any) => /^rented/.test(a.property_usage || '') && a.usage === 'personal'), (a: any) => a.current_value || 0)
    + sum(data.investments.filter((i: any) => i.currency === 'EUR' && ids.has(i.bank_account_id)), (i: any) => i.valuation || 0);
  const soon = (days: number) => isoDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() + days));
  const yearly = round2((total / months) * 12);
  return {
    monthly: round2(total / months), yearly, yield_pct: invested ? round2((yearly / invested) * 100) : 0,
    upcoming: [
      { source: 'Studio Paris 11e', type: 'rental', amount: 720, date: soon(6) },
      { source: 'Dividende Air Liquide', type: 'dividend', amount: 42.3, date: soon(24) },
      { source: 'Livret A', type: 'interest', amount: 390, date: soon(33) },
    ],
    received: rows.slice(0, 12).map(t => ({ source: source(t), type: kindOf(t), amount: t.amount, date: t.date })),
    by_source: Object.keys(labels).map(type => {
      const list = rows.filter(t => kindOf(t) === type);
      return { type, label: labels[type], monthly: round2(income(list) / months), pct: pct(income(list), total) };
    }).filter(s => s.monthly > 0),
  };
}

// ---------- Year-end pages ----------

function yearRows(data: any, params: URLSearchParams, year: number) {
  return cashTransactions(data, params).filter(t => t.date.startsWith(String(year)));
}
const monthlyBreakdown = (rows: DemoTx[], year: number) => Array.from({ length: 12 }, (_, i) => {
  const list = rows.filter(t => monthOf(t) === `${year}-${String(i + 1).padStart(2, '0')}`);
  return { month: i + 1, income: income(list), expenses: expense(list) };
});

function bilanPro(data: any, year: number) {
  const companies = data.companies.map((c: any) => {
    const rows = yearRows(data, new URLSearchParams({ company_id: String(c.id) }), year);
    return { company_id: c.id, name: c.name, ca: income(rows), charges: expense(rows), resultat: round2(income(rows) - expense(rows)) };
  });
  return {
    year, companies,
    total: { ca: sum(companies, (c: any) => c.ca), charges: sum(companies, (c: any) => c.charges), resultat: sum(companies, (c: any) => c.resultat) },
    monthly_breakdown: monthlyBreakdown(yearRows(data, new URLSearchParams({ usage: 'professional' }), year), year),
  };
}

const euroBalance = (a: any) => round2(a.balance_native ?? Number(a.balance || 0) * (CRYPTO_EUR[a.currency] ?? 1));

function bilan(data: any, params: URLSearchParams, year: number) {
  const rows = yearRows(data, params, year);
  const companyId = params.get('company_id');
  const accounts = accountsIn(data, params).filter((a: any) => !a.hidden);
  const usage = params.get('usage');
  const assets = (data.assets || []).filter((a: any) => (!usage || a.usage === usage) && (!companyId || String(a.company_id ?? '') === companyId));
  const actif = [
    ...assets.map((a: any) => ({ name: a.name, type: a.type, balance: a.current_value || 0 })),
    ...accounts.filter((a: any) => a.type !== 'loan').map((a: any) => ({ name: a.custom_name || a.name, type: a.type, balance: euroBalance(a) })),
  ].sort((a, b) => b.balance - a.balance);
  const passif = accounts.filter((a: any) => a.type === 'loan').map((a: any) => ({ name: a.custom_name || a.name, type: 'loan', balance: Math.abs(a.balance) }));
  const totalActif = sum(actif, i => i.balance);
  const totalPassif = sum(passif, (i: any) => i.balance);
  const turnover = income(rows);
  const taxed = params.get('company_id') === '2';
  const accountIds = new Set(accounts.map((a: any) => a.id));
  const ids = new Set(rows.filter(t => t.amount < 0 && accountIds.has(t.bank_account_id)).map(t => t.id));
  const invoices = data.invoices.filter((i: any) => ids.has(i.transaction_id));
  const deductible = sum(invoices, (i: any) => i.tva_amount);
  const collected = taxed ? round2(turnover / 6) : 0;
  return {
    year,
    compte_de_resultat: {
      chiffre_affaires: turnover,
      charges: {
        total: expense(rows),
        details: groupByCategory(rows.filter(t => t.amount < 0)).map(g => ({ category: g.category, total: g.outcome, count: g.count })).sort((a, b) => b.total - a.total),
      },
      resultat_net: round2(turnover - expense(rows)),
    },
    tva: {
      collectee: collected, deductible: taxed ? deductible : 0, nette: taxed ? round2(collected - deductible) : 0,
      from_invoices: taxed && deductible ? { tva: deductible, ht: sum(invoices, (i: any) => i.amount_ht) } : null,
    },
    bilan: { actif: { items: actif, total: totalActif }, passif: { items: passif, total: totalPassif }, capitaux_propres: round2(totalActif - totalPassif) },
    monthly_breakdown: monthlyBreakdown(rows, year),
    justificatifs: { total: ids.size, matched: invoices.length, match_rate: ids.size ? Math.round((invoices.length / ids.size) * 100) : null },
  };
}

// ---------- Ranking ----------

const BENCHMARKS: Record<string, Record<'net_worth' | 'income' | 'savings_rate', number[]>> = {
  // p10, p25, p50, p75, p90, p95, p99
  FR: { net_worth: [2500, 32000, 133000, 298000, 619000, 1050000, 3250000], income: [10500, 17200, 26400, 41300, 65000, 88000, 200000], savings_rate: [-8, 2, 13, 28, 42, 52, 68] },
  world: { net_worth: [100, 1000, 8600, 60000, 160000, 420000, 1100000], income: [700, 1800, 6500, 19000, 42000, 62000, 150000], savings_rate: [-10, 0, 10, 24, 38, 50, 66] },
};
const LEVELS = [10, 25, 50, 75, 90, 95, 99];

function ranking(data: any, params: URLSearchParams, now: Date, netWorth: number) {
  const scope = params.get('scope') || 'world';
  const year = now.getFullYear();
  const rows = yearRows(data, new URLSearchParams({ usage: 'personal' }), year - 1);
  const earned = income(rows);
  const user = {
    net_worth: Math.round(netWorth),
    income: data.income.find((e: any) => e.year === year)?.net_annual ?? Math.round(earned),
    savings_rate: earned ? Math.round(((earned - expense(rows)) / earned) * 100) : 0,
  };
  const levels = BENCHMARKS[scope === 'world' ? 'world' : 'FR'];
  const rank = (value: number, steps: number[]) => {
    if (value < steps[0]) return LEVELS[0];
    const i = steps.findIndex((s, n) => value >= s && value < (steps[n + 1] ?? Infinity));
    return i >= steps.length - 1 ? 99 : Math.round(LEVELS[i] + ((value - steps[i]) / (steps[i + 1] - steps[i])) * (LEVELS[i + 1] - LEVELS[i]));
  };
  const keys = ['net_worth', 'income', 'savings_rate'] as const;
  const each = <T,>(f: (key: typeof keys[number]) => T) => Object.fromEntries(keys.map(k => [k, f(k)]));
  return {
    user, percentiles: each(k => rank(user[k], levels[k])),
    ...(scope === 'konto' ? {} : { refs: each(k => ({ min: levels[k][0], p25: levels[k][1], median: levels[k][2], p75: levels[k][3], max: levels[k][6] })) }),
    scope, user_country: params.get('country') || 'FR', available: true,
  };
}

// ---------- Invoices, Drive, payslips ----------

function invoiceRoutes(route: string, method: string, params: URLSearchParams, input: any, body: any, data: any, now: Date) {
  const companyId = params.get('company_id');
  const year = params.get('year');
  const spending = () => cashTransactions(data, params).filter(t => t.amount < 0
    && (companyId || t.bank_account_id === 14 || t.bank_account_id === 17) && (!year || t.date.startsWith(year)));
  const byTransaction = () => new Map<number, any>(data.invoices.filter((i: any) => i.transaction_id).map((i: any) => [i.transaction_id, i]));

  if (route === '/invoices/transactions') {
    const invoices = byTransaction();
    const matched = params.get('matched');
    return decorate(data, spending()).map(t => {
      const i = invoices.get(t.id);
      return {
        id: t.id, label: t.label, amount: t.amount, date: t.date, category: t.category, invoice_id: i?.id ?? null, filename: i?.filename ?? null,
        drive_file_id: i?.drive_file_id ?? null, vendor: i?.vendor ?? null, amount_ht: i?.amount_ht ?? null,
      };
    }).filter(t => matched == null || (matched === 'true') === !!t.invoice_id);
  }
  if (route === '/invoices/stats') {
    const rows = spending();
    const invoices = byTransaction();
    const matched = rows.filter(t => invoices.has(t.id)).length;
    return { total: rows.length, matched, unmatched: rows.length - matched, match_rate: Math.round(pct(matched, rows.length)) };
  }
  if (route === '/invoices/files' || (route === '/invoices' && method === 'GET')) {
    return data.invoices.filter((i: any) => !companyId || String(i.company_id) === companyId);
  }
  if (route === '/invoices/scan' && method === 'POST') return { scan_id: 1 };
  if (/^\/invoices\/scan\/\w+$/.test(route)) {
    return { status: 'done', total: data.invoices.length, processed: data.invoices.length, scanned: 0, matched: 0, errors: [] };
  }
  // A transaction has one invoice at most.
  const detach = (transactionId: number) => {
    for (const i of data.invoices) if (i.transaction_id === transactionId) i.transaction_id = null;
  };
  if (route === '/invoices/link') {
    const invoice = data.invoices.find((i: any) => i.id === Number(input.invoice_id));
    if (!invoice) return failure(404, 'Invoice not found');
    detach(Number(input.transaction_id));
    invoice.transaction_id = Number(input.transaction_id);
    return { ok: true };
  }
  if (route === '/invoices/upload') {
    const file = form(body, 'file') as File | null;
    const transaction = data.transactions.find((t: DemoTx) => t.id === Number(form(body, 'transaction_id')));
    const ht = transaction ? round2(Math.abs(transaction.amount) / 1.2) : null;
    const invoice = {
      id: nextId(data.invoices), company_id: Number(form(body, 'company_id')) || null, filename: file?.name || 'facture.pdf', drive_file_id: null,
      vendor: transaction?.label ?? null, amount_ht: ht, tva_amount: ht ? round2(ht * 0.2) : null, tva_rate: 20,
      date: transaction?.date ?? isoDate(now), transaction_id: transaction?.id ?? null,
    };
    if (transaction) detach(transaction.id);
    data.invoices.push(invoice);
    return invoice;
  }
  const unmatch = route.match(/^\/invoices\/(\d+)\/unmatch$/);
  if (unmatch) {
    const invoice = data.invoices.find((i: any) => i.id === Number(unmatch[1]));
    if (invoice) invoice.transaction_id = null;
    return { ok: true };
  }
  return NOT_HANDLED;
}

const FOLDERS: Record<string, { id: string; name: string }[]> = {
  root: [{ id: 'demo-root', name: 'Konto' }],
  'demo-root': [
    { id: 'demo-payslips', name: 'Bulletins de paie' }, { id: 'demo-sci', name: 'Factures SCI Les Tilleuls' }, { id: 'demo-tech', name: 'Factures TechVision' },
  ],
};

function driveRoutes(route: string, method: string, params: URLSearchParams, input: any, data: any) {
  // Every company uses the main Drive unless it was disconnected there.
  const companyId = Number(params.get('company_id') || input.company_id) || null;
  const without: number[] = (data.drive_off ??= []);
  if (route === '/drive/status') return companyId && without.includes(companyId) ? { connected: false } : data.drive;
  if (route === '/drive/health') return { connected: !!data.drive.connected, needs_reconnect: false };
  if (route === '/drive/folders') return { folders: FOLDERS[params.get('parent_id') || params.get('parentId') || 'root'] ?? [] };
  if (route === '/drive/folder-mapping') {
    const purpose = params.get('purpose') || input.purpose || 'default';
    if (method === 'DELETE') { delete data.drive_mappings[purpose]; return { ok: true }; }
    if (method !== 'GET') {
      data.drive_mappings[purpose] = { folder_id: input.folder_id, folder_path: input.folder_path ?? null };
      return { ok: true, mapping: data.drive_mappings[purpose] };
    }
    return { mapping: data.drive_mappings[purpose] ?? null };
  }
  if (route === '/drive/folder') {
    data.drive = { ...data.drive, folder_id: input.folder_id ?? null, folder_path: input.folder_name ?? input.folder_path ?? null };
    return { ok: true };
  }
  if (route === '/drive/connect') {
    data.drive_off = without.filter(id => id !== companyId);
    data.drive = { connected: true, folder_id: 'demo-root', folder_path: 'Konto/Demo' };
    // The page follows this link after Google's own screen; the demo comes straight back.
    return { ...data.drive, url: input.return_to || '/konto/settings' };
  }
  if (route === '/drive/disconnect') {
    if (companyId) without.push(companyId);
    else data.drive = { connected: false };
    return { ok: true };
  }
  return NOT_HANDLED;
}

function incomeRoutes(route: string, method: string, params: URLSearchParams, input: any, body: any, data: any, now: Date) {
  const companyName = (id: any) => data.companies.find((c: any) => c.id === Number(id))?.name ?? null;
  if (route === '/income' && method === 'GET') return { entries: [...data.income].sort((a: any, b: any) => b.year - a.year) };
  if (route === '/income' && method === 'POST') {
    if (!input.year || !input.employer || !input.gross_annual) return failure(400, 'Missing required fields');
    const entry = { ...input, id: nextId(data.income), company_name: companyName(input.company_id) };
    data.income.push(entry);
    return entry;
  }
  if (route === '/income/parse-swiss') return failure(501, 'Not available in the demo');
  const entry = route.match(/^\/income\/(\d+)$/);
  if (entry && method === 'PUT') {
    data.income = data.income.map((e: any) => (e.id === Number(entry[1]) ? { ...e, ...input, id: e.id, company_name: companyName(input.company_id) } : e));
    return { success: true };
  }
  if (entry && method === 'DELETE') {
    data.income = data.income.filter((e: any) => e.id !== Number(entry[1]));
    return { success: true };
  }

  const ofYear = (year: any) => data.payslips.filter((p: any) => !year || p.year === Number(year)).sort((a: any, b: any) => a.month - b.month);
  if (route === '/payslips' && method === 'GET') return { payslips: ofYear(params.get('year')) };
  if (route === '/payslips/scan') return { payslips: ofYear(input.year) };
  if (route === '/payslips/upload') {
    const file = form(body, 'file') as File | null;
    const year = Number(form(body, 'year')) || now.getFullYear();
    const month = Number(form(body, 'month')) || now.getMonth() + 1;
    const latest = data.payslips[data.payslips.length - 1];
    const payslip = {
      id: nextId(data.payslips), year, month, drive_file_id: null, filename: file?.name || `bulletin-${year}-${month}.pdf`,
      gross: latest?.gross ?? 5000, net: latest?.net ?? 3833.33, employer: latest?.employer ?? null, status: 'extracted',
    };
    data.payslips = [...data.payslips.filter((p: any) => p.year !== year || p.month !== month), payslip];
    return { payslip };
  }
  const payslip = route.match(/^\/payslips\/(\d+)$/);
  if (payslip && method === 'DELETE') {
    data.payslips = data.payslips.filter((p: any) => p.id !== Number(payslip[1]));
    return { ok: true };
  }
  if (payslip) {
    const row = data.payslips.find((p: any) => p.id === Number(payslip[1]));
    if (!row) return failure(404, 'Payslip not found');
    Object.assign(row, input);
    return { payslip: row };
  }
  return NOT_HANDLED;
}

function salaryBenchmarks(now: Date) {
  // Gross salary by percentile this year; earlier years are scaled back 2.5 % a year.
  const latest: Record<string, number[]> = { FR: [26000, 36000, 48000, 65000, 88000, 115000], CH: [66000, 83000, 104000, 132000, 171000, 214000] };
  const out: Record<string, Record<number, { p: number; gross: number }[]>> = {};
  for (const country of Object.keys(latest)) {
    out[country] = {};
    for (let back = 0; back <= 6; back++) {
      out[country][now.getFullYear() - back] = [10, 25, 50, 75, 90, 95].map((p, i) =>
        ({ p, gross: Math.round((latest[country][i] * Math.pow(0.975, back)) / 100) * 100 }));
    }
  }
  return out;
}

// ---------- Companies, settings, report ----------

function companyRoutes(route: string, method: string, input: any, data: any) {
  if (route === '/companies' && method === 'POST') {
    const company = { id: nextId(data.companies), user_id: 1, created_at: new Date().toISOString(), ...input };
    data.companies.push(company);
    return company;
  }
  const match = route.match(/^\/companies\/(\d+)(\/unlink-all)?$/);
  if (!match) return NOT_HANDLED;
  const id = Number(match[1]);
  const company = data.companies.find((c: any) => c.id === id);
  if (!company) return failure(404, 'Company not found');
  const unlink = () => {
    for (const row of [...data.accounts, ...data.assets]) if (row.company_id === id) row.company_id = null;
  };
  if (match[2]) { unlink(); return { ok: true }; }
  if (method === 'PATCH') return Object.assign(company, input);
  if (method === 'DELETE') {
    unlink();
    data.companies = data.companies.filter((c: any) => c.id !== id);
    return { ok: true };
  }
  return NOT_HANDLED;
}

function settingsRoutes(route: string, method: string, input: any, data: any) {
  if (route === '/settings/integrations') {
    if (method !== 'GET') { data.integrations.smoobu_api_key = input.smoobu_api_key ? '••••••••' : null; return { ok: true }; }
    return data.integrations;
  }
  // Not a working key: the demo has no API to call. Deterministic so a reload
  // shows the same prefix.
  const fakeKey = () => {
    data.api_keys_sequence = Number(data.api_keys_sequence || 0) + 1;
    return `demo_${data.api_keys_sequence.toString(36).padStart(8, '0')}`;
  };
  if (route === '/settings/api-keys' && method === 'GET') return data.api_keys;
  if (route === '/settings/api-keys' && method === 'POST') {
    const key = fakeKey();
    const row = { id: nextId(data.api_keys), name: input.name || 'Demo', key_prefix: key.slice(0, 9), scope: input.scope || 'personal', created_at: new Date().toISOString(), last_used_at: null, active: 1 };
    data.api_keys.push(row);
    return { ...row, key };
  }
  const match = route.match(/^\/settings\/api-keys\/(\d+)(\/renew)?$/);
  if (!match) return NOT_HANDLED;
  const row = data.api_keys.find((k: any) => k.id === Number(match[1]));
  if (match[2] && row) {
    const key = fakeKey();
    Object.assign(row, { key_prefix: key.slice(0, 9), created_at: new Date().toISOString(), last_used_at: null });
    return { ...row, key };
  }
  if (method === 'DELETE') data.api_keys = data.api_keys.filter((k: any) => k !== row);
  return { ok: true };
}

/** Same rule as the backend: a row with the same date and amount is already there. */
function importCsv(data: any, input: any, now: Date) {
  const accountId = Number(input.account_id);
  if (!accountId || !Array.isArray(input.rows)) return failure(400, 'Missing account_id or rows');
  if (!data.accounts.some((a: any) => a.id === accountId)) return failure(404, 'Account not found');
  const key = (date: string, amount: number) => `${date}|${round2(amount)}`;
  const known = new Set(data.transactions.filter((t: DemoTx) => t.bank_account_id === accountId).map((t: DemoTx) => key(t.date, t.amount)));
  const batch_id = `import_${now.getTime()}`;
  let imported = 0;
  for (const row of input.rows) {
    const amount = round2(Number(row.amount));
    if (known.has(key(row.date, amount))) continue;
    known.add(key(row.date, amount));
    data.transactions.push({
      id: nextId(data.transactions), bank_account_id: accountId, date: row.date, amount, label: row.label || '', category: 'autre',
      batch_id, imported_at: now.toISOString(),
    });
    imported++;
  }
  data.transactions.sort((a: DemoTx, b: DemoTx) => b.date.localeCompare(a.date));
  return { imported, skipped: input.rows.length - imported, total: input.rows.length, batch_id };
}

function csvBatches(data: any, accountId: number) {
  const batches = new Map<string, any>();
  for (const t of data.transactions) {
    if (t.bank_account_id !== accountId || !t.batch_id) continue;
    const b = batches.get(t.batch_id) ?? { batch_id: t.batch_id, from_date: t.date, to_date: t.date, count: 0, imported_at: t.imported_at };
    b.count++;
    if (t.date < b.from_date) b.from_date = t.date;
    if (t.date > b.to_date) b.to_date = t.date;
    batches.set(t.batch_id, b);
  }
  return [...batches.values()].sort((a, b) => b.imported_at.localeCompare(a.imported_at));
}

function patrimoineReport(data: any, params: URLSearchParams, now: Date) {
  const categories = new Set((params.get('categories') || 'bank,immobilier,crypto,stocks').split(','));
  const scopes = new Set((params.get('scopes') || 'personal,pro').split(',').filter(Boolean));
  const inScope = (row: any) => scopes.has(`company_${row.company_id}`) || scopes.has(row.usage === 'professional' ? 'pro' : 'personal');
  const accounts = data.accounts.filter((a: any) => !a.hidden && inScope(a));
  const crypto = (a: any) => a.subtype === 'crypto';
  const item = (a: any) => ({ name: a.custom_name || a.name, value: euroBalance(a) });
  const sections = [
    ['bank', 'Comptes bancaires', accounts.filter((a: any) => ['checking', 'savings'].includes(a.type)).map(item)],
    ['immobilier', 'Immobilier', data.assets.filter((a: any) => a.type === 'real_estate' && inScope(a)).map((a: any) => ({ name: a.name, value: a.current_value || 0 }))],
    ['crypto', 'Crypto', accounts.filter(crypto).map(item)],
    ['stocks', 'Actions & Fonds', accounts.filter((a: any) => a.type === 'investment' && !crypto(a)).map(item)],
  ].filter(([key, , items]) => categories.has(key as string) && items.length)
    .map(([, title, items]) => ({ title: title as string, items: items as any[], total: sum(items as any[], i => i.value) }));
  const report = {
    sections, grandTotal: sum(sections, s => s.total), generatedAt: now.toISOString(), createdAt: now.toISOString(),
    id: (data.last_report?.id ?? 0) + 1,
  };
  data.last_report = report;
  return { ...report, report_id: report.id };
}

const escapeHtml = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
function reportHtml(report: any) {
  const euros = (n: number) => `${Math.round(n).toLocaleString('fr-FR')} €`;
  const body = report.sections.map((s: any) => `<h2>${escapeHtml(s.title)}</h2><table>${s.items.map((i: any) =>
    `<tr><td>${escapeHtml(i.name)}</td><td>${euros(i.value)}</td></tr>`).join('')}<tr><th>Total</th><th>${euros(s.total)}</th></tr></table>`).join('');
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Rapport de patrimoine</title><style>body{font-family:sans-serif;max-width:720px;margin:40px auto;padding:0 16px}table{width:100%}td:last-child,th:last-child{text-align:right}th{text-align:left}</style></head><body><h1>Rapport de patrimoine</h1>${body}<h2>Total : ${euros(report.grandTotal)}</h2></body></html>`;
}

// ---------- Tags ----------

/** Same outcome as `saveTags` in the backend, on the demo's own rows. */
function saveDemoTags(data: any, row: DemoTx, names: string[], asked: TagScope): Tag[] {
  const scope = tagMatchKey(row.label) ? asked : 'one';
  const setLink = (t: DemoTx, tagId: number, state: number | null) => {
    const others = (t.tag_links || '').split(',').filter(link => link && Number(link.split(':')[0]) !== tagId);
    t.tag_links = [...others, ...(state === null ? [] : [`${tagId}:${state}`])].join(',');
  };
  const setTag = (tagId: number, on: boolean) => {
    if (scope === 'one') return setLink(row, tagId, on ? 1 : 0);
    data.tag_rules = changeRules(data.tag_rules, tagId, on, scope, row);
    const reach = { match_key: tagMatchKey(row.label), direction: directionOf(row.amount), amount: scope === 'same_amount' ? row.amount : null };
    for (const t of data.transactions) if (t.tag_links && ruleMatches(reach, t)) setLink(t, tagId, null);
  };
  const current = makeTagResolver(data.tags, data.tag_rules)(row);
  const wanted = new Set<Tag>();
  for (const name of names) {
    let tag = data.tags.find((known: Tag) => sameTagName(known.name, name));
    if (!tag) data.tags.push(tag = { id: nextId(data.tags), name });
    wanted.add(tag);
  }
  const { on, off } = tagChanges(current, [...wanted], scope);
  for (const tag of on) setTag(tag.id, true);
  for (const tag of off) setTag(tag.id, false);
  return [...wanted];
}

function tagRoutes(route: string, method: string, input: any, data: any) {
  data.tags ??= [];
  data.tag_rules ??= [];
  if (route === '/tags' && method === 'GET') return { tags: sortedTags(data) };
  const ofTransaction = route.match(/^\/transactions\/(\d+)\/tags$/);
  if (ofTransaction && method === 'PATCH') {
    const row = data.transactions.find((t: DemoTx) => t.id === Number(ofTransaction[1]));
    return row ? { tags: saveDemoTags(data, row, input.tags.map(cleanTagName), input.scope ?? 'one') } : failure(404, 'Not found');
  }
  const one = route.match(/^\/tags\/(\d+)$/);
  if (!one) return NOT_HANDLED;
  const tag = data.tags.find((t: Tag) => t.id === Number(one[1]));
  if (!tag) return failure(404, 'Not found');
  if (method === 'PATCH') {
    const name = cleanTagName(input.name);
    if (data.tags.some((t: Tag) => t !== tag && sameTagName(t.name, name))) return failure(409, 'name already used');
    tag.name = name;
    return { tag };
  }
  if (method !== 'DELETE') return NOT_HANDLED;
  data.tags = data.tags.filter((t: Tag) => t !== tag);
  data.tag_rules = data.tag_rules.filter((r: any) => r.tag_id !== tag.id);
  // Ids are reused here, so a leftover link would come back with the next tag.
  for (const t of data.transactions) {
    if (t.tag_links) t.tag_links = t.tag_links.split(',').filter((link: string) => Number(link.split(':')[0]) !== tag.id).join(',');
  }
  return { ok: true };
}

// ---------- Transactions ----------

function transactionRoutes(route: string, method: string, params: URLSearchParams, input: any, data: any) {
  const match = route.match(/^\/transactions\/(\d+)\/category$/);
  if (match && method === 'PATCH') {
    const target = data.transactions.find((t: DemoTx) => t.id === Number(match[1]));
    if (!target) return failure(404, 'Transaction not found');
    const same = input.apply_to_counterparty ? data.transactions.filter((t: DemoTx) => t.label === target.label) : [target];
    for (const t of same) {
      if (input.category !== undefined) t.category = input.category;
      if (input.asset_id !== undefined) t.asset_id = input.asset_id ?? undefined;
    }
    return { transaction: decorate(data, [target])[0], updated: same.length };
  }
  if (!['/transactions', '/transactions/categories', '/transactions/tags'].includes(route) || method !== 'GET') return NOT_HANDLED;
  const accounts = new Set(accountsIn(data, params).map((a: any) => a.id));
  const [accountId, search, year, month, category, assetId] = ['account_id', 'search', 'year', 'month', 'category', 'asset_id'].map(k => params.get(k));
  const direction = params.get('direction');
  const onTag = tagMatcher(route === '/transactions/tags' ? null : params.get('tag'));
  if (!onTag) return failure(400, 'invalid tag');
  const tagsOf = makeTagResolver(data.tags || [], data.tag_rules || []);
  const matches = (t: any, period: { year: string | null; month: string | null }) =>
    (accountId ? t.bank_account_id === Number(accountId) : accounts.has(t.bank_account_id))
    && (!search || t.label.toLowerCase().includes(search.toLowerCase()))
    && (!period.year || t.date.startsWith(period.year))
    && (!period.month || t.date.slice(5, 7) === period.month.slice(-2).padStart(2, '0'))
    && (!assetId || String(t.asset_id ?? '') === assetId)
    && onTag({ tags: tagsOf(t) });
  // Same rules as the backend: no transfers between own accounts, day-to-day accounts only unless one is picked.
  const own = direction || route !== '/transactions' ? ownTransferIds(data.transactions, data.accounts) : new Set<number>();
  const cash = new Set(data.accounts.filter(isCountedAccount).map((a: any) => a.id));
  const counted = (t: DemoTx) => !!accountId || cash.has(t.bank_account_id);
  if (route === '/transactions/categories') {
    const inPeriod = (period: { year: string | null; month: string | null }) =>
      decorate(data, data.transactions.filter((t: DemoTx) => matches(t, period) && counted(t))) as any[];
    return summarizeCategories(inPeriod({ year, month }), year && month ? inPeriod(previousMonth(year, month)) : null, own,
      (amount, currency) => euroBalance({ balance: amount, currency }));
  }
  if (route === '/transactions/tags') {
    const rows = data.transactions.filter((t: DemoTx) => matches(t, { year, month }) && counted(t) && (!category || t.category === category));
    return summarizeTags(decorate(data, rows), sortedTags(data), own, (amount, currency) => euroBalance({ balance: amount, currency }));
  }
  const rows = data.transactions.filter((t: DemoTx) => matches(t, { year, month })
    && (!category || t.category === category)
    && (!direction || ((direction === 'debit' ? t.amount < 0 : direction === 'credit' ? t.amount > 0 : t.amount !== 0) && !own.has(t.id) && counted(t))));
  const years = [...new Set(data.transactions.map((t: DemoTx) => t.date.slice(0, 4)))].sort().reverse();
  const offset = Number(params.get('offset')) || 0;
  const limit = Number(params.get('limit')) || 25;
  return { transactions: decorate(data, rows.slice(offset, offset + limit)), total: rows.length, limit, offset, years };
}

// ---------- Entry point ----------

/** Net worth in euros, crypto converted. */
export function demoTotals(data: any, params: URLSearchParams) {
  const accounts = accountsIn(data, params).filter((a: any) => !a.hidden);
  const usage = params.get('usage');
  const companyId = params.get('company_id');
  const assets = (data.assets || []).filter((a: any) =>
    (!usage || (a.usage || 'personal') === usage) && (!companyId || String(a.company_id ?? '') === companyId));
  return { accounts, assets };
}

export { euroBalance };

function retirementRoutes(route: string, method: string, data: any): any {
  if (route === '/retirement/documents' && method === 'GET') return { documents: data.pension_documents ?? [] };
  if (route === '/retirement/documents' && method === 'POST') return failure(501, 'Not available in the demo');
  const one = route.match(/^\/retirement\/documents\/(\d+)(\/pages)?$/);
  if (one?.[2] && method === 'GET') return { pages: [] };
  if (one && !one[2] && method === 'DELETE') {
    data.pension_documents = (data.pension_documents ?? []).filter((d: any) => d.id !== Number(one[1]));
    return { ok: true };
  }
}

/** Answers a demo request, or returns undefined when sandbox.ts handles the route itself. */
export function routeDemoRequest(route: string, query: string, method: string, input: any, body: any, data: any, now = new Date()): any {
  const params = new URLSearchParams(query);
  const get = method === 'GET';

  if (route.startsWith('/fiscal')) return fiscalRoutes(route, method, params, input, body, data, now);
  if (route.startsWith('/tags') || /^\/transactions\/\d+\/tags$/.test(route)) return tagRoutes(route, method, input, data);
  if (route.startsWith('/transactions')) return transactionRoutes(route, method, params, input, data);
  if (route.startsWith('/invoices')) return invoiceRoutes(route, method, params, input, body, data, now);
  if (route.startsWith('/drive/')) return driveRoutes(route, method, params, input, data);
  if (route.startsWith('/income') || route.startsWith('/payslips')) return incomeRoutes(route, method, params, input, body, data, now);
  if (route.startsWith('/retirement/')) return retirementRoutes(route, method, data);
  if (route.startsWith('/companies')) return companyRoutes(route, method, input, data);
  if (route.startsWith('/calendar')) return demoCalendarRoute(route, params, method, input, data, now);
  if (route.startsWith('/settings/')) return settingsRoutes(route, method, input, data);

  if (route === '/tax/estimate') return estimateTax(input);
  if (route === '/borrowing-capacity') {
    const max = (Number(input.net_monthly) || 0) * 0.33;
    const available = Math.max(0, max - (Number(input.existing_payments) || 0));
    const rate = Number(input.rate) || 3.35;
    const years = Number(input.duration_years) || 20;
    const perEuro = loanPayment(100000, rate, years * 12) / 100000;
    return {
      net_monthly: Number(input.net_monthly) || 0, max_payment: Math.round(max), available_payment: Math.round(available),
      max_loan: Math.round(available / perEuro), rate, duration_years: years,
    };
  }
  if (route === '/rates/current') {
    const updated_at = isoDate(new Date(now.getFullYear(), now.getMonth(), 1));
    return {
      rates: [[7, 2.8, 3.05], [10, 2.85, 3.1], [15, 2.95, 3.2], [20, 3.05, 3.35], [25, 3.15, 3.45], [30, 3.3, 3.6]]
        .map(([duration, best_rate, avg_rate]) => ({ duration, best_rate, avg_rate, updated_at })),
    };
  }
  if (route === '/fx-rates') {
    // Units per euro. The coins are included so wallets convert like any other currency.
    const coins = Object.fromEntries(Object.entries(CRYPTO_EUR).map(([symbol, eur]) => [symbol, 1 / eur]));
    return { base: 'EUR', rates: { EUR: 1, USD: 1.08, GBP: 0.86, CHF: 0.94, CAD: 1.47, JPY: 162, ...coins } };
  }
  if (route === '/crypto/prices') return CRYPTO_EUR;
  if (route === '/categories') {
    const byName = new Map(DEMO_CATEGORIES.map(c => [c.name, c]));
    for (const t of data.transactions || []) {
      const name = t.category_override || t.category;
      if (name && !byName.has(name)) byName.set(name, { name, color: '#9ca3af', icon: null });
    }
    return { categories: [...byName.values()] };
  }
  if (route === '/salary-benchmarks') return salaryBenchmarks(now);

  if (route === '/budget/cashflow') return budgetCashflow(data, params, now);
  if (route === '/analysis/categories') return categoryAnalysis(data, params, now);
  if (route === '/analysis/cashflow') return dailyCashflow(data, params, now);
  if (route === '/analysis/passive-income') return passiveIncome(data, params, now);
  if (route.startsWith('/analytics')) return get ? analytics(data, params, now) : { ok: true };
  if (route === '/trends') return trends(data, params, now);
  if (route === '/ranking') {
    const { accounts, assets } = demoTotals(data, new URLSearchParams());
    return ranking(data, params, now, sum(accounts, euroBalance) + sum(assets, (a: any) => a.current_value || 0));
  }

  if (route === '/recurring' && get) return recurring(data, params);
  const series = route.match(/^\/recurring\/(\d+)$/);
  if (series) {
    const row = data.recurring.find((r: any) => r.id === Number(series[1]));
    if (!row) return failure(404, 'Not found');
    if (!get) Object.assign(row, input);
    return { series: recurring(data, new URLSearchParams()).series.find((r: any) => r.id === row.id) };
  }

  if (route === '/assets/cashflow/summary') return cashflowSummary(data, params, now);
  if (route === '/assets/match-bookings') return { ok: true, matched: 0 };
  const cashflow = route.match(/^\/assets\/(\d+)\/cashflow$/);
  if (cashflow) {
    const asset = data.assets.find((a: any) => a.id === Number(cashflow[1]));
    return asset ? assetCashflow(data, asset, params, now) : failure(404, 'Asset not found');
  }
  const property = route.match(/^\/properties\/(\d+)\/arbitrage$/);
  if (property) return arbitrage(data, Number(property[1]));
  if (route === '/properties/roi') return propertiesRoi(data, params, now);

  const pro = route.match(/^\/bilan-pro\/(\d+)$/);
  if (pro) return bilanPro(data, Number(pro[1]));
  const year = route.match(/^\/bilan\/(\d+)$/);
  if (year) return bilan(data, params, Number(year[1]));

  if (route === '/report/patrimoine/last/html') {
    return data.last_report ? { __sandboxResponse: true, status: 200, html: reportHtml(data.last_report) } : failure(404, 'No report found');
  }
  if (route === '/report/patrimoine/last') return { report: data.last_report ?? null };
  if (route === '/report/patrimoine') return patrimoineReport(data, params, now);

  if (route === '/bank-accounts') return data.accounts.filter((a: any) => !a.hidden);
  if (route === '/import/csv' && method === 'POST') return importCsv(data, input, now);
  const csvBatch = route.match(/^\/import\/csv\/(import_\d+)$/);
  if (csvBatch && method === 'DELETE') {
    const before = data.transactions.length;
    data.transactions = data.transactions.filter((t: any) => t.batch_id !== csvBatch[1]);
    return { deleted: before - data.transactions.length };
  }
  const csvAccount = route.match(/^\/import\/csv\/batches\/(\d+)$/);
  if (csvAccount) return csvBatches(data, Number(csvAccount[1]));

  if (route === '/estimation/rent') {
    const surface = Number(params.get('surface'));
    if (!surface) return failure(400, 'citycode and surface required');
    const rent = Math.round(surface * 17);
    return { estimated_rent: rent, range: { low: Math.round(rent * 0.85), high: Math.round(rent * 1.15) }, price_per_m2: 17 };
  }
  // These need a real provider or a server.
  if (['/binance/connect', '/coinbase/connect-apikey', '/import'].includes(route)) return failure(501, 'Not available in the demo');
  return NOT_HANDLED;
}

