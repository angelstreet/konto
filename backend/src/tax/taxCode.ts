/**
 * Search and read French tax law from the copy in backend/data/tax-code-fr, made
 * by scripts/update-tax-code.ts: the Code général des impôts (CGI) and the Code
 * des impositions sur les biens et services (CIBS), which holds VAT from 2027.
 * It has the versions in force, those already voted for a later date and those
 * ended recently, so the right one applies on the day. Loaded and indexed on first use, then kept in memory.
 */
import { readFileSync } from 'fs';
import { TAX_TOPICS, type TaxTopic } from './topics.js';

export interface TaxArticle {
  id: string;
  code: 'CGI' | 'CIBS';
  num: string;
  /** First day in force, YYYY-MM-DD. */
  start: string;
  /** First day no longer in force, or null. */
  end: string | null;
  /** Where it sits in the code. */
  path: string;
  text: string;
  note?: string;
}

const DATA = new URL('../../data/tax-code-fr/', import.meta.url);
const SOURCE = 'LEGI, DILA, Licence Ouverte 2.0';
/** Date the official files use for "ends on a day not set yet". */
const DAY_NOT_SET = '2222-02-22';
const STALE_DAYS = 30;
/** Same as KEEP_ENDED_DAYS in scripts/update-tax-code.ts. */
const KEPT_DAYS = 400;
const PAGE_CHARS = 20_000;

