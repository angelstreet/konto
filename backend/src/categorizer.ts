import { normalizeLabel } from './normalizer.js';

export interface CategoryResult {
  category: string;
  icon: string;
  color: string;
}

export interface CategoryMeta {
  icon: string;
  color: string;
}

export const CATEGORY_META: Record<string, CategoryMeta> = {
  'alimentation': { icon: '🛒', color: '#84cc16' },
  'logement': { icon: '🏠', color: '#22c55e' },
  'loyer': { icon: '🏠', color: '#16a34a' },
  'location courte durée': { icon: '🏠', color: '#0891b2' },
  'pension': { icon: '🤝', color: '#0f766e' },
  'charges/syndic': { icon: '🏘️', color: '#059669' },
  'électricité': { icon: '⚡', color: '#eab308' },
  'gaz': { icon: '🔥', color: '#f59e0b' },
  'eau': { icon: '💧', color: '#38bdf8' },
  'énergie': { icon: '⚡', color: '#eab308' },
  'assurance': { icon: '🛡️', color: '#3b82f6' },
  'assurance emprunteur': { icon: '🛡️', color: '#1d4ed8' },
  'prêt': { icon: '🏦', color: '#0ea5e9' },
  'telecom': { icon: '📱', color: '#a855f7' },
  'impôts': { icon: '🏛️', color: '#ef4444' },
  'logiciels pro': { icon: '💻', color: '#6366f1' },
  'frais bancaires': { icon: '🏦', color: '#78716c' },
  'auto': { icon: '🚗', color: '#f97316' },
  'transport': { icon: '🚆', color: '#14b8a6' },
  'loisirs': { icon: '🎬', color: '#6366f1' },
  'shopping': { icon: '🛍️', color: '#ec4899' },
  'santé': { icon: '🩺', color: '#ef4444' },
  'investissement': { icon: '📈', color: '#0ea5e9' },
  'immobilier': { icon: '🏘️', color: '#059669' },
  'juridique': { icon: '⚖️', color: '#dc2626' },
  'services': { icon: '📄', color: '#8b5cf6' },
  'virement': { icon: '💸', color: '#6b7280' },
  'retrait': { icon: '💵', color: '#a3a3a3' },
  'prélèvement': { icon: '📋', color: '#6b7280' },
  'autre': { icon: '❓', color: '#9ca3af' },
};

export const UNCATEGORIZED_CATEGORY = 'autre';

export function categoryMeta(category: string): CategoryMeta {
  return CATEGORY_META[category] || { icon: '❓', color: '#9ca3af' };
}

export function listCategories(): Array<{ name: string; icon: string; color: string }> {
  return Object.entries(CATEGORY_META).map(([name, meta]) => ({ name, icon: meta.icon, color: meta.color }));
}

export interface SystemRule {
  id: string;
  pattern: RegExp;
  category: string;
  scope: 'all' | 'personal' | 'professional';
  priority: number;
}

/**
 * Seeded system rules, evaluated in order. Specific patterns come before
 * generic ones so broad prefixes (PAIEMENT CB, PRLV, FACTURE) never swallow a
 * more precise merchant or contract.
 */
