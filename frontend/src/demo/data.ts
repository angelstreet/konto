// Demo data: one fictional household and its two companies.
//
// Everything here is invented. Dates are computed from `now`, so the demo never
// looks stale, and the random parts are seeded, so two loads show the same story.
// The figures are meant to agree across pages: transactions feed the budget, the
// subscriptions, the property cash-flow and the reconciliation page, and the tax
// years follow the salaries.

import type { StoredPensionDocument } from '../lib/pension';

export const CRYPTO_PRICES: Record<string, { eur: number; usd: number; eur_24h_change: number }> = {
  bitcoin: { eur: 61200, usd: 72100, eur_24h_change: 2.3 },
  ethereum: { eur: 1820, usd: 2150, eur_24h_change: 3.1 },
  solana: { eur: 76, usd: 90, eur_24h_change: -1.2 },
};
export const CRYPTO_EUR: Record<string, number> = {
  BTC: CRYPTO_PRICES.bitcoin.eur,
  ETH: CRYPTO_PRICES.ethereum.eur,
  SOL: CRYPTO_PRICES.solana.eur,
};

// The interface picks each category's icon from its name (lib/icons.ts).
export const DEMO_CATEGORIES = [
  { name: 'salaire', color: '#22c55e' },
  { name: 'alimentation', color: '#84cc16' },
  { name: 'logement', color: '#22c55e' },
  { name: 'loyer', color: '#16a34a' },
  { name: 'location courte durée', color: '#0891b2' },
  { name: 'pension', color: '#0f766e' },
  { name: 'charges/syndic', color: '#059669' },
  { name: 'électricité', color: '#eab308' },
  { name: 'eau', color: '#38bdf8' },
  { name: 'assurance', color: '#3b82f6' },
  { name: 'prêt', color: '#0ea5e9' },
  { name: 'telecom', color: '#a855f7' },
  { name: 'impôts', color: '#ef4444' },
  { name: 'logiciels pro', color: '#6366f1' },
  { name: 'frais bancaires', color: '#78716c' },
  { name: 'auto', color: '#f97316' },
  { name: 'transport', color: '#14b8a6' },
  { name: 'loisirs', color: '#6366f1' },
  { name: 'shopping', color: '#ec4899' },
  { name: 'santé', color: '#ef4444' },
  { name: 'investissement', color: '#0ea5e9' },
  { name: 'immobilier', color: '#059669' },
  { name: 'services', color: '#8b5cf6' },
  { name: 'virement', color: '#6b7280' },
  { name: 'autre', color: '#9ca3af' },
].map(c => ({ ...c, icon: null }));

export const round2 = (n: number) => Math.round(n * 100) / 100;
const pad = (n: number) => String(n).padStart(2, '0');
export const isoDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const daysAgo = (now: Date, n: number) => isoDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() - n));

