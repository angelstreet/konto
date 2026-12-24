/**
 * Label normalizer: turns a raw bank transaction label into a stable
 * counterparty key plus a readable display name, and extracts contract
 * identifiers (utility client numbers, loan numbers, mandate/policy IDs)
 * as a sub-key so two contracts of the same provider do not merge.
 */

export interface NormalizedLabel {
  /** Stable uppercase key of the merchant / counterparty (no noise). */
  key: string;
  /** Human-readable display name (same tokens, uppercase). */
  display: string;
  /** Contract identifier when one is found, e.g. `CLIENT:12345678`. */
  subKey: string | null;
  /** `key|subKey` when a sub-key exists, else `key`. Used as counterparty_key. */
  counterpartyKey: string;
}

const CONTRACT_KEYWORDS: Array<[RegExp, string]> = [
  [/\bCLIENT\b|\bCLI\b|\bABONNE\b|\bABONNEMENT\b/, 'CLIENT'],
  [/\bCONTRAT\b|\bCONTRACT\b/, 'CONTRAT'],
  [/\bMANDAT\b|\bMANDATE\b/, 'MANDAT'],
  [/\bPOLICE\b|\bPOLICY\b/, 'POLICE'],
  [/\bDOSSIER\b/, 'DOSSIER'],
  [/\bREFERENCE\b|\bREF\b/, 'REF'],
  [/\bPRET\b|\bLOAN\b/, 'PRET'],
  [/\bCOMPTE\b/, 'COMPTE'],
  [/\bNUMERO\b|\bNUM\b/, 'NUM'],
];

// Bank / payment-network noise removed from the start of a label.
const PREFIXES: string[][] = [
  ['PRELEVEMENT', 'SEPA'],
  ['PRLV', 'SEPA'],
  ['PAIEMENT', 'CB'],
  ['PAIEMENT', 'PSC'],
  ['ACHAT', 'CB'],
  ['VIR', 'SEPA'],
  ['VIR', 'INST'],
  ['VIR', 'C', 'C'],
  ['VIR', 'CC'],
  ['CARTE', 'BANCAIRE'],
  ['PRELEVEMENT'],
  ['PAIEMENT'],
  ['VIREMENT'],
  ['RETRAIT', 'DAB'],
  ['FACTURE'],
  ['CARTE'],
  ['PRLV'],
  ['VIR'],
  ['SEPA'],
  ['FACT'],
  ['TPE'],
  ['SCE'],
  ['WEB'],
  ['RETRAIT'],
  ['DAB'],
  ['CB'],
  ['ECH'],
];

