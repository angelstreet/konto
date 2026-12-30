/**
 * Refresh backend/data/tax-code-fr from the official LEGI files (DILA).
 *
 *   npm run tax:update                          apply the daily files published since the last run
 *   npm run tax:update -- --archive <file>      start again from a full Freemium_legi_global_*.tar.gz
 *
 * The full archive is 1.2 GB and the server gives about 2 MB/s per connection.
 */
import { execFile } from 'child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from 'fs';
import { tmpdir } from 'os';
import { basename, join } from 'path';
import { fileURLToPath } from 'url';
import { promisify } from 'util';
import type { TaxArticle } from '../backend/src/tax/taxCode';

const run = promisify(execFile);
const BASE = 'https://echanges.dila.gouv.fr/OPENDATA/LEGI/';
/** VAT moves from the first to the second on 2027-01-01. */
const CODES: Record<string, TaxArticle['code']> = { LEGITEXT000006069577: 'CGI', LEGITEXT000044595989: 'CIBS' };
/** Ended versions kept for a while, so "it moved" differs from "it never existed". */
const KEEP_ENDED_DAYS = 400;
const OUT = fileURLToPath(new URL('../backend/data/tax-code-fr/', import.meta.url));
const NO_END = '2999-01-01';
const PARALLEL = 4;

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) =>
  e[0] === '#' ? String.fromCodePoint(/^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENTITIES[e] ?? m);

/** One paragraph per line; table rows as "a | b | c". */
export function plainText(html: string): string {
  return decode(html
    .replace(/<t([dh])\b[^>]*>([\s\S]*?)<\/t\1>/gi, (_, _t, cell) => `${cell.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()} | `)
    .replace(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi, (_, row) => `\n${row.replace(/\s*\n\s*/g, ' ')}\n`)
    .replace(/<br\s*\/?>|<\/?(p|div|table|li|ul|ol)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ''))
    .split('\n').map((l) => l.replace(/\s+/g, ' ').trim().replace(/ ?\|$/, '')).filter(Boolean).join('\n');
}

