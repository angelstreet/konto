/**
 * Search and read the French tax code (Code général des impôts) from the copy in
 * backend/data/tax-code-fr, made by scripts/update-tax-code.ts. It holds the
 * versions in force and those already voted for a later date, so the right one
 * applies on the day. Loaded and indexed on first use, then kept in memory.
 */
import { readFileSync } from 'fs';
import { TAX_TOPICS, type TaxTopic } from './topics.js';

export interface TaxArticle {
  id: string;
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
const SOURCE = 'Code général des impôts, DILA (LEGI), Licence Ouverte 2.0';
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
const inForce = (a: TaxArticle, on: string) => a.start <= on && (!a.end || a.end > on);

export function matchTopics(query: string): TaxTopic[] {
  const q = ` ${normalize(query).replace(/[^a-z0-9]+/g, ' ')} `;
  return TAX_TOPICS.filter((t) => t.keywords.some((k) => q.includes(` ${k.replace(/[^a-z0-9]+/g, ' ')} `)));
}

function excerpt(text: string, terms: string[]): string {
  const best = text.split('\n').map((p) => ({ p, hits: new Set(words(p).filter((w) => terms.includes(w))).size }))
    .reduce((a, b) => (b.hits > a.hits ? b : a), { p: text, hits: 0 }).p;
  return best.length > 300 ? `${best.slice(0, 300)}…` : best;
}

export function searchTaxCode(query: string, { limit = 8, on = today() } = {}) {
  const { docs, docFreq, averageLength, asOf } = load();
  const terms = [...new Set(words(query))];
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
  scored.sort((a, b) => b.score - a.score);
  return {
    source: SOURCE,
    updated: asOf,
    guide: matchTopics(query).map(({ title, articles, note }) => ({ title, read_first: articles, ...(note ? { note } : {}) })),
    results: scored.slice(0, limit).map(({ article: a }) => ({ article: a.num, in_force_since: a.start, section: a.path, excerpt: excerpt(a.text, terms) })),
  };
}

export function getTaxArticle(num: string, { part = 1, on = today() } = {}) {
  const { byKey, asOf } = load();
  const versions = byKey.get(articleKey(num)) || [];
  const a = versions.find((v) => inForce(v, on));
  const next = versions.filter((v) => v.start > on).sort((x, y) => x.start.localeCompare(y.start))[0];
  const shown = a || next;
  if (!shown) return null;
  const parts = Math.max(1, Math.ceil(shown.text.length / PAGE_CHARS));
  const page = Math.min(Math.max(1, part), parts);
  return {
    source: SOURCE,
    updated: asOf,
    article: shown.num,
    in_force: shown === a,
    from: shown.start,
    until: shown.end,
    ...(a && next ? { changes_on: next.start } : {}),
    section: shown.path,
    text: shown.text.slice((page - 1) * PAGE_CHARS, page * PAGE_CHARS),
    ...(parts > 1 ? { part: page, parts } : {}),
    ...(shown.note ? { note: shown.note.slice(0, 3000) } : {}),
    link: `https://www.legifrance.gouv.fr/codes/article_lc/${shown.id}`,
  };
}
