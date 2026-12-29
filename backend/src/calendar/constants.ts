/** Built-in French deadlines, patterns and matching windows. */

export interface TemplateDefinition {
  key: string;
  scope: 'personal' | 'company';
  months: number[];
  day: number;
  /** Bank label of the payment. */
  pattern: RegExp;
  /** Only for entities that own a property. */
  needsProperty?: boolean;
  /** An SCI is usually taxed in the hands of its partners: off unless enabled. */
  offForSci?: boolean;
}

export const DEADLINE_TEMPLATES: TemplateDefinition[] = [
  { key: 'ir_declaration', scope: 'personal', months: [5], day: 25, pattern: /(?!)/ },
  { key: 'ir_solde', scope: 'personal', months: [9], day: 25, pattern: /SOLDE.*(IMPOT|\bIR\b)|IMPOT.*SOLDE/i },
  { key: 'is_acompte', scope: 'company', months: [3, 6, 9, 12], day: 15, pattern: /ACOMPTE.*(\bIS\b|IMPOT.*SOCIETE)/i, offForSci: true },
  { key: 'is_solde', scope: 'company', months: [5], day: 15, pattern: /SOLDE.*(\bIS\b|IMPOT.*SOCIETE)/i, offForSci: true },
  { key: 'tva', scope: 'company', months: [1, 4, 7, 10], day: 19, pattern: /\bTVA\b/i, offForSci: true },
  { key: 'cfe', scope: 'company', months: [12], day: 15, pattern: /\bCFE\b|COTISATION FONCIERE/i, offForSci: true },
  { key: 'taxe_fonciere', scope: 'personal', months: [10], day: 15, pattern: /TAXE\s+FONC/i, needsProperty: true },
  { key: 'taxe_fonciere', scope: 'company', months: [10], day: 15, pattern: /TAXE\s+FONC/i, needsProperty: true },
];

export const PROPERTY_TAX_COST_RE = /fonci/i;
export const LOAN_LABEL_RE = /pr[eê]t|cr[eé]dit|emprunt/i;
export const DIVIDEND_RE = /\b(DIVIDENDES?|COUPONS?)\b/i;

/** Days before and after a due date in which a bank movement can settle it. */
export const WINDOWS = {
  loan: { before: 5, after: 10 },
  rent: { before: 7, after: 12 },
  charge: { before: 5, after: 10 },
  deadline: { before: 20, after: 10 },
  subscription: { before: 7, after: 10 },
};

/** Days a bank movement may take to show up before an event counts as late. */
export const LATE_GRACE_DAYS = 3;
/** Last day of each channel's payment window, from arrival (Airbnb) or departure. */
export const PAYOUT_DUE = {
  AIRBNB: { anchor: 'arrival', expected: 1, latest: 6 },
  BOOKING: { anchor: 'departure', expected: 8, latest: 17 },
} as const;