const tag = (xml: string, name: string) => xml.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`))?.[1] ?? '';

const daysBefore = (day: string, n: number) => new Date(Date.parse(day) - n * 86_400_000).toISOString().slice(0, 10);

/** The article, or null when this version ended long ago, was cancelled or is empty. */
export function parseArticle(xml: string, on: string): TaxArticle | null {
  const end = tag(xml, 'DATE_FIN').trim();
  const num = decode(tag(xml, 'NUM')).replace(/\s+/g, ' ').trim();
  const text = plainText(tag(tag(xml, 'BLOC_TEXTUEL'), 'CONTENU'));
  const start = tag(xml, 'DATE_DEBUT').trim();
  const code = CODES[xml.match(/<TEXTE\b[^>]*\bcid="(\w+)"/)?.[1] ?? ''];
  if (!code || !num || !text || end <= start || end <= daysBefore(on, KEEP_ENDED_DAYS) || /MORT_NE|ANNULE/.test(tag(xml, 'ETAT'))) return null;
  // A renamed section appears once per name: keep the one used while this version applies.
  const lastDay = daysBefore(end, 1);
  const at = [on, start].sort()[1] < lastDay ? [on, start].sort()[1] : lastDay;
  const path = tag(xml, 'CONTEXTE').split(/<TM\b/).flatMap((level) => [...level.matchAll(/<TITRE_TM\b([^>]*)>([\s\S]*?)<\/TITRE_TM>/g)]
    .filter(([, attrs]) => (attrs.match(/debut="([^"]+)"/)?.[1] ?? '') <= at && (attrs.match(/fin="([^"]+)"/)?.[1] ?? NO_END) > at)
    // An old name without an end date can overlap the new one: take the latest.
    .sort(([, a], [, b]) => (b.match(/debut="([^"]+)"/)?.[1] ?? '').localeCompare(a.match(/debut="([^"]+)"/)?.[1] ?? '')).slice(0, 1))
    .map(([, , title]) => decode(title).replace(/\s+/g, ' ').trim());
  const note = plainText(tag(tag(xml, 'NOTA'), 'CONTENU'));
  return {
    id: tag(xml, 'ID').trim(), code, num, start, end: end === NO_END ? null : end,
    path: [...new Set(path)].join(' > '), text, ...(note ? { note } : {}),
  };
}

const stampOf = (name: string) => name.match(/(\d{8}-\d{6})/)?.[1] ?? '';

/** Unpack only the tax codes. tar reports an error when a daily file has none of it. */
async function unpack(archive: string, dir: string) {
  await run('tar', ['-xzf', archive, '-C', dir, '--wildcards', ...Object.keys(CODES).map((c) => `*${c}/article/*`), '*liste_suppression_legi.dat'], { maxBuffer: 1e8 })
    .catch((e) => { if (!/Not found in archive/.test(e.stderr) || /gzip|Unexpected EOF|not recoverable/.test(e.stderr)) throw e; });
}

function* files(dir: string): Generator<string> {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) yield* files(join(dir, e.name));
    else if (e.isFile()) yield join(dir, e.name);
  }
}

export function apply(dir: string, articles: Map<string, TaxArticle>, on: string) {
  const removed: string[] = [];
  for (const f of files(dir)) {
    if (f.endsWith('.dat')) removed.push(...(readFileSync(f, 'utf8').match(/LEGIARTI\d{12}/g) || []));
    else if (/LEGIARTI\d{12}\.xml$/.test(f)) {
      const a = parseArticle(readFileSync(f, 'utf8'), on);
      if (a) articles.set(a.id, a);
      else articles.delete(basename(f, '.xml'));
    }
  }
  for (const id of removed) articles.delete(id);
}

async function main() {
  const i = process.argv.indexOf('--archive');
  const archive = i > 0 ? process.argv[i + 1] : null;
  const on = new Date().toISOString().slice(0, 10);
  const articles = new Map<string, TaxArticle>();
  let stamp: string;
  const work = mkdtempSync(join(tmpdir(), 'tax-code-'));
  try {
    if (archive) {
      stamp = stampOf(basename(archive));
      if (!stamp) throw new Error('The archive must keep its official name, which holds its date.');
      const dir = mkdtempSync(join(work, 'full-'));
      await unpack(archive, dir);
      apply(dir, articles, on);
    } else {
      if (!existsSync(join(OUT, 'meta.json'))) throw new Error('No copy yet: run with --archive first.');
      stamp = JSON.parse(readFileSync(join(OUT, 'meta.json'), 'utf8')).last_file;
      for (const line of readFileSync(join(OUT, 'articles.jsonl'), 'utf8').split('\n')) if (line) { const a = JSON.parse(line); articles.set(a.id, a); }
    }
    const res = await fetch(BASE);
    if (!res.ok) throw new Error(`The LEGI server answered ${res.status}`);
    const listing = await res.text();
    const daily = [...new Set(listing.match(/LEGI_\d{8}-\d{6}\.tar\.gz/g) || [])].sort();
    // Old daily files are deleted when a new full archive comes out: go on only from a file that is still listed.
    if (!daily.length || !listing.includes(stamp)) {
      throw new Error(`Daily files after ${stamp} are missing. Download the latest Freemium_legi_global_*.tar.gz from ${BASE} and pass it with --archive.`);
    }
    const todo = daily.filter((d) => stampOf(d) > stamp);
    const dirs: string[] = [];
    const queue = todo.map((name, n) => ({ name, n }));
    await Promise.all(Array.from({ length: PARALLEL }, async () => {
      for (let job = queue.shift(); job; job = queue.shift()) {
        const file = join(work, job.name);
        const r = await fetch(BASE + job.name);
        if (!r.ok) throw new Error(`${job.name}: ${r.status}`);
        writeFileSync(file, Buffer.from(await r.arrayBuffer()));
        dirs[job.n] = mkdtempSync(join(work, 'day-'));
        await unpack(file, dirs[job.n]);
        rmSync(file);
      }
    }));
    // Oldest first: a later file replaces an earlier one.
    for (const dir of dirs) apply(dir, articles, on);
    if (todo.length) stamp = stampOf(todo[todo.length - 1]);

    const kept = [...articles.values()].filter((a) => !a.end || a.end > daysBefore(on, KEEP_ENDED_DAYS)).sort((a, b) => a.id.localeCompare(b.id));
    if (kept.length < 2000) throw new Error(`Only ${kept.length} articles: something is wrong, nothing was written.`);
    writeFileSync(join(OUT, 'articles.jsonl'), `${kept.map((a) => JSON.stringify(a)).join('\n')}\n`);
    const as_of = `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}`;
    writeFileSync(join(OUT, 'meta.json'), `${JSON.stringify({ codes: Object.values(CODES), as_of, last_file: stamp, articles: kept.length }, null, 2)}\n`);
    console.log(`${kept.length} articles, up to date as of ${as_of} (${todo.length} daily files read)`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(e.message); process.exit(1); });
