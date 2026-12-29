/**
 * Hides account numbers and the tenants saved in Konto before data goes to an
 * AI provider. Bank labels and notes are free text, so another person's name can
 * still be in them; the privacy page says so.
 */
export const HIDDEN = '[hidden]';

const IBAN = /\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){2,7}(?:[ ]?[A-Z0-9]{1,3})?\b/gi;
// Account and card numbers, written together or in groups.
const LONG_NUMBER = /\b\d(?:[ -]?\d){9,}\b/g;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}/;

const unaccent = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '');
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Matches a saved name in any word order, with or without accents. */
function namePattern(name: string): RegExp | null {
  const words = name.split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1);
  if (words.join('').length < 3) return null;
  const word = `(?:${[...new Set(words.flatMap((w) => [w, unaccent(w)]))].map(escape).join('|')})`;
  return new RegExp(`(?<![\\p{L}\\p{N}])${word}${words.length > 1 ? `(?:[^\\p{L}\\p{N}]+${word})+` : ''}(?![\\p{L}\\p{N}])`, 'giu');
}

export function hidePrivate<T>(value: T, names: string[]): T {
  const patterns = names.map(namePattern).filter((p): p is RegExp => p !== null);
  const clean = (text: string) => {
    if (ISO_DATE.test(text) && text.length <= 24) return text;
    let out = text
      .replace(IBAN, (m) => ((m.match(/\d/g) || []).length >= 10 ? HIDDEN : m))
      .replace(LONG_NUMBER, HIDDEN);
    for (const p of patterns) out = out.replace(p, HIDDEN);
    return out;
  };
  const walk = (v: any): any => {
    if (typeof v === 'string') return clean(v);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return walk(value);
}
