// Row model for the Synthèse patrimoine card: flattens the /api/dashboard payload
// into one line per holding, with the type names and colours used on that page.

export const TYPE_COLORS: Record<string, string> = {
  checking: '#8fb4ff',
  savings: '#5fd0d6',
  investment: '#b79cff',
  crypto: '#f0a35e',
  loan: '#ff9a70',
  real_estate: '#6fd3a2',
  vehicle: '#f3c46b',
  valuable: '#f29cc3',
  other: '#9a9aa3',
};

export const TYPE_LABELS: Record<string, string> = {
  checking: 'Comptes courants',
  savings: 'Épargne',
  investment: 'Investissements',
  crypto: 'Crypto',
  loan: 'Emprunts',
  real_estate: 'Immobilier',
  vehicle: 'Véhicules',
  valuable: 'Objets de valeur',
  other: 'Autres',
};

const PROPERTY_USAGE_LABELS: Record<string, string> = {
  principal: 'Résidence principale',
  rented_long: 'Bien locatif',
  rented_short: 'Location saisonnière',
  vacant: 'Bien vacant',
};

export const DEFAULT_COLOR = '#6b7280';

export type Side = 'actif' | 'passif';

export interface PatrimoineRow {
  id: string;
  kind: 'asset' | 'account' | 'loan';
  /** Matches holding_snapshots.holding_key, or null for synthetic rows. */
  holdingKey: string | null;
  name: string;
  subtitle: string | null;
  typeKey: string;
  typeLabel: string;
  institution: string | null;
  /** Always in EUR; the display-currency conversion happens at render time. */
  value: number;
  nativeValue: number | null;
  nativeCurrency: string | null;
  gain: number | null;
  gainPercent: number | null;
  side: Side;
}

interface DashAccount {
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

interface DashAsset {
  id: number;
  type: string;
  name: string;
  currentValue: number;
  loanBalance: number;
  /** The linked loan's account id; that loan is usually listed under accounts too. */
  linkedLoanId?: number | null;
  address?: string | null;
  propertyUsage?: string | null;
  acquisitionCost?: number | null;
  gain?: number | null;
  gainPercent?: number | null;
}

export interface BuildOptions {
  accountsByType: Record<string, DashAccount[]>;
  assets: DashAsset[];
  /** Net folds each asset's linked loan into its own value, as the rest of the page does. */
  showNet: boolean;
  hideCrypto: boolean;
}

/** One row per account and per asset, split into actif / passif. */
export function buildPatrimoineRows({
  accountsByType, assets, showNet, hideCrypto,
}: BuildOptions): PatrimoineRow[] {
  const rows: PatrimoineRow[] = [];
  // A linked loan must count once: inside its asset in net mode, as its own account in gross mode.
  const linkedLoanIds = new Set((assets || []).map(a => a.linkedLoanId).filter(id => id != null));
  const listedLoanIds = new Set((accountsByType?.loan || []).map(a => a.id));

  for (const [type, list] of Object.entries(accountsByType || {})) {
    for (const a of list || []) {
      const isCrypto = a.subtype === 'crypto';
      if (isCrypto && hideCrypto) continue;

      // Loans are the passif side; their balances are stored negative.
      const isLoan = type === 'loan';
      if (isLoan && showNet && linkedLoanIds.has(a.id)) continue;
      const typeKey = isCrypto ? 'crypto' : type;
      // Already in EUR from /api/dashboard; formatCurrency converts once at render.
      const value = a.balance;
      if (value === 0) continue;

      const native = a.nativeBalance ?? null;
      const nativeCurrency = a.nativeCurrency ?? null;
      // Only worth showing a second line when it differs from what we already display.
      const showNative = native != null && nativeCurrency != null && nativeCurrency !== 'EUR';

      rows.push({
        id: `account-${a.id}`,
        kind: isLoan ? 'loan' : 'account',
        holdingKey: `account:${a.id}`,
        name: a.name,
        subtitle: a.bankName || TYPE_LABELS[typeKey] || null,
        typeKey,
        typeLabel: TYPE_LABELS[typeKey] || typeKey,
        institution: a.bankName || null,
        value: isLoan ? Math.abs(value) : value,
        nativeValue: showNative ? native : null,
        nativeCurrency: showNative ? nativeCurrency : null,
        gain: a.gain ?? null,
        gainPercent: a.gainPercent ?? null,
        side: isLoan ? 'passif' : 'actif',
      });
    }
  }

  for (const asset of assets || []) {
    // loanBalance is negative; in net mode it reduces the asset's own value.
    const value = showNet ? asset.currentValue + asset.loanBalance : asset.currentValue;
    const typeKey = asset.type || 'other';
    if (value !== 0) {
      rows.push({
        id: `asset-${asset.id}`,
        // Worth less than its loan: what is left is a debt.
        kind: value < 0 ? 'loan' : 'asset',
        holdingKey: `asset:${asset.id}`,
        name: asset.address || asset.name,
        subtitle: asset.propertyUsage
          ? PROPERTY_USAGE_LABELS[asset.propertyUsage] || null
          : TYPE_LABELS[typeKey] || null,
        typeKey,
        typeLabel: TYPE_LABELS[typeKey] || typeKey,
        institution: null,
        value: Math.abs(value),
        nativeValue: null,
        nativeCurrency: null,
        gain: asset.gain ?? null,
        gainPercent: asset.gainPercent ?? null,
        side: value < 0 ? 'passif' : 'actif',
      });
    }

    // In brut mode the linked loan stands on its own as a passif line, unless its account already does.
    if (!showNet && asset.loanBalance && !(asset.linkedLoanId != null && listedLoanIds.has(asset.linkedLoanId))) {
      rows.push({
        id: `asset-loan-${asset.id}`,
        kind: 'loan',
        holdingKey: null,
        name: `Emprunt — ${asset.address || asset.name}`,
        subtitle: TYPE_LABELS.loan,
        typeKey: 'loan',
        typeLabel: TYPE_LABELS.loan,
        institution: null,
        value: Math.abs(asset.loanBalance),
        nativeValue: null,
        nativeCurrency: null,
        gain: null,
        gainPercent: null,
        side: 'passif',
      });
    }
  }

  return rows;
}

export interface PatrimoineSection {
  kind: PatrimoineRow['kind'];
  rows: PatrimoineRow[];
  total: number;
}

/** Split rows into assets, accounts and loans, largest first, keeping only rows that match the search. */
export function sectionRows(rows: PatrimoineRow[], search = ''): PatrimoineSection[] {
  const q = search.trim().toLowerCase();
  const matches = rows.filter(r => !q || `${r.name} ${r.subtitle ?? ''}`.toLowerCase().includes(q));
  return (['asset', 'account', 'loan'] as const)
    .map(kind => {
      const list = matches.filter(r => r.kind === kind).sort((a, b) => b.value - a.value);
      return { kind, rows: list, total: list.reduce((sum, r) => sum + r.value, 0) };
    })
    .filter(section => section.rows.length > 0);
}