function seededRandom(seed: number) {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- Loans ----------

const LOANS = [
  { account: 8, principal: 210000, rate: 1.45, months: 300, start: [2021, 4], insurance: 18 },
  { account: 15, principal: 170000, rate: 1.75, months: 240, start: [2022, 9], insurance: 14 },
  { account: 16, principal: 140000, rate: 3.9, months: 180, start: [2024, 2], insurance: 0 },
];

/** Monthly instalment, insurance included. */
export function loanPayment(principal: number, rate: number, months: number, insurance = 0) {
  const r = rate / 100 / 12;
  return round2((principal * r) / (1 - Math.pow(1 + r, -months)) + insurance);
}

function buildLoans(now: Date) {
  return LOANS.map(l => {
    const [y, m] = l.start;
    const elapsed = (now.getFullYear() - y) * 12 + (now.getMonth() + 1 - m) + (now.getDate() >= 5 ? 1 : 0);
    const paid = Math.min(l.months, Math.max(0, elapsed));
    const r = l.rate / 100 / 12;
    const base = (l.principal * r) / (1 - Math.pow(1 + r, -l.months));
    const remaining = round2(l.principal * Math.pow(1 + r, paid) - (base * (Math.pow(1 + r, paid) - 1)) / r);
    return {
      remaining: Math.max(0, remaining),
      details: {
        bank_account_id: l.account,
        principal_amount: l.principal,
        start_date: isoDate(new Date(y, m - 1, 5)),
        end_date: isoDate(new Date(y, m - 1 + l.months, 5)),
        duration_months: l.months,
        installments_paid: paid,
        interest_rate: l.rate,
        monthly_payment: loanPayment(l.principal, l.rate, l.months, l.insurance),
        insurance_monthly: l.insurance,
        fees_total: 0,
        loan_type: 'Prêt amortissable',
        source: 'provider',
      },
    };
  });
}

// ---------- Recurring charges ----------

export type Cadence = 'monthly' | 'quarterly' | 'semiannual' | 'annual';
interface ChargeDef {
  id: number; name: string; label: string; account: number; amount: number; day: number;
  category: string; cadence?: Cadence; month?: number; varies?: boolean; asset?: number;
  /** Stopped this many months ago: the page then shows a missed payment. */
  stoppedMonthsAgo?: number;
}

const loanAmount = (account: number) => {
  const l = LOANS.find(x => x.account === account)!;
  return loanPayment(l.principal, l.rate, l.months, l.insurance);
};

const CHARGES: ChargeDef[] = [
  // Household
  { id: 1, name: 'Prêt appartement', label: 'ECHEANCE PRET IMMOBILIER 0107', account: 1, amount: loanAmount(8), day: 5, category: 'prêt', asset: 1 },
  { id: 2, name: 'Syndic Les Lilas', label: 'PRLV SYNDIC RESIDENCE LES LILAS', account: 1, amount: 180, day: 10, category: 'charges/syndic', asset: 1 },
  { id: 3, name: 'Assurance habitation', label: 'PRLV MAIF HABITATION', account: 1, amount: 28, day: 12, category: 'assurance', asset: 1 },
  { id: 4, name: 'EDF', label: 'PRLV EDF ELECTRICITE', account: 1, amount: 76.5, day: 8, category: 'électricité', varies: true, asset: 1 },
  { id: 5, name: 'Freebox', label: 'PRLV FREE TELECOM', account: 1, amount: 39.99, day: 6, category: 'telecom' },
  { id: 6, name: 'Free Mobile', label: 'PRLV FREE MOBILE', account: 1, amount: 19.99, day: 14, category: 'telecom' },
  { id: 7, name: 'Netflix', label: 'NETFLIX.COM', account: 1, amount: 17.99, day: 17, category: 'loisirs' },
  { id: 8, name: 'Spotify', label: 'SPOTIFY FR', account: 1, amount: 11.99, day: 21, category: 'loisirs' },
  { id: 9, name: 'Navigo', label: 'PRLV COMUTITRES NAVIGO', account: 1, amount: 88.8, day: 3, category: 'transport' },
  { id: 10, name: 'Assurance auto MMA', label: 'PRLV MMA AUTO', account: 1, amount: 92, day: 15, category: 'assurance', asset: 3 },
  { id: 11, name: 'Mutuelle', label: 'PRLV MUTUELLE GENERALE', account: 1, amount: 64.5, day: 9, category: 'assurance' },
  { id: 12, name: 'Prêt studio', label: 'ECHEANCE PRET HABITAT 0109', account: 1, amount: loanAmount(15), day: 5, category: 'prêt', asset: 2 },
  { id: 13, name: 'Syndic Oberkampf', label: 'PRLV SYNDIC OBERKAMPF', account: 1, amount: 95, day: 11, category: 'charges/syndic', asset: 2 },
  { id: 14, name: 'Assurance propriétaire', label: 'PRLV ASSURANCE PNO', account: 1, amount: 22, day: 12, category: 'assurance', asset: 2 },
  { id: 15, name: 'Prélèvement à la source', label: 'PRLV DGFIP IMPOT REVENU', account: 1, amount: 214, day: 15, category: 'impôts' },
  { id: 16, name: 'Veolia Eau', label: 'PRLV VEOLIA EAU', account: 1, amount: 62, day: 18, category: 'eau', cadence: 'quarterly', month: 2, varies: true, asset: 1 },
  { id: 17, name: 'Amazon Prime', label: 'AMAZON PRIME FR', account: 1, amount: 69.9, day: 11, category: 'shopping', cadence: 'annual', month: 11 },
  { id: 18, name: 'Salle de sport', label: 'PRLV FITNESS PARK', account: 1, amount: 34.9, day: 4, category: 'loisirs', stoppedMonthsAgo: 2 },
  { id: 19, name: 'iCloud+', label: 'APPLE.COM/BILL ICLOUD', account: 1, amount: 2.99, day: 19, category: 'services' },
  { id: 20, name: 'Taxe foncière appartement', label: 'PRLV DGFIP TAXE FONCIERE 93', account: 1, amount: 1200, day: 15, category: 'impôts', cadence: 'annual', month: 10, asset: 1 },
  { id: 21, name: 'Taxe foncière studio', label: 'PRLV DGFIP TAXE FONCIERE 75', account: 1, amount: 780, day: 16, category: 'impôts', cadence: 'annual', month: 10, asset: 2 },
  { id: 22, name: 'Entretien voiture', label: 'GARAGE DU MARCHE ENTRETIEN', account: 1, amount: 145, day: 20, category: 'auto', cadence: 'semiannual', month: 4, varies: true, asset: 3 },
  // SCI Les Tilleuls
  { id: 30, name: 'Prêt bureau Montreuil', label: 'ECHEANCE PRET PRO 0110', account: 14, amount: loanAmount(16), day: 5, category: 'prêt', asset: 4 },
  { id: 31, name: 'Syndic rue de Paris', label: 'PRLV SYNDIC RUE DE PARIS', account: 14, amount: 150, day: 10, category: 'charges/syndic', asset: 4 },
  { id: 32, name: 'Assurance local', label: 'PRLV AXA LOCAL PRO', account: 14, amount: 36, day: 12, category: 'assurance', asset: 4 },
  { id: 33, name: 'Expert-comptable SCI', label: 'PRLV CABINET COMPTA PLUS', account: 14, amount: 125, day: 20, category: 'services' },
  { id: 34, name: 'Frais bancaires SCI', label: 'COTISATION COMPTE PRO', account: 14, amount: 15, day: 2, category: 'frais bancaires' },
  { id: 35, name: 'Taxe foncière bureau', label: 'PRLV DGFIP TAXE FONCIERE PRO', account: 14, amount: 1690, day: 15, category: 'impôts', cadence: 'annual', month: 10, asset: 4 },
  // TechVision SAS
  { id: 40, name: 'URSSAF', label: 'PRLV URSSAF ILE DE FRANCE', account: 17, amount: 1650, day: 15, category: 'impôts', varies: true },
  { id: 41, name: 'AWS', label: 'AWS EMEA SARL', account: 17, amount: 216, day: 3, category: 'logiciels pro', varies: true },
  { id: 42, name: 'Notion', label: 'NOTION LABS INC', account: 17, amount: 48, day: 7, category: 'logiciels pro' },
  { id: 43, name: 'Figma', label: 'FIGMA INC', account: 17, amount: 36, day: 9, category: 'logiciels pro' },
  { id: 44, name: 'GitHub', label: 'GITHUB INC', account: 17, amount: 30, day: 13, category: 'logiciels pro' },
  { id: 45, name: 'Coworking', label: 'PRLV COWORKING BASTILLE', account: 17, amount: 348, day: 1, category: 'loyer' },
  { id: 46, name: 'Expert-comptable', label: 'PRLV CABINET COMPTA PLUS TV', account: 17, amount: 192, day: 20, category: 'services' },
  { id: 47, name: 'Orange Pro', label: 'PRLV ORANGE PRO', account: 17, amount: 54, day: 18, category: 'telecom' },
  { id: 48, name: 'RC professionnelle', label: 'PRLV HISCOX RC PRO', account: 17, amount: 55, day: 12, category: 'assurance' },
  { id: 49, name: 'Nom de domaine', label: 'OVH DOMAINE', account: 17, amount: 60, day: 22, category: 'logiciels pro', cadence: 'annual', month: 3 },
];

const CADENCE_MONTHS: Record<Cadence, number> = { monthly: 1, quarterly: 3, semiannual: 6, annual: 12 };
export const perMonth = (amount: number, cadence: Cadence) => round2(amount / CADENCE_MONTHS[cadence]);
const chargeDue = (c: ChargeDef, month: number) =>
  (month - (c.month ?? 1) + 12) % CADENCE_MONTHS[c.cadence ?? 'monthly'] === 0;

// ---------- Transactions ----------

export interface DemoTx {
  id: number; bank_account_id: number; date: string; amount: number; label: string; category: string;
  asset_id?: number; recurring_id?: number; tag_links?: string;
}

// Net salary per month; employer names are invented.
export const SALARY = { gross: 60000, net: 46000, employer: 'Lumeo Technologies' };
// Short-term rental is seasonal: share of a normal month, January first.
const SEASON = [0.75, 0.8, 0.95, 1.05, 1.15, 1.2, 1.15, 0.95, 1.15, 1.1, 0.85, 0.95];
export const STUDIO_RENT = 1450;
export const NIGHT_PRICE = 98;
// TechVision's sales before VAT, month by month (87,500 € over a full year).
const TECH_SALES = [6800, 7400, 7200, 7900, 6500, 8100, 7600, 4200, 7800, 8200, 7900, 7900];
const CLIENTS = ['ATLAS LOGISTIQUE', 'GROUPE VERMEER', 'MAISON DELORME', 'NOVA SANTE'];

const SHOPS: { label: string; amount: number; category: string; perMonth: number; account: number; asset?: number }[] = [
  { label: 'CB CARREFOUR NOISY', amount: 72, category: 'alimentation', perMonth: 5, account: 2 },
  { label: 'CB BOULANGERIE DU MARCHE', amount: 7.4, category: 'alimentation', perMonth: 5, account: 1 },
  { label: 'CB UBER EATS', amount: 24, category: 'alimentation', perMonth: 2, account: 1 },
  { label: 'CB BRASSERIE DU CANAL', amount: 46, category: 'loisirs', perMonth: 2, account: 2 },
  { label: 'CB PHARMACIE CENTRALE', amount: 15.3, category: 'santé', perMonth: 1, account: 1 },
  { label: 'CB SNCF VOYAGES', amount: 54, category: 'transport', perMonth: 1, account: 1 },
  { label: 'CB AMAZON EU', amount: 34, category: 'shopping', perMonth: 1.5, account: 1 },
  { label: 'CB DECATHLON', amount: 58, category: 'shopping', perMonth: 0.5, account: 1 },
  { label: 'CB LEROY MERLIN', amount: 96, category: 'logement', perMonth: 0.5, account: 2 },
  { label: 'CB IONITY RECHARGE', amount: 21, category: 'auto', perMonth: 2, account: 1, asset: 3 },
  { label: 'VIR MENAGE STUDIO', amount: 55, category: 'services', perMonth: 2, account: 1, asset: 2 },
  { label: 'CB SNCF PRO', amount: 118, category: 'transport', perMonth: 1.5, account: 17 },
  { label: 'CB LDLC PRO', amount: 210, category: 'shopping', perMonth: 0.4, account: 17 },
];

/** Every movement from 1 January of last year until today. */
function buildTransactions(now: Date): DemoTx[] {
  const rand = seededRandom(20260412);
  const today = isoDate(now);
  const thisYear = now.getFullYear();
  const out: Omit<DemoTx, 'id'>[] = [];
  const add = (y: number, m: number, day: number, bank_account_id: number, amount: number, label: string, category: string, extra: Partial<DemoTx> = {}) => {
    const date = isoDate(new Date(y, m - 1, Math.min(day, new Date(y, m, 0).getDate())));
    // Always consume the same random numbers, whatever today's date is.
    if (date <= today) out.push({ bank_account_id, date, amount: round2(amount), label, category, ...extra });
  };
  const vary = (spread: number) => 1 + (rand() - 0.5) * spread;

  for (const y of [thisYear - 1, thisYear]) {
    const growth = y === thisYear ? 1 : 0.967;
    for (let m = 1; m <= 12; m++) {
      const monthsBack = (thisYear - y) * 12 + (now.getMonth() + 1 - m);
      add(y, m, 28, 1, (SALARY.net / 12) * growth, 'VIR SALAIRE LUMEO TECHNOLOGIES', 'salaire');
      add(y, m, 27, 2, 2150 * growth, 'VIR SALAIRE ATELIER VERNE', 'salaire');
      add(y, m, 2, 1, -500, 'VIR EPARGNE LIVRET A', 'virement');
      add(y, m, 2, 1, -200, 'VIR ASSURANCE VIE', 'virement');
      add(y, m, 2, 1, -150, 'VIR PER INDIVIDUEL', 'virement');
      add(y, m, 4, 1, -650, 'VIR PEA', 'virement');
      if (m % 4 === 2) add(y, m, 10, 1, -350, 'VIR ETORO', 'virement');
      add(y, m, 2, 3, 500, 'VIR EPARGNE LIVRET A', 'virement');

      const payouts = 2 + Math.floor(rand() * 2);
      for (let i = 0; i < payouts; i++) {
        const channel = rand() < 0.6 ? 'AIRBNB PAYMENTS' : 'BOOKING.COM BV';
        add(y, m, 6 + i * 9, 1, ((STUDIO_RENT * SEASON[m - 1]) / payouts) * vary(0.12), `VIR ${channel}`, 'location courte durée', { asset_id: 2 });
      }

      add(y, m, 3, 14, 1800, 'VIR LOYER ATELIER GRAPHIQUE MERCIER', 'loyer', { asset_id: 4 });

      // Sales are invoiced with 20 % VAT, split between two clients.
      const sales = TECH_SALES[m - 1] * (y === thisYear ? 1.08 : 1);
      [0.6, 0.4].forEach((share, i) => add(y, m, 8 + i * 12, 17, sales * share * 1.2,
        `VIR ${CLIENTS[(m * 2 + i) % CLIENTS.length]} FACT ${y}-${pad(m)}${i + 1}`, 'services'));
      add(y, m, 28, 17, -2100, 'VIR SALAIRE C MOREL', 'salaire');
      if (m % 3 === 1) add(y, m, 19, 17, -3350 * vary(0.1), 'PRLV DGFIP TVA', 'impôts');

      for (const c of CHARGES) {
        const factor = c.varies ? vary(0.24) : 1;
        if (!chargeDue(c, m)) continue;
        if (c.stoppedMonthsAgo != null && monthsBack < c.stoppedMonthsAgo) continue;
        add(y, m, c.day, c.account, -c.amount * factor, c.label, c.category,
          { recurring_id: c.id, ...(c.asset ? { asset_id: c.asset } : {}) });
      }
      for (const s of SHOPS) {
        const count = Math.floor(s.perMonth + rand());
        for (let i = 0; i < count; i++) {
          add(y, m, 1 + Math.floor(rand() * 28), s.account, -s.amount * vary(0.5), s.label, s.category, s.asset ? { asset_id: s.asset } : {});
        }
      }
      if (m % 2 === 0) add(y, m, 22, 1, 25.6 * vary(0.4), 'VIR CPAM REMBOURSEMENT', 'santé');

      // Savings and investment accounts
      add(y, m, 3, 7, 200, 'VERSEMENT MENSUEL', 'investissement');
      add(y, m, 3, 6, 150, 'VERSEMENT PROGRAMME PER', 'investissement');
      add(y, m, 5, 5, 650, 'VERSEMENT PEA', 'investissement');
      add(y, m, 9, 5, -528 * vary(0.1), 'ACHAT 1 ETF MSCI WORLD', 'investissement');
      if (m % 3 === 0) {
        add(y, m, 18, 5, 42.3 * vary(0.1), 'DIVIDENDE AIR LIQUIDE', 'investissement');
        add(y, m, 20, 5, 34.2 * vary(0.1), 'DIVIDENDE TOTALENERGIES', 'investissement');
        add(y, m, 12, 10, 9.4 * vary(0.1), 'DIVIDENDE MICROSOFT', 'investissement');
      }
      if (m % 4 === 2) add(y, m, 11, 10, 350, 'DEPOT ETORO', 'investissement');
      if (m % 4 === 2) add(y, m, 14, 10, -296 * vary(0.1), 'ACHAT 2 NVIDIA', 'investissement');
      if (m === 12) add(y, m, 31, 7, 612.4, 'INTERETS FONDS EUROS', 'investissement');
      const [cryptoAccount, symbol, qty] = ([[11, 'BTC', 0.008], [12, 'ETH', 0.12], [13, 'SOL', 2.5]] as const)[m % 3];
      const sell = m % 5 === 0;
      add(y, m, 16, cryptoAccount, 0, `${sell ? 'VENTE' : 'ACHAT'} ${symbol}`, 'investissement');
      const last = out[out.length - 1];
      if (last?.bank_account_id === cryptoAccount && last.amount === 0) last.amount = sell ? -qty / 2 : qty;
    }
  }
  out.sort((a, b) => b.date.localeCompare(a.date));
  return out.map((t, i) => ({ id: out.length - i, ...t }));
}

function buildRecurring(now: Date, transactions: DemoTx[]) {
  return CHARGES.map(c => {
    const cadence = c.cadence ?? 'monthly';
    const seen = transactions.filter(t => t.recurring_id === c.id);
    const last = seen[0]?.date ?? null;
    let next: string;
    if (last) {
      const d = new Date(`${last}T00:00:00`);
      next = isoDate(new Date(d.getFullYear(), d.getMonth() + CADENCE_MONTHS[cadence], c.day));
    } else {
      next = isoDate(new Date(now.getFullYear(), (c.month ?? 1) - 1, c.day));
    }
    return {
      id: c.id, counterparty_id: c.id, counterparty_key: c.label.toLowerCase(), display_name: c.name,
      kind: 'merchant', bank_account_id: c.account, cadence, expected_amount: c.amount,
      amount_varies: !!c.varies, last_seen: last ?? next, next_expected: next, status: 'active',
      user_confirmed: c.id % 3 === 1, asset_id: c.asset ?? null, category: c.category,
      missed: c.stoppedMonthsAgo != null, occurrences: seen.length,
      first_seen: seen[seen.length - 1]?.date ?? null, sample_label: c.label,
    };
  });
}

// ---------- Income, payslips, personal tax ----------

function buildIncome(now: Date) {
  const y = now.getFullYear();
  const row = (id: number, year: number, employer: string, job_title: string, country: string, gross_annual: number, net_annual: number) => ({
    id, year, employer, job_title, country, gross_annual, net_annual,
    start_date: `${year}-01-01`, end_date: year === y ? null : `${year}-12-31`, company_id: null, company_name: null,
  });
  return [
    row(1, y - 6, 'Alpina Digital SA', 'Software Engineer', 'CH', 96000, 81200),
    row(2, y - 5, 'Nexalis Conseil', 'Développeur Full Stack', 'FR', 42000, 32500),
    row(3, y - 4, 'Nexalis Conseil', 'Développeur Full Stack', 'FR', 45000, 34700),
    row(4, y - 3, 'Nexalis Conseil', 'Lead Developer', 'FR', 48000, 37000),
    row(5, y - 2, SALARY.employer, 'Senior Full Stack Engineer', 'FR', 54000, 41500),
    row(6, y - 1, SALARY.employer, 'Senior Full Stack Engineer', 'FR', 58000, 44500),
    row(7, y, SALARY.employer, 'Senior Full Stack Engineer', 'FR', SALARY.gross, SALARY.net),
  ];
}

function buildPayslips(now: Date) {
  const y = now.getFullYear();
  const out: any[] = [];
  for (const [year, gross, net] of [[y - 1, 58000, 44500], [y, SALARY.gross, SALARY.net]]) {
    const last = year === y ? Math.max(1, now.getMonth()) : 12;
    for (let month = 1; month <= last; month++) {
      out.push({
        id: year * 100 + month, year, month, drive_file_id: null,
        filename: `bulletin-${year}-${pad(month)}.pdf`,
        gross: round2(gross / 12), net: round2(net / 12), employer: SALARY.employer,
        // The two latest ones still wait for the user's confirmation.
        status: year === y && month > last - 2 ? 'extracted' : 'confirmed',
      });
    }
  }
  return out;
}

const FR_BRACKETS: [number, number][] = [[11294, 0], [28797, 0.11], [82341, 0.3], [177106, 0.41], [Infinity, 0.45]];
const HALF_PART_CAP = 1791;

/** French income tax on one income year: brackets per part, family-quotient cap. */
export function frenchIncomeTax(taxable: number, parts: number, baseParts = Math.min(2, Math.floor(parts))) {
  const forParts = (n: number) => {
    let prev = 0, tax = 0, marginal = 0;
    for (const [limit, rate] of FR_BRACKETS) {
      if (taxable / n > prev) { tax += (Math.min(taxable / n, limit) - prev) * rate; marginal = rate; }
      prev = limit;
    }
    return { tax: tax * n, marginal };
  };
  const full = forParts(parts);
  const tax = Math.max(full.tax, forParts(baseParts).tax - (parts - baseParts) * 2 * HALF_PART_CAP);
  return { tax: Math.round(tax), marginal: full.marginal * 100, average: taxable > 0 ? round2((tax / taxable) * 100) : 0 };
}

function buildFiscal(now: Date) {
  const y = now.getFullYear();
  // [year, parts, salaries after the 10 % allowance, furnished rental, dividends, rental funds, retirement savings deducted]
  const years: [number, number, number, number, number, number, number][] = [
    [y - 1, 2.5, 62850, 6200, 3200, 1800, 1800],
    [y - 2, 2, 59300, 5700, 2600, 1400, 1800],
    [y - 3, 2, 56000, 5100, 1200, 900, 1200],
    [y - 4, 1, 32800, 1900, 400, 0, 600],
    [y - 5, 1, 30600, 0, 0, 0, 0],
  ];
  const rows: any[] = years.map(([year, parts, salaries, lmnp, dividendes, fonciers, per], i) => {
    const gross = salaries + lmnp + dividendes + fonciers;
    const { tax, marginal, average } = frenchIncomeTax(gross - per, parts);
    return {
      id: i + 1, year, fiscal_residency: 'FR', revenu_brut_global: gross, revenu_imposable: gross - per,
      parts_fiscales: parts, taux_marginal: marginal, taux_moyen: average,
      breakdown_salaries: salaries, breakdown_lmnp: lmnp, breakdown_dividendes: dividendes, breakdown_revenus_fonciers: fonciers,
      deductions: per, cantonal_tax: null, federal_tax: null, total_imposition: tax,
      created_at: `${year + 1}-07-28 10:00:00`, updated_at: `${year + 1}-07-28 10:00:00`,
    };
  });
  // A year worked in Geneva: amounts in CHF, cantonal and federal tax shown apart.
  rows.push({
    id: 6, year: y - 6, fiscal_residency: 'CH', revenu_brut_global: 96000, revenu_imposable: 78400,
    parts_fiscales: 1, taux_marginal: 22.5, taux_moyen: 17.05,
    breakdown_salaries: 96000, breakdown_lmnp: 0, breakdown_dividendes: 0, breakdown_revenus_fonciers: 0,
    deductions: 17600, cantonal_tax: 11920, federal_tax: 1450, total_imposition: 13370,
    created_at: `${y - 5}-06-14 10:00:00`, updated_at: `${y - 5}-06-14 10:00:00`,
  });
  return rows;
}

// ---------- Company year-end documents ----------

type Line = [number: string, label: string, current: number, previous: number];
interface CompanyBooks {
  company_id: number; name: string; siren: string; assets: Line[]; liabilities: Line[]; results: Line[];
  dividends: [number, number]; conventions: string[];
}

// Latest year, then the year before. Cash and the year's result are worked out
// from the rest, so both sides of each balance sheet always agree.
const BOOKS: CompanyBooks[] = [
  {
    company_id: 1, name: 'SCI LES TILLEULS', siren: '901234567',
    assets: [
      ['211500', 'Terrains bâtis', 20000, 20000],
      ['213100', 'Constructions', 165000, 165000],
      ['281310', 'Amortissement des constructions', -11000, -5500],
      ['411000', 'Clients', 1800, 1650],
    ],
    liabilities: [
      ['101300', 'Capital social', 1000, 1000],
      ['110000', 'Report à nouveau', 4860, 1350],
      ['164100', 'Emprunts auprès des établissements de crédit', 126350, 133570],
      ['401100', 'Fournisseurs', 540, 480],
      ['444000', 'État, impôt sur les bénéfices', 270, 560],
      ['455100', 'Associés, comptes courants', 57200, 52600],
    ],
    results: [
      ['708300', 'Loyers', 19800, 18150],
      ['708800', 'Charges refacturées', 1800, 1650],
      ['614000', 'Charges de copropriété', -1800, -1650],
      ['616000', 'Assurances', -432, -396],
      ['622600', 'Honoraires', -1500, -1440],
      ['627000', 'Services bancaires', -180, -165],
      ['635120', 'Taxe foncière', -1690, -1650],
      ['681120', 'Dotations aux amortissements', -5500, -5500],
      ['661160', "Intérêts d'emprunt", -5110, -4870],
      ['695000', 'Impôt sur les bénéfices', -808, -619],
    ],
    dividends: [0, 0],
    conventions: ["Avance en compte courant d'associé, sans intérêts"],
  },
  {
    company_id: 2, name: 'TECHVISION SAS', siren: '912345678',
    assets: [
      ['218300', 'Matériel informatique', 4900, 4000],
      ['281830', 'Amortissement du matériel informatique', -2500, -1100],
      ['411000', 'Clients', 9480, 8040],
    ],
    liabilities: [
      ['101300', 'Capital social', 10000, 10000],
      ['106800', 'Autres réserves', 23398, 9400],
      ['401100', 'Fournisseurs', 2310, 1980],
      ['431000', 'Sécurité sociale', 3100, 2700],
      ['444000', 'État, impôt sur les bénéfices', 1850, 1300],
      ['445510', 'TVA à décaisser', 2640, 2150],
      ['455100', 'Associés, comptes courants', 4000, 6000],
    ],
    results: [
      ['706000', 'Prestations de services', 87500, 71200],
      ['613200', 'Locations immobilières', -3480, -3300],
      ['613500', 'Logiciels et hébergement', -3300, -2700],
      ['616000', 'Assurances', -660, -620],
      ['622600', 'Honoraires', -1920, -1800],
      ['625100', 'Voyages et déplacements', -1770, -1680],
      ['626000', 'Télécommunications', -540, -480],
      ['641100', 'Salaires et traitements', -25200, -20400],
      ['645100', 'Cotisations sociales', -19800, -15600],
      ['681120', 'Dotations aux amortissements', -1400, -1100],
      ['695000', 'Impôt sur les bénéfices', -4415, -3522],
    ],
    dividends: [5000, 6000],
    conventions: ["Rémunération du compte courant d'associé au taux de 2 %"],
  },
];

function buildBooks(book: CompanyBooks, year: number, shift: 0 | 1) {
  const col = (l: Line, i: number) => (l[2 + i] as number);
  const sum = (lines: Line[], i: number, keep: (n: string) => boolean = () => true) =>
    lines.filter(l => keep(l[0])).reduce((s, l) => s + col(l, i), 0);
  // Column 0 is the latest year. A document for the year before shows that year
  // against an opening year scaled down from it.
  const pair = (f: (i: number) => number) => shift === 0
    ? { current: f(0), previous: f(1) }
    : { current: f(1), previous: Math.round(f(1) * 0.85) };
  const net = (i: number) => sum(book.results, i);
  const liabilities = (i: number) => sum(book.liabilities, i) + net(i);
  const cash = (i: number) => liabilities(i) - sum(book.assets, i);
  const toLines = (lines: Line[], statement: 'actif' | 'passif' | 'resultat') =>
    lines.map(l => ({ number: l[0], label: l[1], statement, ...pair(i => col(l, i)) }));

  const starts = (...prefixes: string[]) => (n: string) => prefixes.some(p => n.startsWith(p));
  const revenue = (i: number) => sum(book.results, i, starts('70'));
  const interest = (i: number) => sum(book.results, i, starts('66'));
  const incomeTax = (i: number) => sum(book.results, i, starts('695'));
  const keyFigures = {
    chiffreAffaires: pair(revenue),
    resultatExploitation: pair(i => net(i) - interest(i) - incomeTax(i)),
    resultatFinancier: pair(interest),
    resultatExceptionnel: { current: 0, previous: 0 },
    impotSocietes: pair(i => -incomeTax(i)),
    resultatNet: pair(net),
    totalBilan: pair(liabilities),
    immobilisationsNettes: pair(i => sum(book.assets, i, starts('2'))),
    tresorerie: pair(cash),
    capitauxPropres: pair(i => sum(book.liabilities, i, starts('1')) - sum(book.liabilities, i, starts('16')) + net(i)),
    dettesFinancieres: pair(i => sum(book.liabilities, i, starts('16'))),
    comptesCourants: pair(i => sum(book.liabilities, i, starts('455'))),
  };
  const accounts = [
    ...toLines(book.assets, 'actif'),
    { number: '512000', label: 'Banque', statement: 'actif' as const, ...pair(cash) },
    ...toLines(book.liabilities, 'passif'),
    { number: '120000', label: "Résultat de l'exercice", statement: 'passif' as const, ...pair(net) },
    ...toLines(book.results, 'resultat'),
  ];
  const found = (s: string) => accounts.filter(a => a.statement === s).reduce((t, a) => t + a.current, 0);
  const total = keyFigures.totalBilan.current;
  const result = keyFigures.resultatNet.current;
  return {
    accounts, keyFigures, result,
    dividends: book.dividends[shift],
    checks: [
      { name: 'resultat', ok: found('resultat') === result, expected: result, found: found('resultat') },
      { name: 'actif', ok: found('actif') === total, expected: total, found: found('actif') },
      { name: 'passif', ok: found('passif') === total, expected: total, found: found('passif') },
    ],
    year,
  };
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-');

export function buildCompanyDocuments(companyId: number, year: number, shift: 0 | 1, firstId: number) {
  const book = BOOKS.find(b => b.company_id === companyId);
  if (!book) return [];
  const b = buildBooks(book, year, shift);
  const affectation = b.dividends > 0 ? 'autres réserves et dividendes' : 'report à nouveau';
  const legal = {
    meetingDate: `${year + 1}-06-${companyId === 1 ? '18' : '24'}`, resultat: b.result, affectation,
    dividendes: b.dividends > 0, conventions: [] as string[],
  };
  const doc = (i: number, doc_type: string, source: string, extra: Record<string, unknown>) => ({
    id: firstId + i, company_id: companyId, fiscal_year: year, doc_type, source, drive_file_id: null,
    filename: `${doc_type.replace(/_/g, '-')}-${slug(book.name)}-${year}.pdf`,
    created_at: `${year + 1}-07-0${i + 1} 09:30:00`,
    extracted: {
      docType: doc_type, companyName: book.name, siren: book.siren, fiscalYear: year,
      periodStart: `${year}-01-01`, periodEnd: `${year}-12-31`, accountant: null, accounts: [],
      keyFigures: null, attested: null, tax: null, legal: null, portfolio: null, checks: [], ...extra,
    },
  });
  return [
    doc(0, 'comptes_annuels', 'upload', {
      accountant: 'Cabinet Compta Plus', accounts: b.accounts, keyFigures: b.keyFigures, checks: b.checks,
      attested: {
        totalBilan: b.keyFigures.totalBilan.current, chiffreAffaires: b.keyFigures.chiffreAffaires.current, resultatNet: b.result,
      },
      tax: { forms: companyId === 1 ? ['2065', '2033'] : ['2065', '2050', '2058-A'], taxGroup: false, deficitExercice: null, deficitsReportables: null },
    }),
    doc(1, 'pv_assemblee', 'upload', { legal }),
    doc(2, 'affectation_resultat', 'upload', { legal }),
    doc(3, 'rapport_gestion', 'upload', { legal }),
    doc(4, 'rapport_special', 'upload', { legal: { ...legal, conventions: book.conventions } }),
  ];
}

/** Invented retirement documents, one per country. The totals add up like on a real one. */
function buildPensionDocuments(now: Date): StoredPensionDocument[] {
  const year = now.getFullYear();
  const effective = `${year}-01-01`;
  const side = { savings: 4200, risk: 900, statutory: 60, yearly: 5160, monthly: 430 };
  const firstYear = year - 14;
  const years = Array.from({ length: 13 }, (_, i) => ({
    year: firstYear + i,
    quarters: i === 0 ? 2 : 4,
    points: (i < 2 ? { Ircantec: 40 + i * 20 } : { 'Agirc-Arrco': 90 + i * 6 }) as Record<string, number>,
  }));
  const points: Record<string, number> = {};
  for (const y of years) for (const [scheme, n] of Object.entries(y.points)) points[scheme] = (points[scheme] ?? 0) + n;
  return [
    {
      id: 2, country: 'CH', effective_on: effective, page_count: 0, created_at: now.toISOString(),
      details: {
        country: 'CH', provider: 'AXA', effectiveOn: effective, issuedOn: effective, contract: '1/00000/AA',
        planName: 'Basisvorsorge', planCode: 'A1', foundation: 'AXA Stiftung Berufliche Vorsorge, Winterthur',
        employer: 'Exemple SA', employerAddress: 'Rue de l’Exemple 1, 1200 Genève', name: 'Camille Exemple',
        bornOn: `${year - 40}-05-14`, sex: null, maritalStatus: 'ledig', insuranceNumber: '756.0000.0000.00',
        insuredSince: `${year - 4}-03-01`, retirementOn: `${year + 25}-06-01`, salary: 96000, insuredSalary: 70000, conversionRate: 5,
        withInterest: { rate: 2, pension: 18000, capital: { mandatory: 300000, extra: 60000, total: 360000 } },
        withoutInterest: { pension: { mandatory: 12500, extra: 2500, total: 15000 }, capital: { mandatory: 250000, extra: 50000, total: 300000 } },
        raisedToMinimum: false,
        contributions: { employer: side, employee: side },
        disability: { pension: 28000, child: 5600, waitMonths: 24, waiverMonths: 3 },
        death: { partner: 16800, orphan: 5600, lumpWithPartner: 0, lumpWithoutPartner: 42000 },
        contacts: { phone: null, email: null, agency: null, agencyPhone: null, insurerAddress: null },
        unread: [], unchecked: [],
      },
    },
    {
      id: 1, country: 'FR', effective_on: effective, page_count: 0, created_at: now.toISOString(),
      details: {
        country: 'FR', provider: 'Info Retraite', effectiveOn: effective, issuedOn: effective, quartersRequired: 172,
        quartersRecorded: years.reduce((n, y) => n + y.quarters, 0), points, years, unread: [],
      },
    },
  ];
}

function buildFiscalDocuments(now: Date) {
  const y = now.getFullYear();
  return [
    ...buildCompanyDocuments(1, y - 1, 0, 101), ...buildCompanyDocuments(1, y - 2, 1, 111),
    ...buildCompanyDocuments(2, y - 1, 0, 121), ...buildCompanyDocuments(2, y - 2, 1, 131),
  ];
}

// ---------- Invoices ----------

function buildInvoices(transactions: DemoTx[]) {
  const spending = transactions.filter(t => (t.bank_account_id === 14 || t.bank_account_id === 17)
    && t.amount < 0 && !['prêt', 'impôts', 'salaire', 'frais bancaires'].includes(t.category));
  return spending.flatMap((t, i) => {
    // One purchase in seven has no invoice yet; some invoices still wait for their payment.
    if (i % 7 === 3) return [];
    const vendor = t.label.replace(/^(PRLV|CB|VIR) /, '');
    const ttc = Math.abs(t.amount);
    const ht = round2(ttc / 1.2);
    return [{
      id: 5000 + t.id, company_id: t.bank_account_id === 14 ? 1 : 2, filename: `${t.date}_${slug(vendor)}.pdf`,
      drive_file_id: null, vendor, amount_ht: ht, tva_amount: round2(ttc - ht), tva_rate: 20, date: t.date,
      invoice_number: `F${t.date.slice(0, 4)}-${String(t.id).padStart(4, '0')}`,
      transaction_id: i % 9 === 5 ? null : t.id, match_confidence: 0.96, scanned_at: `${t.date} 18:00:00`,
    }];
  });
}

// ---------- Everything together ----------

export function generateDemoData(now = new Date()) {
  const sync = now.toISOString();
  const y = now.getFullYear();
  const loans = buildLoans(now);
  const loanBalance = (account: number) => -loans.find(l => l.details.bank_account_id === account)!.remaining;

  const account = (id: number, name: string, bank_name: string | null, type: string, balance: number, extra: Record<string, unknown> = {}) => ({
    id, provider: 'powens', provider_account_id: String(99 + id), name, custom_name: null, bank_name, account_number: null, iban: null,
    balance, hidden: 0, type, usage: 'personal', currency: 'EUR', last_sync: sync, blockchain_address: null, blockchain_network: null,
    company_id: null, ...extra,
  });
  const manual = { provider: 'manual', provider_account_id: null };
  const wallet = (currency: string, network: string, address: string) =>
    ({ provider: 'blockchain', provider_account_id: null, subtype: 'crypto', currency, blockchain_network: network, blockchain_address: address });
  const accounts = [
    account(1, 'Compte Courant', 'BNP Paribas', 'checking', 4832.67, { account_number: '00040782195', iban: 'FR7630004008900004078219543' }),
    account(2, 'Compte Joint', 'BNP Paribas', 'checking', 1247.33, { account_number: '00040782196', iban: 'FR7630004008900004078219654' }),
    account(3, 'Livret A', 'BNP Paribas', 'savings', 22950, { account_number: '00040782197' }),
    account(4, 'LDDS', 'BNP Paribas', 'savings', 12000, { account_number: '00040782198' }),
    account(5, 'PEA', 'Crédit Mutuel', 'investment', 18420.55, { custom_name: 'PEA Actions', subtype: 'stocks', account_number: '10293847561' }),
    account(6, 'PER Individuel', 'Crédit Mutuel', 'investment', 8750.2, { subtype: 'other', account_number: '10293847562' }),
    account(7, 'Assurance Vie', 'Crédit Mutuel', 'investment', 35200, { subtype: 'other', account_number: '10293847563' }),
    account(8, 'Prêt appartement', 'BNP Paribas', 'loan', loanBalance(8), { account_number: '00040782199' }),
    account(9, 'Revolut', 'Revolut', 'checking', 842.15, manual),
    account(10, 'eToro Portfolio', 'eToro', 'investment', 5340, { ...manual, subtype: 'stocks' }),
    account(11, 'Ledger BTC', null, 'investment', 0.847, wallet('BTC', 'bitcoin', 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4')),
    account(12, 'MetaMask ETH', null, 'investment', 3.21, wallet('ETH', 'ethereum', '0x742d35Cc6634C0532925a3b844Bc9e7595f2bD18')),
    account(13, 'MetaMask SOL', null, 'investment', 42.5, wallet('SOL', 'solana', '7YQf9h7Q8r4JgLrZr2f9d2rV7qJ5mH2WvA9xq5u8s3Pn')),
    account(14, 'Compte Pro SCI', 'BNP Paribas', 'checking', 12580.4, { usage: 'professional', company_id: 1, account_number: '00040782200', iban: 'FR7630004008900004078220076' }),
    account(15, 'Prêt studio', 'Crédit Agricole', 'loan', loanBalance(15)),
    account(16, 'Prêt bureau Montreuil', 'CIC', 'loan', loanBalance(16), { usage: 'professional', company_id: 1 }),
    account(17, 'Compte Pro TechVision', 'Qonto', 'checking', 41280.9, { usage: 'professional', company_id: 2 }),
  ];

  const connections = [
    { id: 1, status: 'active', provider_name: 'BNP Paribas', created_at: `${daysAgo(now, 380)} 10:30:00` },
    { id: 2, status: 'active', provider_name: 'Crédit Mutuel', created_at: `${daysAgo(now, 350)} 14:20:00` },
    { id: 3, status: 'active', provider_name: 'Qonto', created_at: `${daysAgo(now, 300)} 09:10:00` },
  ];
  const companies = [
    { id: 1, user_id: 1, siren: '901234567', name: 'SCI Les Tilleuls', address: '15 Rue des Lilas 93160 Noisy-le-Grand', naf_code: '68.20A', capital: 1000, legal_form: 'SCI', siret: '90123456700015', tva_number: 'FR32901234567', rcs: '901234567 R.C.S. Bobigny', date_creation: '2020-06-15', city: 'Noisy-le-Grand', postal_code: '93160', created_at: `${daysAgo(now, 380)} 10:30:00` },
    { id: 2, user_id: 1, siren: '912345678', name: 'TechVision SAS', address: "42 Avenue de l'Innovation 75008 Paris", naf_code: '62.01Z', capital: 10000, legal_form: 'SAS', siret: '91234567800012', tva_number: 'FR55912345678', rcs: '912345678 R.C.S. Paris', date_creation: '2023-03-01', city: 'Paris', postal_code: '75008', created_at: `${daysAgo(now, 350)} 09:00:00` },
  ];

  // The apartment and the studio each have a tag, to show money in and out per property.
  const tags = [{ id: 1, name: 'Maison 1' }, { id: 2, name: 'Maison 2' }];
  const transactions = buildTransactions(now).map(t =>
    (tags.some(tag => tag.id === t.asset_id) ? { ...t, tag_links: `${t.asset_id}:1` } : t));
  const gain = (price: number, value: number) => ({
    pnl: value - price, pnl_percent: Math.round(((value - price) / price) * 1000) / 10,
  });
  const valued = { current_value_date: daysAgo(now, 40), estimation_date: daysAgo(now, 25) };
  const noProperty = { address: null, citycode: null, latitude: null, longitude: null, surface: null, property_type: null, estimated_value: null, estimated_price_m2: null, property_usage: null };
  const assets = [
    {
      id: 1, user_id: 1, type: 'real_estate', name: 'Appartement Noisy-le-Grand', purchase_price: 245000, notary_fees: 18400, travaux: 12000,
      purchase_date: '2021-03-15', current_value: 280000, ...valued, linked_loan_account_id: 8, loan_name: 'Prêt appartement', loan_balance: loanBalance(8),
      notes: 'T3 65m², 3ème étage, parking', address: '15 Rue des Lilas 93160 Noisy-le-Grand', citycode: '93051', latitude: 48.8485, longitude: 2.5521,
      surface: 65, property_type: 'Appartement', estimated_value: 267500, estimated_price_m2: 4115, property_usage: 'principal', monthly_rent: null, tenant_name: null,
      costs: [
        { id: 1, label: 'Charges copropriété', amount: 180, frequency: 'monthly' },
        { id: 2, label: 'Taxe foncière', amount: 1200, frequency: 'yearly' },
        { id: 3, label: 'Assurance habitation', amount: 28, frequency: 'monthly' },
      ],
      revenues: [], monthly_costs: 308, monthly_revenues: 0, ...gain(245000, 280000), usage: 'personal', company_id: null,
    },
    {
      id: 2, user_id: 1, type: 'real_estate', name: 'Studio Paris 11e', purchase_price: 198000, notary_fees: 15100, travaux: 9500,
      purchase_date: '2022-08-02', current_value: 226000, ...valued, linked_loan_account_id: 15, loan_name: 'Prêt studio', loan_balance: loanBalance(15),
      notes: 'Investissement locatif meublé', address: '22 Rue Oberkampf 75011 Paris', citycode: '75111', latitude: 48.8654, longitude: 2.3782,
      surface: 27, property_type: 'Appartement', estimated_value: 223400, estimated_price_m2: 8274, property_usage: 'rented_short', monthly_rent: STUDIO_RENT, tenant_name: null,
      costs: [
        { id: 4, label: 'Charges', amount: 95, frequency: 'monthly' },
        { id: 5, label: 'Assurance PNO', amount: 22, frequency: 'monthly' },
        { id: 8, label: 'Taxe foncière', amount: 780, frequency: 'yearly' },
      ],
      revenues: [{ id: 1, label: 'Loyers courte durée', amount: STUDIO_RENT, frequency: 'monthly' }],
      monthly_costs: 182, monthly_revenues: STUDIO_RENT, ...gain(198000, 226000), usage: 'personal', company_id: null,
    },
    {
      id: 3, user_id: 1, type: 'vehicle', name: 'Tesla Model 3', purchase_price: 43500, purchase_date: '2023-10-12', current_value: 28900, ...valued,
      ...noProperty, estimation_date: null, linked_loan_account_id: null, loan_name: null, loan_balance: null, notes: 'Version Grande Autonomie',
      monthly_rent: null, tenant_name: null, costs: [{ id: 6, label: 'Assurance auto', amount: 92, frequency: 'monthly' }],
      revenues: [], monthly_costs: 92, monthly_revenues: 0, ...gain(43500, 28900), usage: 'personal', company_id: null,
    },
    {
      id: 5, user_id: 1, type: 'valuable', name: 'Montre automatique', purchase_price: 4200, purchase_date: '2022-12-10', current_value: 4900, ...valued,
      ...noProperty, estimation_date: null, linked_loan_account_id: null, loan_name: null, loan_balance: null, notes: 'Avec boîte et papiers',
      monthly_rent: null, tenant_name: null, costs: [], revenues: [], monthly_costs: 0, monthly_revenues: 0, ...gain(4200, 4900), usage: 'personal', company_id: null,
    },
    {
      id: 4, user_id: 1, type: 'real_estate', name: 'Bureau Montreuil', purchase_price: 185000, notary_fees: 14200, travaux: 6000,
      purchase_date: '2024-01-20', current_value: 195000, ...valued, linked_loan_account_id: 16, loan_name: 'Prêt bureau Montreuil', loan_balance: loanBalance(16),
      notes: 'Local commercial 45m²', address: '8 Rue de Paris 93100 Montreuil', citycode: '93048', latitude: 48.8567, longitude: 2.4388,
      surface: 45, property_type: 'Local commercial', estimated_value: 192000, estimated_price_m2: 4267, property_usage: 'rented_long', monthly_rent: 1800, tenant_name: 'Atelier graphique Mercier',
      costs: [
        { id: 7, label: 'Charges', amount: 150, frequency: 'monthly' },
        { id: 9, label: 'Taxe foncière', amount: 1690, frequency: 'yearly' },
      ],
      revenues: [], monthly_costs: 291, monthly_revenues: 1800, ...gain(185000, 195000), usage: 'professional', company_id: 1,
    },
  ];

  const position = (id: number, bank_account_id: number, label: string, isin_code: string | null, quantity: number, unit_price: number, unit_value: number) => {
    const acc = accounts.find(a => a.id === bank_account_id)!;
    const valuation = round2(quantity * unit_value);
    const cost = quantity * unit_price;
    return {
      id, bank_account_id, account_name: acc.name, account_custom_name: acc.custom_name, label, isin_code, quantity, unit_price, unit_value,
      valuation, diff: round2(valuation - cost), diff_percent: round2(((valuation - cost) / cost) * 100), currency: 'EUR',
    };
  };
  const investments = [
    position(1, 5, 'Air Liquide', 'FR0000120073', 22, 145, 171),
    position(2, 5, 'LVMH', 'FR0000121014', 4, 668, 612),
    position(3, 5, 'TotalEnergies', 'FR0000120271', 45, 51.3, 57.2),
    position(4, 5, 'Amundi MSCI World ETF', 'LU1681043599', 17, 441, 528),
    position(5, 6, 'Fonds Horizon Retraite', null, 625, 12.4, 14),
    position(6, 7, 'Fonds en euros', null, 24640, 0.94, 1),
    position(7, 7, 'ETF Euro Stoxx 50', null, 220, 41.5, 48),
    position(8, 10, 'NVIDIA', 'US67066G1040', 18, 118, 148),
    position(9, 10, 'Microsoft', 'US5949181045', 5, 371, 412),
    position(10, 10, 'Tesla', 'US88160R1014', 2, 322, 308),
    position(11, 11, 'Bitcoin', null, 0.847, 38500, CRYPTO_EUR.BTC),
    position(12, 12, 'Ethereum', null, 3.21, 2150, CRYPTO_EUR.ETH),
    position(13, 13, 'Solana', null, 42.5, 61, CRYPTO_EUR.SOL),
  ];

  return {
    accounts, connections, companies, transactions, tags, tag_rules: [], investments, assets,
    loan_details: loans.map(l => l.details),
    loan_notifications: [{ loan_id: 8, loan_name: 'Prêt appartement', milestone: 20, repaid_pct: 20 }],
    preferences: { onboarded: 1, display_currency: 'EUR', crypto_display: 'native', kozy_enabled: 0 },
    recurring: buildRecurring(now, transactions),
    income: buildIncome(now),
    payslips: buildPayslips(now),
    fiscal: buildFiscal(now),
    fiscal_documents: buildFiscalDocuments(now),
    pension_documents: buildPensionDocuments(now),
    invoices: buildInvoices(transactions),
    drive: { connected: true, folder_id: 'demo-root', folder_path: 'Konto/Demo' },
    drive_mappings: {
      payslips: { folder_id: 'demo-payslips', folder_path: 'Konto/Demo/Bulletins de paie' },
      ...Object.fromEntries([now.getFullYear(), now.getFullYear() - 1].flatMap(year => [
        [`invoices_${year}_1`, { folder_id: 'demo-sci', folder_path: 'Konto/Demo/Factures SCI Les Tilleuls' }],
        [`invoices_${year}_2`, { folder_id: 'demo-tech', folder_path: 'Konto/Demo/Factures TechVision' }],
      ])),
    } as Record<string, { folder_id: string; folder_path: string | null }>,
    api_keys: [
      { id: 1, name: 'Assistant personnel', key_prefix: 'demo_7f3a', scope: 'personal', created_at: `${daysAgo(now, 120)} 09:00:00`, last_used_at: `${daysAgo(now, 1)} 08:15:00`, active: 1 },
    ],
    integrations: { smoobu_api_key: null },
    last_report: null as any,
    demo_year: y,
  };
}

export type DemoData = ReturnType<typeof generateDemoData> & Record<string, any>;
