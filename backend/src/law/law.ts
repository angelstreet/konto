// Copied from the law repo by its "npm run export". Do not edit here: the next copy replaces it.
/**
 * Search and read the law from the copy in data/, made by scripts/update.ts.
 * Each file holds the versions in force, those already voted for a later date
 * and those ended recently, so the right one applies on the day. A text is
 * loaded on first use, then kept in memory.
 */
import { existsSync, readFileSync } from 'node:fs';
import { TEXTS, type Country, type Domain, type LawText } from './texts.js';
import { TOPICS } from './topics.js';

export interface Article {
  id: string;
  num: string;
  /** First day in force, YYYY-MM-DD. For Swiss law and the PCG: day of the edition that has this wording. */
  start: string;
  /** First day no longer in force, or null. */
  end: string | null;
  /** Where it sits in the law. */
  path: string;
  text: string;
  note?: string;
}

const DATA = new URL('../../data/law/', import.meta.url);
const SOURCES = {
  legi: 'LEGI, DILA, Licence Ouverte 2.0',
  kali: 'KALI, DILA, Licence Ouverte 2.0',
  fedlex: 'Fedlex, Confédération suisse (seule la version publiée fait foi)',
  pcg: 'Autorité des normes comptables',
};
/** Date the official files use for "ends on a day not set yet". */
const DAY_NOT_SET = '2222-02-22';
const STALE_DAYS = 30;
/** Ended versions kept in the copy. */
export const KEPT_DAYS = 400;
const PAGE_CHARS = 20_000;