export const normalize = (s: string) =>
  s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[’']/g, ' ').replace(/œ/g, 'oe');

const STOP = new Set('a au aux avec ce ces cette d dans de des du elle en est et il ils je l la le les leur mais n ne ou par pas pour qu que quel quelle quels quelles qui s sa se ses son sont sur un une the of and to for in on is what how'.split(' '));

/** Words without their plural, so "loyers" finds "loyer". */
export function words(s: string): string[] {
  return (normalize(s).match(/[a-z0-9]+/g) || [])
    .filter((w) => !STOP.has(w))
    .map((w) => (w.length > 4 ? w.replace(/aux$/, 'al').replace(/[sx]$/, '') : w));
}

/** "Article 150-0 A", "art. 150-0a" and "150-0 A" are the same article. */
export const articleKey = (num: string) => normalize(num).replace(/^\s*(article|art\.?)\s*/, '').replace(/[^a-z0-9-]/g, '');

interface Doc { article: TaxArticle; counts: Map<string, number>; length: number }
interface Index { docs: Doc[]; docFreq: Map<string, number>; averageLength: number; byKey: Map<string, TaxArticle[]>; asOf: string }

let index: Index | null = null;

function load(): Index {
  if (index) return index;
  const { as_of } = JSON.parse(readFileSync(new URL('meta.json', DATA), 'utf8'));
  const docs: Doc[] = [];
  const docFreq = new Map<string, number>();
  const byKey = new Map<string, TaxArticle[]>();
  let total = 0;
  for (const line of readFileSync(new URL('articles.jsonl', DATA), 'utf8').split('\n')) {
    if (!line) continue;
    const article = JSON.parse(line) as TaxArticle;
    const counts = new Map<string, number>();
    const add = (text: string, weight: number) => { for (const w of words(text)) counts.set(w, (counts.get(w) || 0) + weight); };
    add(article.text, 1);
    add(article.path, 3);
    let length = 0;
    for (const n of counts.values()) length += n;
    for (const w of counts.keys()) docFreq.set(w, (docFreq.get(w) || 0) + 1);
    total += length;
    docs.push({ article, counts, length });
    const key = articleKey(article.num);
    byKey.set(key, [...(byKey.get(key) || []), article]);
  }
  index = { docs, docFreq, averageLength: total / docs.length, byKey, asOf: as_of };
  return index;
}

const today = () => new Date().toISOString().slice(0, 10);
const daysFrom = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
/** The copy cannot know a law voted after it was made, nor the versions it no longer keeps. */
function copyInfo(asOf: string, on: string, now: string) {
  const age = daysFrom(asOf, now);
  const warnings = [
    age > STALE_DAYS && `This copy is ${age} days old. Tell the user that the law may have changed since ${asOf}.`,
    on > now && daysFrom(asOf, on) > STALE_DAYS && `The law can still change before ${on}: this copy holds what was voted by ${asOf}.`,
    daysFrom(on, asOf) > KEPT_DAYS && `Versions that ended more than ${KEPT_DAYS} days before ${asOf} are not in this copy, so the rule for ${on} may be missing. Say so.`,
  ].filter(Boolean);
  return { source: SOURCE, updated: asOf, on, ...(warnings.length ? { warning: warnings.join(' ') } : {}) };
}
const day = (d: string | null) => (d === DAY_NOT_SET ? 'date not set yet' : d);
const inForce = (a: TaxArticle, on: string) => a.start <= on && (!a.end || a.end > on);

const MONTHS = ['janvier', 'fevrier', 'mars', 'avril', 'mai', 'juin', 'juillet', 'aout', 'septembre', 'octobre', 'novembre', 'decembre'];

/**
 * When an article is repealed but a part stays until a decree replaces it, the
 * official files leave the whole article in force, and only the note says so.
 * The note can sit on the version that ended the day a new one started. Returns
 * the day of the repeal, once it has come, and the part that stays.
 */
function partRepealed(a: TaxArticle, on: string): { day: string; stays: string } | null {
  const before = load().byKey.get(articleKey(a.num))!.find((v) => v.end === a.start);
  for (const v of a.end === DAY_NOT_SET ? [a, before] : [before]) {
    const m = v?.note && normalize(v.note).match(/a l exception de [^.]{0,300}? abrogees? a compter du (\d{1,2})(?:er)? ([a-z]+) (\d{4})/);
    const month = m ? MONTHS.indexOf(m[2]) + 1 : 0;
    if (!m || !month) continue;
    let day = `${m[3]}-${String(month).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    // Notes not refreshed since the VAT move was put back from September 2026 to January 2027.
    if (day === '2026-09-01' && v!.note!.includes('2025-1247')) day = '2027-01-01';
    if (day > on || (v === before && day !== a.start)) continue;
    const stays = v!.note!.match(/les dispositions[^\n]*? (?:est|sont) maintenues? en vigueur[^\n]*/i)?.[0] ?? '';
    // "les dispositions du présent article sont maintenues": all of it stays.
    return /^les dispositions du present article /.test(normalize(stays)) ? null : { day, stays };
  }
  return null;
}

export function matchTopics(query: string): TaxTopic[] {
  const q = ` ${normalize(query).replace(/[^a-z0-9]+/g, ' ')} `;
  return TAX_TOPICS.filter((t) => t.keywords.some((k) => q.includes(` ${k.replace(/[^a-z0-9]+/g, ' ')} `)));
}

function excerpt(text: string, terms: string[]): string {
  const best = text.split('\n').map((p) => ({ p, hits: new Set(words(p).filter((w) => terms.includes(w))).size }))
    .reduce((a, b) => (b.hits > a.hits ? b : a), { p: text, hits: 0 }).p;
  return best.length > 300 ? `${best.slice(0, 300)}…` : best;
}

export function searchTaxCode(query: string, { limit = 8, on = today(), now = today() } = {}) {
  const { docs, docFreq, averageLength, byKey, asOf } = load();
  // The law writes the name in full.
  const terms = [...new Set(words(query.replace(/\b(tva|vat)\b/gi, 'taxe valeur ajoutée')))];
  const scored: { article: TaxArticle; score: number }[] = [];
  for (const { article, counts, length } of docs) {
    if (!inForce(article, on)) continue;
    let score = 0;
    let found = 0;
    for (const t of terms) {
      const n = counts.get(t);
      if (!n) continue;
      found++;
      const df = docFreq.get(t)!;
      score += Math.log(1 + (docs.length - df + 0.5) / (df + 0.5)) * (n * 2.2) / (n + 1.2 * (0.25 + 0.75 * (length / averageLength)));
    }
    // An article with every word beats a short one that repeats a single word.
    if (found) scored.push({ article, score: score * (found / terms.length) });
  }
  const versions = (num: string) => byKey.get(articleKey(num)) || [];
  const applies = (num: string) => versions(num).some((v) => inForce(v, on) && !partRepealed(v, on));
  /** Rules that ended recently still apply to what happened before. */
  const wasInForce = (num: string) => !applies(num) && versions(num).some((v) => v.start <= on);
  scored.sort((a, b) => b.score - a.score);
  return {
    ...copyInfo(asOf, on, now),
    guide: matchTopics(query).map(({ title, articles, note }) => ({
      title,
      read_first: articles.filter((a) => applies(a.num)),
      ...(articles.some((a) => wasInForce(a.num)) ? { before: articles.filter((a) => wasInForce(a.num)) } : {}),
      ...(note ? { note } : {}),
    })),
    results: scored.slice(0, limit).map(({ article: a }) => ({ code: a.code, article: a.num, in_force_since: a.start, ...(partRepealed(a, on) ? { partly_repealed_since: partRepealed(a, on)!.day } : {}), section: a.path, excerpt: excerpt(a.text, terms) })),
  };
}

export function getTaxArticle(num: string, { part = 1, on = today(), now = today() } = {}) {
  const { byKey, asOf } = load();
  const versions = byKey.get(articleKey(num)) || [];
  const a = versions.find((v) => inForce(v, on));
  const next = versions.filter((v) => v.start > on).sort((x, y) => x.start.localeCompare(y.start))[0];
  const ended = versions.filter((v) => v.end && v.end <= on).sort((x, y) => y.end!.localeCompare(x.end!))[0];
  const shown = a || next || ended;
  if (!shown) return null;
  const repealed = shown === a ? partRepealed(shown, on) : null;
  const parts = Math.max(1, Math.ceil(shown.text.length / PAGE_CHARS));
  const page = Math.min(Math.max(1, part), parts);
  return {
    ...copyInfo(asOf, on, now),
    code: shown.code,
    article: shown.num,
    in_force: shown === a,
    from: day(shown.start),
    until: day(shown.end),
    ...(a && next && next.start !== DAY_NOT_SET ? { changes_on: next.start } : {}),
    ...(repealed ? { partly_repealed: `Partly repealed on ${repealed.day}. Only this part is still the current rule: ${repealed.stays || 'see the note'}` } : {}),
    ...(shown === ended ? { ended: `No longer in force since ${shown.end}. Search for the rule that replaced it${shown.end === '2027-01-01' && /valeur ajoutée|chiffre d'affaires/i.test(shown.path) ? ': VAT moved to the CIBS on that day' : ''}.` } : {}),
    section: shown.path,
    text: shown.text.slice((page - 1) * PAGE_CHARS, page * PAGE_CHARS),
    ...(parts > 1 ? { part: page, parts } : {}),
    ...(shown.note ? { note: shown.note.slice(-3000) } : {}),
    link: `https://www.legifrance.gouv.fr/codes/article_lc/${shown.id}`,
  };
}