export const SYSTEM_RULES: SystemRule[] = [
  // Assurance emprunteur before prêt (labels carry both "ASSURANCE" and "PRET").
  { id: 'sys-assurance-emprunteur', pattern: /ASSURANCE\s+(?:EMPRUNTEUR|PRET|CREDIT|DELEGATION)|EMPRUNTEUR\b|\bADI\b/, category: 'assurance emprunteur', scope: 'all', priority: 95 },
  // Generic assurance before logement: "ASSURANCE HABITATION" is insurance.
  { id: 'sys-assurance', pattern: /\bAXA\b|\bMAIF\b|\bALLIANZ\b|\bMACIF\b|\bMMA\b|\bASSURANCE\b|\bMUTUELLE\b|\bAPRIL\b|\bAVIVA\b|\bGENERALI\b|\bGROUPAMA\b|\bCNP\b|\bMATMUT\b|\bHARMONIE\b|\bMGEN\b|\bSWISSLIFE\b|\bSURAVENIR\b|\bPREDICA\b/, category: 'assurance', scope: 'all', priority: 90 },
  // Home-insurance policy debits (HABITATION BQ<policy digits>, ASSURANCE HABITATION).
  // Priority stays below impôts (82) so TAXE HABITATION is never swallowed.
  { id: 'sys-assurance-habitation', pattern: /\bASSURANCE\s+HABITATION\b|\bHABITATION\s+BQ\d+/, category: 'assurance', scope: 'all', priority: 81 },
  // Loan instalments and mortgages.
  { id: 'sys-pret', pattern: /ECHEANCE\s+PRET|ECH\s*PRET|PRET\s+IMMOBILIER|PRET\s+IMM\b|PRET\s+PERSO|PRET\s+ETUDIANT|CREDIT\s+FONCIER|PLV\s+PARTIEL\s+ECH|REMBOURSEMENT\s+(?:PRET|CREDIT)|\bLOAN\b|\bMORTGAGE\b|\bECHEANCE\b.*\bPRET\b/, category: 'prêt', scope: 'all', priority: 88 },
  // Child support / pension alimentaire is its own category, never rent.
  { id: 'sys-pension', pattern: /\bPENSION\b|\bCHILD\s+SUPPORT\b/, category: 'pension', scope: 'all', priority: 86 },
  // Rent.
  { id: 'sys-loyer', pattern: /\bLOYER\b|\bKEYLIA\b/, category: 'loyer', scope: 'all', priority: 85 },
  // Co-ownership charges / property manager (copro charges -> charges/syndic).
  { id: 'sys-charges-syndic', pattern: /\bCOPRO\b|COPROPRIETE|CHARGES\s+COPRO|\bSYNDIC\b|\bFONCIA\b|\bNEXITY\b|\bORPI\b|\bSELOGER\b|CONCIERGERIE/, category: 'charges/syndic', scope: 'all', priority: 84 },
  // Generic housing (never matches HABITATION alone; TAXE HABITATION is impôts).
  { id: 'sys-logement', pattern: /\bLOGEMENT\b|RESIDENCE\s+PRINCIPALE/, category: 'logement', scope: 'all', priority: 40 },
  // Taxes and public contributions.
  { id: 'sys-impots', pattern: /DIRECTION\s+GENERALE|IMPOTS|DGFIP|TRESOR\s+PUBLIC|AMENDES?|IMP[OÔ]T|PREL\.?OBL|PREL\.?SOC|URSSAF|TAXE\s+(?:FONCIERE|HABITATION)|FINANCES\s+PUBLIQUES|DOUANES|CUSTOMS/, category: 'impôts', scope: 'all', priority: 82 },
  // Energy split by utility.
  { id: 'sys-electricite', pattern: /\bEDF\b|ELECTRICITE\s+DE\s+FRANCE|ELECTRICITE|DIRECT\s+ENERGIE|EKWATEUR|OHM\s+ENERGIE|OCTOPUS\s+ENERGY|ENGIE\s+ELECTRICITE|TOTALENERGIES\s+ELECTRICITE/, category: 'électricité', scope: 'all', priority: 80 },
  { id: 'sys-gaz', pattern: /\bENGIE\b|\bGRDF\b|\bGDF\b|\bGAZ\b|TOTALENERGIES|\bANTARGAZ\b|\bPRIMAGAZ\b|\bBUTAGAZ\b/, category: 'gaz', scope: 'all', priority: 79 },
  { id: 'sys-eau', pattern: /\bVEOLIA\b|\bSAUR\b|\bSUEZ\b|\bEAU\b|EAU\s+DE|LYONNAISE\s+DES\s+EAUX|RESEAU\s+DES\s+EAUX|\bSDE\b/, category: 'eau', scope: 'all', priority: 78 },
  { id: 'sys-energie', pattern: /\bENERGIE\b|\bENERGY\b/, category: 'énergie', scope: 'all', priority: 77 },
  // Telecom.
  { id: 'sys-telecom', pattern: /BOUYGUES|SFR\b|\bFREE\b|FREE\s+MOBILE|\bORANGE\b|TELECOM|NUMERICABLE|BYTEL|SOSH|RED\s+BY\s+SFR|B&YOU/, category: 'telecom', scope: 'all', priority: 75 },
  // Guest stays booked through a platform.
  { id: 'sys-location-courte-duree', pattern: /AIRBNB|BOOKING\.COM|ABRITEL|LODGIS/, category: 'location courte durée', scope: 'all', priority: 74 },
  // Professional SaaS, booking software and web hosting — must run before shopping so card payments keep the merchant.
  { id: 'sys-logiciels-pro', pattern: /MICROSOFT|OFFICE\s*365|GOOGLE\s+WORKSPACE|GOOGLE\s+CLOUD|GSUITE|\bAWS\b|AMAZON\s+WEB|OVH|SCALEWAY|GITHUB|GITLAB|SLACK|NOTION|FIGMA|ATLASSIAN|JIRA|CONFLUENCE|OPENAI|ANTHROPIC|\bCLAUDE\b|ADOBE|STRIPE|HUBSPOT|SALESFORCE|TWILIO|VERCEL|NETLIFY|DATADOG|SENTRY|ZOHO|DROPBOX|LINKEDIN|ZOOM|DOCUSIGN|PENNYLANE|QONTO|SHINE|SQUARE|HOLDED|SILAE|ACCOMPLIS|SWILE|MIRO|ASANA|TRELLO|LINEAR|SUPABASE|CLOUDFLARE|HEROKU|APPLE\.COM\/BILL|ICLOUD|MICROSOFT\s*365|\bCURSOR\b|SMOOBU|HERBERGEMENT|HEBERGEMENT|\bHOSTING\b|GANDI|INFOMANIAK|HETZNER|DIGITALOCEAN|LINODE/, category: 'logiciels pro', scope: 'all', priority: 72 },
  // Bank fees.
  { id: 'sys-frais-bancaires', pattern: /COTISATION|TENUE\s+DE\s+COMPTE|COMMISSION\s+D'?INTERVENTION|FRAIS\s+CONVENTION|FRAIS\s+PAIE\s+CB|F\s*COTIS|FRAIS\s+GESTION|FRAIS\s+DE\s+TENUE|FRAIS\s+DOSSIER|FACT\s+SGT|FACTURE\s+SGT|\bSGT\b|FRAIS\s+BANCAIRES|AGIOS|INTERETS\s+DEBITEURS/, category: 'frais bancaires', scope: 'all', priority: 70 },
  // Auto.
  { id: 'sys-auto', pattern: /AUTOMOBILE|DIAC|HERTZ|SIXT|AUTOLIB|CARGLASS|EUROPCAR|RENAULT|PEUGEOT|TOYOTA|LEASEPLAN|ARVAL|NORDAUTO|MAIF\s+AUTO/, category: 'auto', scope: 'all', priority: 68 },
  // Groceries (word boundaries keep PICARDIE out of PICARD).
  { id: 'sys-alimentation', pattern: /CARREFOUR|LECLERC|LIDL|AUCHAN|MONOPRIX|INTERMARCHE|\bCASINO\b|FRANPRIX|\bPICARD\b|NATURALIA|BIOCOOP|\bCORA\b|SYSTEME\s+U|SUPER\s+U|\bMATCH\b|GRAND\s+FRAIS/, category: 'alimentation', scope: 'all', priority: 65 },
  // Transport.
  { id: 'sys-transport', pattern: /\bSNCF\b|\bRATP\b|\bUBER\b|\bBOLT\b|\bTIER\b|TRANSDEV|KEOLIS|FLIXBUS|OUIGO|BLABLACAR|\bLIME\b|\bBIRD\b|CITYSCOOT|KAPTEN/, category: 'transport', scope: 'all', priority: 64 },
  // Leisure / subscriptions.
  { id: 'sys-loisirs', pattern: /NETFLIX|SPOTIFY|DISNEY|CANAL\+?|DEEZER|AMAZON\s+PRIME|YOUTUBE|STEAM|PLAYSTATION|XBOX|FNAC\s+SPECTACLES|APPLE\s+(?:MUSIC|TV|ONE|ARCADE|ICLOUD)/, category: 'loisirs', scope: 'all', priority: 62 },
  // Shopping (specific merchants only — no bare PAIEMENT CB catch-all).
  { id: 'sys-shopping', pattern: /AMAZON|FNAC|CDISCOUNT|DARTY|BOULANGER|LA\s+REDOUTE|ZALANDO|\bASOS\b|SHEIN|\bIKEA\b|DECATHLON|\bZARA\b|H&M|KIABI|\bNIKE\b|\bADIDAS\b|PRIMARK|UNIQLO|CELIO|\bJULES\b/, category: 'shopping', scope: 'all', priority: 60 },
  // Health.
  { id: 'sys-sante', pattern: /PHARMACIE|DOCTOLIB|\bCPAM\b|\bAMELI\b|HOPITAL|CLINIQUE|MEDECIN|DENTISTE|OPTICIEN|LABORATOIRE|MUTUELLE\s+SANTE/, category: 'santé', scope: 'all', priority: 58 },
  // Investments.
  { id: 'sys-investissement', pattern: /ACHAT.*BOURSE|BOURSE.*TITRES|ARBITRAGE|EQUILIBRAGE/, category: 'investissement', scope: 'all', priority: 55 },
  // Investment / crypto / savings purchases and transfers.
  { id: 'sys-investissement-achat', pattern: /\bACHAT\s+(?:CRYPTO(?:MONNAIES?)?|ACTIONS?|(?:BTC|ETH|SOL|USDC|USDT|XRP|ADA|AVAX|DOT|MATIC|POL|LTC|BCH|DOGE|BNB|LINK|ATOM|XLM|ALGO|UNI|AAVE|EURC|XTZ|NEAR|FIL|APT|ARB|OP|SUI|TON))\b/, category: 'investissement', scope: 'all', priority: 55 },
  { id: 'sys-investissement-versement', pattern: /\bVERSEMENT\b.*(?:\bPER\b|COMPTE\s+TITRES?|\bESSENTIEL\b)|COMPTE\s+TITRE\s+ORDINAIRE/, category: 'investissement', scope: 'all', priority: 55 },
  // Interest and dividends (below frais bancaires 70 so INTERETS DEBITEURS stays a bank fee).
  { id: 'sys-investissement-interets', pattern: /\bINTERETS?\b(?!\s+DEBITEURS?)|\bDIVIDENDES?\b/, category: 'investissement', scope: 'all', priority: 54 },
  // Real estate management.
  { id: 'sys-immobilier', pattern: /GESTIONNAIRE|AGENCE\s+IMMO|GESTION\s+IMMO/, category: 'immobilier', scope: 'all', priority: 52 },
  // Legal.
  { id: 'sys-juridique', pattern: /HUISSIER|AVOCAT|NOTAIRE|TRIBUNAL/, category: 'juridique', scope: 'all', priority: 50 },
  // Invoices / services (FACT SGT was handled by bank fees above).
  { id: 'sys-services', pattern: /FACTURE(?!\s+SGT)/, category: 'services', scope: 'all', priority: 45 },
  // Transfers.
  { id: 'sys-virement', pattern: /VIR\s+SEPA|VIR\s+INST|VIREMENT|\bVIR\b|VIR\/|COMPTE\s+COURANT|VIR\s+C\/C/, category: 'virement', scope: 'all', priority: 35 },
  // Cash withdrawal.
  { id: 'sys-retrait', pattern: /RETRAIT\s+DAB|RETRAIT/, category: 'retrait', scope: 'all', priority: 30 },
];

export interface RuleContext {
  override?: string | null;
  userRules?: Array<{
    id?: number;
    pattern: string;
    match_type?: string;
    matchType?: string;
    category: string;
    scope?: string | null;
    priority?: number | null;
    source?: string | null;
    asset_id?: number | null;
  }>;
  counterpartyDefault?: string | null;
  usage?: string | null;
}

export interface ClassifiedTransaction extends CategoryResult {
  source: 'override' | 'user_rule' | 'counterparty' | 'system_rule' | 'fallback';
}

export function normalizeText(input: string): string {
  return String(input || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function scopeMatches(ruleScope: string | null | undefined, usage: string | null | undefined): boolean {
  if (!ruleScope || ruleScope === 'all' || ruleScope === '') return true;
  if (!usage) return true;
  const normalizedScope = ruleScope === 'perso' ? 'personal' : ruleScope === 'pro' ? 'professional' : ruleScope;
  return normalizedScope === usage;
}

function safeRegex(pattern: string): RegExp | null {
  try {
    return new RegExp(pattern, 'i');
  } catch {
    return null;
  }
}

function userRuleMatches(
  rule: NonNullable<RuleContext['userRules']>[number],
  rawUpper: string,
  normalizedText: string,
  normKey: string,
  normFull: string,
): boolean {
  const type = (rule.match_type || rule.matchType || 'contains').toLowerCase();
  const pattern = rule.pattern || '';
  if (!pattern) return false;
  if (type === 'regex') {
    const re = safeRegex(pattern);
    return !!re && (re.test(rawUpper) || re.test(normKey) || re.test(normFull) || re.test(normalizedText));
  }
  const p = normalizeText(pattern);
  if (!p) return false;
  if (type === 'equals' || type === 'exact') {
    return normalizedText === p || normKey === p || normFull === p;
  }
  if (type === 'prefix' || type === 'starts_with' || type === 'startswith') {
    return normKey.startsWith(p) || normFull.startsWith(p) || normalizedText.startsWith(p);
  }
  // contains (default)
  return normalizedText.includes(p) || normKey.includes(p) || normFull.includes(p);
}

const SYSTEM_RULES_BY_PRIORITY = [...SYSTEM_RULES].sort((a, b) => b.priority - a.priority);

/** Uppercase and strip accents while preserving punctuation used by patterns. */
function accentStrippedUpper(input: string | null | undefined): string {
  return String(input || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
}

/** Apply the seeded system rules only, highest priority first. */
export function matchSystemRule(label: string | null | undefined): string | null {
  const upper = accentStrippedUpper(label);
  for (const rule of SYSTEM_RULES_BY_PRIORITY) {
    if (rule.pattern.test(upper)) return rule.category;
  }
  return null;
}

export function fallbackCategory(label: string | null | undefined): string {
  const upper = accentStrippedUpper(label);
  if (/\bPRLV\b|PRELEVEMENT|\bSEPA\b/.test(upper)) return 'prélèvement';
  return UNCATEGORIZED_CATEGORY;
}

function activeUserRules(ctx: RuleContext) {
  return (ctx.userRules || [])
    .filter((r) => r && r.category && r.pattern && (r.source ? r.source !== 'system' : true))
    .filter((r) => scopeMatches(r.scope, ctx.usage))
    .sort((a, b) => (Number(b.priority) || 0) - (Number(a.priority) || 0));
}

/**
 * First user rule that matches the label (same order the category engine uses).
 * `requireAsset` ignores rules that carry no asset link, so asset resolution can
 * find the asset-bearing rule without being shadowed by a plain category rule.
 */
export function findMatchingUserRule(
  label: string | null | undefined,
  ctx: RuleContext = {},
  opts: { requireAsset?: boolean } = {},
) {
  const rawUpper = String(label || '').toUpperCase();
  const normalizedText = normalizeText(label || '');
  const normalized = normalizeLabel(label || '');
  const normKey = normalized.key;
  const normFull = normalized.counterpartyKey;
  for (const rule of activeUserRules(ctx)) {
    if (opts.requireAsset && rule.asset_id == null) continue;
    if (userRuleMatches(rule, rawUpper, normalizedText, normKey, normFull)) return rule;
  }
  return null;
}

/**
 * Priority rule engine:
 * transaction override -> user category rules -> counterparty default ->
 * seeded system rules -> prélèvement / autre fallback.
 */
export function classifyTransaction(label: string | null | undefined, ctx: RuleContext = {}): ClassifiedTransaction {
  const override = ctx.override?.trim();
  if (override) {
    return { category: override, ...categoryMeta(override), source: 'override' };
  }

  const matchedRule = findMatchingUserRule(label, ctx);
  if (matchedRule) {
    return { category: matchedRule.category, ...categoryMeta(matchedRule.category), source: 'user_rule' };
  }

  const cpDefault = ctx.counterpartyDefault?.trim();
  if (cpDefault) {
    return { category: cpDefault, ...categoryMeta(cpDefault), source: 'counterparty' };
  }

  const systemCategory = matchSystemRule(label);
  if (systemCategory) {
    return { category: systemCategory, ...categoryMeta(systemCategory), source: 'system_rule' };
  }

  const fallback = fallbackCategory(label);
  return { category: fallback, ...categoryMeta(fallback), source: 'fallback' };
}

/** Legacy helper kept for callers that only have a label. */
export function categorizeTransaction(label: string): CategoryResult {
  const result = classifyTransaction(label, {});
  return { category: result.category, icon: result.icon, color: result.color };
}