export const normalize = (s: string) =>
  s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[’']/g, ' ').replace(/œ/g, 'oe');

const STOP = new Set('a au aux avec ce ces cette d dans de des du elle en est et il ils je l la le les leur mais n ne ou par pas pour qu que quel quelle quels quelles qui s sa se ses son sont sur un une mon ma mes combien comment quand faut puis dois peut the of and to for in on is what how'.split(' '));

/** Words without their plural, so "loyers" finds "loyer". */
export const words = (s: string): string[] => (normalize(s).match(/[a-z0-9]+/g) || [])
  .filter((w) => !STOP.has(w)).map((w) => (w.length > 4 ? w.replace(/aux$/, 'al').replace(/[sx]$/, '') : w));

/** "Article L. 1234-1", "art. L1234-1" and "l1234-1" are the same article; so are "335c" and "335 c", "1er" and "1". But 16.2 is not 162. */
export const articleKey = (num: string) => normalize(num).replace(/^\s*(article|art\.?)\s*/, '').replace(/\b1er\b/, '1')
  .replace(/\s/g, '').replace(/,/g, '-').replace(/(?<!\d)\.|\.(?!\d)/g, '').replace(/[^a-z0-9.-]/g, '');
/** Annexes with the same name are different texts, each read by its id. Any other number is one rule with several versions. */
const isAnnex = (a: Article) => /^annexe/i.test(a.num);

interface Doc { text: LawText; article: Article; key: string; counts: Map<string, number>; length: number }
interface Loaded { docs: Doc[]; byKey: Map<string, Article[]>; first: string }
const loaded = new Map<string, Loaded>();

export interface Meta { [text: string]: { as_of: string; last_file?: string; articles: number; partial?: boolean } }
let metaCache: Meta | null = null;
export const meta = (): Meta => (metaCache ??= JSON.parse(readFileSync(new URL('meta.json', DATA), 'utf8')) as Meta);
const has = (t: LawText) => existsSync(new URL(`${t.key}.jsonl`, DATA));

function load(t: LawText): Loaded {
  const known = loaded.get(t.key);
  if (known) return known;
  const docs: Doc[] = [];
  const byKey = new Map<string, Article[]>();
  for (const line of readFileSync(new URL(`${t.key}.jsonl`, DATA), 'utf8').split('\n')) {
    if (!line) continue;
    const article = JSON.parse(line) as Article;
    const counts = new Map<string, number>();
    const add = (text: string, weight: number) => { for (const w of words(text)) counts.set(w, (counts.get(w) || 0) + weight); };
    add(article.text, 1);
    add(article.path, 3);
    let length = 0;
    for (const n of counts.values()) length += n;
    const key = articleKey(article.num);
    docs.push({ text: t, article, key, counts, length });
    for (const k of [key, ...(isAnnex(article) ? [articleKey(article.id)] : [])]) byKey.set(k, [...(byKey.get(k) || []), article]);
  }
  const result = { docs, byKey, first: docs.reduce((d, { article: a }) => (a.start < d ? a.start : d), '9999') };
  loaded.set(t.key, result);
  return result;
}

export const today = () => new Date().toISOString().slice(0, 10);
const daysFrom = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
const shownDay = (d: string | null) => (d === DAY_NOT_SET ? 'date not set yet' : d);
/** Swiss editions and the PCG only tell from which edition the copy has this wording: the rule itself can be much older. */
const since = (t: LawText, a: Article) => (t.source.kind === 'legi' || t.source.kind === 'kali' ? { in_force_since: shownDay(a.start) } : { same_wording_since_at_least: a.start });
const inForce = (a: Article, on: string) => a.start <= on && (!a.end || a.end > on);
/** The source sometimes leaves an old version open when a new one starts: the latest applies. */
const latest = (versions: Article[], on: string) => versions.filter((v) => inForce(v, on)).sort((a, b) => b.start.localeCompare(a.start))[0] as Article | undefined;
/** Before the first accounting plan in the copy, show that one, with a warning, rather than nothing. */
const beforePlan = (t: LawText, on: string) => t.source.kind === 'pcg' && on < load(t).first;
const dayIn = (t: LawText, on: string) => (beforePlan(t, on) ? load(t).first : on);

/** The copy cannot know a law voted after it was made, nor the versions it no longer keeps. */
function copyInfo(t: LawText, on: string, now: string) {
  const asOf = meta()[t.key].as_of;
  const age = daysFrom(asOf, now);
  const warnings = [
    // The accounting plan has one edition a year; its date is that of the edition.
    t.source.kind === 'pcg' ? asOf.slice(0, 4) < on.slice(0, 4) && `This is the ${asOf.slice(0, 4)} edition: check on anc.gouv.fr whether a newer one applies.`
      : age > STALE_DAYS && `This copy is ${age} days old. Tell the user that the law may have changed since ${asOf}.`,
    on > now && daysFrom(asOf, on) > STALE_DAYS && `The law can still change before ${on}: this copy holds what was voted by ${asOf}.`,
    beforePlan(t, on) ? `This copy starts with the ${load(t).first.slice(0, 4)} edition, which may differ from the one that applied on ${on}. Say so, and send the user to anc.gouv.fr.`
      : daysFrom(on, asOf) > KEPT_DAYS && `Versions that ended more than ${KEPT_DAYS} days before ${asOf} are not in this copy, so the rule for ${on} may be missing. Say so.`,
  ].filter(Boolean);
  return { source: SOURCES[t.source.kind], updated: asOf, on, ...(meta()[t.key].partial ? { partial: 'Only some sections of this law are in this copy.' } : {}), ...(t.missing ? { missing: t.missing } : {}), ...(warnings.length ? { warning: warnings.join(' ') } : {}) };
}

function inDomain(t: LawText, a: Article, domain: Domain): boolean {
  const ranges = t.ranges?.[domain];
  const n = parseInt(a.num, 10);
  return !ranges || ranges.some(([from, to]) => n >= from && n <= to);
}

/** The best paragraph for the query, cut to a readable length. */
function excerpt(text: string, terms: string[]): string {
  const best = text.split('\n').map((p) => ({ p, hits: new Set(words(p).filter((w) => terms.includes(w))).size }))
    .reduce((a, b) => (b.hits > a.hits ? b : a), { p: text, hits: 0 }).p;
  return best.length > 300 ? `${best.slice(0, 300)}…` : best;
}

interface Options { country?: Country; on?: string; now?: string }

export const textsOf = (domain: Domain, country: Country) => TEXTS.filter((t) => t.country === country && t.domains.includes(domain) && has(t));

export function search(domain: Domain, query: string, { country = 'fr', on = today(), now = today(), limit = 8 }: Options & { limit?: number } = {}) {
  const texts = textsOf(domain, country);
  const terms = [...new Set(words(query))];
  const docs = texts.flatMap((t) => {
    const { docs: all, byKey } = load(t);
    const day = dayIn(t, on);
    return all.filter(({ article: a, key }) => inForce(a, day) && inDomain(t, a, domain) && (isAnnex(a) || latest(byKey.get(key)!, day) === a));
  });
  const docFreq = new Map(terms.map((t) => [t, docs.filter((d) => d.counts.has(t)).length]));
  const averageLength = docs.reduce((n, d) => n + d.length, 0) / (docs.length || 1);
  const scored = docs.map((d) => {
    let score = 0;
    let found = 0;
    for (const t of terms) {
      const n = d.counts.get(t);
      if (!n) continue;
      found++;
      const df = docFreq.get(t)!;
      score += Math.log(1 + (docs.length - df + 0.5) / (df + 0.5)) * (n * 2.2) / (n + 1.2 * (0.25 + 0.75 * (d.length / averageLength)));
    }
    // An article with every word beats a short one that repeats a single word.
    return { d, score: terms.length ? score * (found / terms.length) : 0 };
  }).filter((s) => s.score > 0).sort((a, b) => b.score - a.score);
  const q = ` ${normalize(query).replace(/[^a-z0-9]+/g, ' ')} `;
  const guide = TOPICS.filter((t) => t.domain === domain && t.country === country && t.keywords.some((k) => q.includes(` ${k} `)))
    .map((t) => ({ title: t.title, read_first: t.articles, ...(t.note ? { note: t.note } : {}) }));
  return {
    on, texts: texts.map((t) => ({ text: t.key, title: t.title, ...copyInfo(t, on, now) })).map(({ on: _, ...t }) => t),
    guide,
    results: scored.slice(0, limit).map(({ d: { text, article: a } }) =>
      ({ text: text.key, article: a.num, ...(isAnnex(a) ? { id: a.id } : {}), ...since(text, a), section: a.path, excerpt: excerpt(a.text, terms) })),
  };
}

/** Article numbers repeat from one law to another: without `text`, a number found in several gives the list to choose from. */
export function getArticle(num: string, { text, country, on = today(), now = today(), part = 1 }: Options & { text?: string; part?: number } = {}) {
  const key = articleKey(num);
  const found = TEXTS.filter((t) => has(t) && (!text || t.key === text) && (!country || t.country === country) && load(t).byKey.has(key));
  if (!found.length) return null;
  if (found.length > 1) return { choose: 'Several laws have this article number: ask again with one of these texts.', texts: found.map((t) => ({ text: t.key, title: t.title })) };
  const t = found[0];
  const versions = load(t).byKey.get(key)!;
  const day = dayIn(t, on);
  const open = versions.filter((v) => inForce(v, day));
  if (open.length > 1 && isAnnex(open[0])) return { choose: 'Several annexes have this name: ask again with the id of one of these as the article.', annexes: open.map((a) => ({ text: t.key, id: a.id, article: a.num, ...since(t, a), section: a.path, begins: a.text.slice(0, 150) })) };
  const current = latest(versions, day);
  const next = versions.filter((v) => v.start > on).sort((a, b) => a.start.localeCompare(b.start))[0];
  const ended = versions.filter((v) => v.end && v.end <= on).sort((a, b) => b.end!.localeCompare(a.end!))[0];
  const shown = current || next || ended;
  const parts = Math.max(1, Math.ceil(shown.text.length / PAGE_CHARS));
  const page = Math.min(Math.max(1, part), parts);
  return {
    ...copyInfo(t, on, now), text: t.key, title: t.title, article: shown.num,
    in_force: beforePlan(t, on) ? 'not known for this date' : shown === current, ...since(t, shown), until: shownDay(shown.end),
    ...(current && next && next.start !== DAY_NOT_SET ? { changes_on: next.start } : {}),
    ...(shown === ended ? { ended: `No longer in force since ${shown.end}. Search for the rule that replaced it.` } : {}),
    section: shown.path,
    content: shown.text.slice((page - 1) * PAGE_CHARS, page * PAGE_CHARS),
    ...(parts > 1 ? { part: page, parts } : {}),
    ...(shown.note ? { note: shown.note.slice(-3000) } : {}),
    link: link(t, shown),
  };
}

function link(t: LawText, a: Article): string {
  if (t.source.kind === 'fedlex') return `https://www.fedlex.admin.ch/eli/${t.source.eli}/fr#${a.id}`;
  if (t.source.kind === 'pcg') return 'https://www.anc.gouv.fr/normes-comptables-francaises/recueils-des-normes-comptables';
  if (t.source.kind === 'kali') return `https://www.legifrance.gouv.fr/conv_coll/article/${a.id}`;
  return `https://www.legifrance.gouv.fr/${t.key.startsWith('code-') || t.key.startsWith('cgct') ? 'codes' : 'loda'}/article_lc/${a.id}`;
}

const CHART = 'pcg:1121-1';

/** One account per line: "615 | Entretien", "44571 TVA collectée" or "471 à 473 | Comptes d'attente"; a long name goes on to the next line. */
function chartAccounts(text: string) {
  const all: { account: string; name: string }[] = [];
  let open = false;
  for (const line of text.split('\n')) {
    const m = /^(\d{1,6})(?: à (\d{1,6}))? (?:\| )?(.+)$/.exec(line);
    if (m) for (let n = +m[1]; n <= +(m[2] ?? m[1]); n++) all.push({ account: String(n), name: m[3] });
    else if (/^CLASSE|^\d+\//.test(line)) { open = false; continue; }
    else if (open && line.trim()) all[all.length - 1].name += ` ${line.replace(' | ', ' ')}`;
    open = open || !!m;
  }
  return all;
}

/** Accounts of the French chart of accounts, by number ("615", with the ones above and below) or by words ("intérêts emprunts"). */
export function accounts(query: string, { on = today(), now = today() }: Options = {}) {
  const [key, num] = CHART.split(':');
  const t = TEXTS.find((x) => x.key === key)!;
  const chart = latest(load(t).byKey.get(articleKey(num))!, dayIn(t, on))!;
  const all = chartAccounts(chart.text);
  const above = (account: string) => all.filter((x) => x.account.length < account.length && account.startsWith(x.account));
  const number = /^\s*(\d{1,6})\s*$/.exec(query)?.[1];
  const terms = [...new Set(words(query))];
  const hits = (name: string) => { const w = new Set(words(name)); return terms.filter((q) => w.has(q)).length; };
  const found = number ? all.filter((x) => x.account.startsWith(number) || number.startsWith(x.account))
    : all.map((x) => ({ x, n: hits(x.name) })).filter(({ n }) => n > 0).sort((a, b) => b.n - a.n).map(({ x }) => x);
  return {
    ...copyInfo(t, on, now), article: num, title: t.title,
    accounts: found.slice(0, 40).map((x) => ({ ...x, ...(number ? {} : { under: above(x.account).map((y) => `${y.account} ${y.name}`) }) })),
    note: 'A business may add its own accounts under these. If the words found nothing useful, try other words, or the class: 6 expenses, 7 income, 2 fixed assets, 1 capital and loans, 4 third parties, 5 bank.',
  };
}