function stripAccents(input: string): string {
  return input.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function cleanRaw(label: string): string {
  return stripAccents(String(label || ''))
    .toUpperCase()
    .replace(/[^A-Z0-9\s./°-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Pull the first contract identifier out of the label, before noise removal. */
function extractSubKey(cleaned: string): { subKey: string | null; remainder: string } {
  // 1. Explicit keyword + identifier: "CLIENT 12345678", "CONTRAT N° 98765",
  //    "ECHEANCE PRET 00123456789", "POLICE: AB123456".
  for (const [kwRe, canonical] of CONTRACT_KEYWORDS) {
    const kwMatch = kwRe.exec(cleaned);
    if (!kwMatch) continue;
    const after = cleaned.slice(kwMatch.index + kwMatch[0].length);
    const idMatch = /^\s*(?:N\s*[°O]?\s*)?[:#-]?\s*([A-Z0-9][A-Z0-9-]{2,})/.exec(after);
    if (idMatch && /\d/.test(idMatch[1])) {
      const id = idMatch[1].replace(/-+$/, '');
      if (id.length >= 3) {
        const start = kwMatch.index;
        const end = kwMatch.index + kwMatch[0].length + idMatch[0].length;
        // Keep the keyword in the remainder (PRET stays readable in the key;
        // CLI/MANDAT/REF are later dropped as noise tokens).
        return {
          subKey: `${canonical}:${id}`,
          remainder: `${cleaned.slice(0, start + kwMatch[0].length)} ${cleaned.slice(end)}`,
        };
      }
    }
  }
  // 2. Explicit "N° 12345" without a keyword.
  const numMatch = /\bN\s*[°O]\s*[:#-]?\s*([A-Z0-9][A-Z0-9-]{2,})/.exec(cleaned);
  if (numMatch && /\d/.test(numMatch[1])) {
    return {
      subKey: `REF:${numMatch[1].replace(/-+$/, '')}`,
      remainder: `${cleaned.slice(0, numMatch.index)} ${cleaned.slice(numMatch.index + numMatch[0].length)}`,
    };
  }
  return { subKey: null, remainder: cleaned };
}

function removeDatesAndNumbers(input: string): string {
  let s = input;
  // Numeric dates dd/mm/yyyy, dd-mm-yy, dd.mm.yyyy
  s = s.replace(/\b\d{1,2}[/.-]\d{1,2}(?:[/.-]\d{2,4})?\b/g, ' ');
  // yyyymmdd / ddmmyyyy compact dates
  s = s.replace(/\b(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\b/g, ' ');
  s = s.replace(/\b(?:0[1-9]|[12]\d|3[01])(?:0[1-9]|1[0-2])(?:19|20)\d{2}\b/g, ' ');
  s = s.replace(/\b(?:0[1-9]|[12]\d|3[01])(?:0[1-9]|1[0-2])\d{2}\b/g, ' ');
  // Standalone years
  s = s.replace(/\b(?:19|20)\d{2}\b/g, ' ');
  // Masked card numbers: XXXX 1234, ****1234
  s = s.replace(/\b[X*]{2,}\s*\d{2,4}\b/g, ' ');
  // Card number groups: 4 digits, or 4x4
  s = s.replace(/\b\d{4}(?:\s\d{4}){1,3}\b/g, ' ');
  s = s.replace(/\b\d{4}\b/g, ' ');
  // Long numeric references (not already captured as contract ids)
  s = s.replace(/\b\d{6,}\b/g, ' ');
  return s;
}

function stripPrefixes(tokens: string[]): string[] {
  let result = [...tokens];
  let changed = true;
  while (changed && result.length > 0) {
    changed = false;
    for (const prefix of PREFIXES) {
      if (result.length < prefix.length) continue;
      let match = true;
      for (let i = 0; i < prefix.length; i++) {
        if (result[i] !== prefix[i]) { match = false; break; }
      }
      if (match) {
        result = result.slice(prefix.length);
        changed = true;
        break;
      }
    }
  }
  return result;
}

function isRandomRef(token: string): boolean {  if (token.length >= 16) return true;
  const hasLetter = /[A-Z]/.test(token);
  const hasDigit = /\d/.test(token);
  // Mixed long alphanumeric reference (e.g. AB12CD34EF)
  if (token.length >= 8 && hasLetter && hasDigit) return true;
  // Very long digit run
  if (token.length >= 10 && !hasLetter) return true;
  // Long consonant-heavy random token
  if (token.length >= 10 && hasLetter && !/[AEIOUY]/.test(token)) return true;
  return false;
}

export function normalizeLabel(label: string | null | undefined): NormalizedLabel {
  const cleaned = cleanRaw(label || '');
  const { subKey, remainder } = extractSubKey(cleaned);
  let work = removeDatesAndNumbers(remainder);
  // Turn punctuation into spaces so tokens are clean.
  work = work.replace(/[^A-Z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  let tokens = work.split(' ').filter(Boolean);
  tokens = stripPrefixes(tokens);
  // Contract keywords left behind after extracting the identifier are noise.
  const NOISE_TOKENS = new Set([
    'REF', 'REFERENCE', 'CLI', 'CLIENT', 'NUM', 'NUMERO', 'DOSSIER',
    'MANDAT', 'MANDATE', 'POLICE', 'POLICY', 'CONTRAT', 'CONTRACT',
    'COMPTE', 'ABONNE', 'ABONNEMENT',
  ]);
  tokens = tokens.filter((tok) => {
    if (tok.length < 2) return false;
    if (/^\d+$/.test(tok)) return false; // leftover short numbers are noise
    if (NOISE_TOKENS.has(tok)) return false;
    if (isRandomRef(tok)) return false;
    return /[A-Z]/.test(tok);
  });
  // Keep the merchant part short and stable.
  tokens = tokens.slice(0, 5);
  if (tokens.length === 0) {
    const fallback = cleaned.replace(/[^A-Z0-9]/g, '').slice(0, 20);
    tokens = [fallback || 'INCONNU'];
  }
  const key = tokens.join(' ');
  return {
    key,
    display: key,
    subKey,
    counterpartyKey: subKey ? `${key}|${subKey}` : key,
  };
}

export function counterpartyKey(label: string | null | undefined): string {
  return normalizeLabel(label).counterpartyKey;
}
