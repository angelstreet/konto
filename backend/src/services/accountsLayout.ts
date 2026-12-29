// Reads year-end statements whose text alone is ambiguous: the older accountant
// layout (account lines with empty cells left out), the short statements with
// only labelled totals, and the tax forms (2033, 2050 to 2053) read by box code.
//
// In those documents an amount means nothing without the column it sits in, so
// this works on the position of every piece of text on the page. `readLayout` is
// a pure function over those positions; `extractPdfLayout` is the only part that
// touches a PDF.
import {
  parseAmount, computeKeyFigures, ensureDomMatrix,
  type AccountLine, type KeyFigures, type Pair, type Statement, type ParsedFiscalDocument,
} from './annualAccounts.js';

export interface LayoutCell { x0: number; x1: number; text: string }
/** Cells of one printed line, left to right. */
export type LayoutRow = LayoutCell[];
/** Lines of one page, top to bottom. */
export type LayoutPage = LayoutRow[];

export interface LayoutReading {
  accounts: AccountLine[];
  /** Figures read from labelled totals or tax-form boxes. May be incomplete. */
  figures: Partial<KeyFigures>;
  totalPassif: Pair | null;
  resultatPassif: Pair | null;
}

const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const round2 = (n: number) => Math.round(n * 100) / 100;
const near = (a: number, b: number, tol = 1) => Math.abs(a - b) <= tol;

type ColKind = 'brut' | 'amort' | 'net' | 'total' | 'period' | 'pct' | 'var' | 'other';
interface Col { x0: number; x1: number; kind: ColKind }

function headerKind(text: string): ColKind | null {
  const p = plain(text).trim();
  if (/^%$|^\(%\)$|^var\.$|^abs\.$/.test(p)) return 'pct';
  if (/^variation|^absolue$|^\(montant\)$/.test(p)) return 'var';
  if (/^brut$/.test(p)) return 'brut';
  if (/^amort|^depreciations$|^provisions$/.test(p)) return 'amort';
  if (/^net( au)? ?(\d{2}\/\d{2}\/\d{2,4})?$/.test(p)) return 'net';
  if (/^total$/.test(p)) return 'total';
  if (/^(au |du )?\d{2}\/\d{2}\/\d{2,4}$|^\d{1,2} mois$|^exercice n(-1)?$|^n(-1)?$/.test(p)) return 'period';
  if (/^france$|^export/.test(p)) return 'other';
  return null;
}

const overlaps = (a: { x0: number; x1: number }, b: { x0: number; x1: number }) => a.x0 <= b.x1 && b.x0 <= a.x1;
const isAmount = (c: LayoutCell) => parseAmount(c.text) !== null;
const HEADER_MIN_X = 180; // labels sit left of this, column headers right of it

// Column headers are printed over one to three lines, sometimes with the date
// beside the word ("Net 31/12/2021") and sometimes under it.
function buildColumns(rows: LayoutRow[]): Col[] {
  const typed: (Col & { order: number })[] = [];
  let order = 0;
  for (const row of rows) {
    if (row.some(isAmount)) continue;
    let prev: (Col & { order: number }) | null = null;
    for (const cell of row) {
      const kind = cell.x0 >= HEADER_MIN_X ? headerKind(cell.text) : null;
      if (!kind) { prev = null; continue; }
      const beside = prev && cell.x0 - prev.x1 <= 22
        && ((kind === 'period' && (prev.kind === 'net' || prev.kind === 'total')) || (kind === 'amort' && prev.kind === 'amort'));
      if (beside && prev) { prev.x1 = cell.x1; continue; }
      prev = { x0: cell.x0, x1: cell.x1, kind, order: order++ };
      typed.push(prev);
    }
  }
  const cols: Col[] = [];
  const add = (c: Col, onlyPeriods: boolean) => {
    const hit = cols.find(k => overlaps(k, c));
    if (!hit) { cols.push({ x0: c.x0, x1: c.x1, kind: c.kind }); return; }
    if (hit.kind === c.kind && (!onlyPeriods || hit.kind === 'period')) {
      hit.x0 = Math.min(hit.x0, c.x0);
      hit.x1 = Math.max(hit.x1, c.x1);
    }
  };
  for (const c of typed) if (c.kind !== 'period') add(c, false);
  for (const c of typed) if (c.kind === 'period') add(c, true);
  return cols.sort((a, b) => a.x0 - b.x0);
}

// Amounts are right-aligned under a centred header: they overlap it or sit just
// right of it, never clearly left of it (what sits left is a box code).
function columnOf(cell: LayoutCell, cols: Col[]): Col | null {
  let best: Col | null = null;
  let bestScore = Infinity;
  for (const col of cols) {
    let gap = 0;
    if (cell.x1 < col.x0) { gap = col.x0 - cell.x1; if (gap > 3) continue; }
    else if (cell.x0 > col.x1) { gap = cell.x0 - col.x1; if (gap > 30) continue; }
    const score = gap + 0.25 * Math.abs((cell.x0 + cell.x1) / 2 - (col.x0 + col.x1) / 2);
    if (score < bestScore) { bestScore = score; best = col; }
  }
  return best;
}

type FigureKey = keyof KeyFigures | 'totalPassif' | 'resultatPassif'
  | 'produitsFinanciers' | 'chargesFinancieres' | 'produitsExceptionnels' | 'chargesExceptionnelles' | 'ventes';

// Tax-form boxes, by form. A figure listed for several boxes is their sum.
const BOXES: Record<string, Record<string, FigureKey>> = {
  '2033A:actif': { '044': 'immobilisationsNettes', '080': 'tresorerie', '084': 'tresorerie', '110': 'totalBilan' },
  '2033A:passif': { '142': 'capitauxPropres', '156': 'dettesFinancieres', '180': 'totalPassif', '136': 'resultatPassif' },
  '2033B:resultat': {
    '210': 'ventes', '214': 'ventes', '218': 'ventes', '270': 'resultatExploitation',
    '280': 'produitsFinanciers', '294': 'chargesFinancieres', '290': 'produitsExceptionnels', '300': 'chargesExceptionnelles',
    '306': 'impotSocietes', '310': 'resultatNet',
  },
  '2050:actif': { BJ: 'immobilisationsNettes', CD: 'tresorerie', CF: 'tresorerie', CO: 'totalBilan' },
  '2051:passif': { DL: 'capitauxPropres', DS: 'dettesFinancieres', DT: 'dettesFinancieres', DU: 'dettesFinancieres', EE: 'totalPassif', DI: 'resultatPassif' },
  '2052:resultat': { FL: 'chiffreAffaires', GG: 'resultatExploitation', GV: 'resultatFinancier' },
  '2053:resultat': { HI: 'resultatExceptionnel', HK: 'impotSocietes', HN: 'resultatNet' },
};

// Labelled totals of a statement without account lines.
const LABELS: Record<Statement, [RegExp, FigureKey][]> = {
  actif: [
    [/^(total )?actif immobilise$/, 'immobilisationsNettes'],
    [/^valeurs mobilieres de placement$/, 'tresorerie'],
    [/^disponibilites$/, 'tresorerie'],
    [/^total (general|actif|de l'actif)$/, 'totalBilan'],
  ],
  passif: [
    [/^(total )?capitaux propres$/, 'capitauxPropres'],
    [/^emprunts et dettes assimilees$/, 'dettesFinancieres'],
    [/^emprunts et dettes aupres des etablissements de credits?$/, 'dettesFinancieres'],
    [/^emprunts obligataires convertibles$/, 'dettesFinancieres'],
    [/^autres emprunts obligataires$/, 'dettesFinancieres'],
    [/^comptes courants d'associes$/, 'comptesCourants'],
    [/^total (general|passif|du passif)$/, 'totalPassif'],
    [/^resultat de l'exercice$/, 'resultatPassif'],
  ],
  resultat: [
    [/^(montant net du )?chiffres? d'affaires? nets?$/, 'chiffreAffaires'],
    [/^ventes de marchandises$/, 'ventes'],
    [/^production vendue$/, 'ventes'],
    [/^resultat d'exploitation$/, 'resultatExploitation'],
    [/^resultat financier$/, 'resultatFinancier'],
    [/^(total des )?produits financiers$/, 'produitsFinanciers'],
    [/^(total des )?charges financieres$/, 'chargesFinancieres'],
    [/^resultat exceptionnel$/, 'resultatExceptionnel'],
    [/^(total des )?produits exceptionnels$/, 'produitsExceptionnels'],
    [/^(total des )?charges exceptionnelles$/, 'chargesExceptionnelles'],
    [/^impots sur les benefices$/, 'impotSocietes'],
    [/^(benefices? ou pertes?|resultat de l'exercice|resultat net)$/, 'resultatNet'],
  ],
};

const ACCOUNT_RE = /^(\d{6,8})\s*[\u2013\u2014-]\s*(\S.*)$/;

function cleanLabel(text: string): string {
  return plain(text)
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[’`]/g, "'")
    .replace(/^\s*(\d\s*-|-)\s*/, '')
    .replace(/\s*:\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function formOf(page: LayoutPage): string | null {
  for (const row of page.slice(0, 4)) {
    const m = plain(row.map(c => c.text).join(' ')).match(/n[°o]\s?(20(?:33|5[0-3]))[\s-]{0,3}([a-g])?\b/);
    if (m) return m[1] + (m[2] ? m[2].toUpperCase() : '');
  }
  return null;
}

interface Section {
  statement: Statement;
  detailed: boolean;
  form: string | null;
  start: number;
  cols: Col[] | null;
  current: Col | null;
  previous: Col | null;
}

export function readLayout(pages: LayoutPage[]): LayoutReading {
  const accounts = new Map<string, AccountLine>();
  // A set of accounts often ends with its tax forms: the same totals, once by
  // name and once by box. The two readings are kept apart and never added up.
  const byName = new Map<FigureKey, Pair>();
  const byBox = new Map<FigureKey, Pair>();
  const used = new Set<string>();
  // The side of a detailed balance sheet carries over to its following pages.
  let detailedSide: Statement | null = null;

  const record = (sums: Map<FigureKey, Pair>, key: FigureKey, source: string, pair: Pair) => {
    const id = `${key}:${source}`;
    if (used.has(id)) return; // a page printed twice counts once
    used.add(id);
    const have = sums.get(key);
    sums.set(key, have ? { current: round2(have.current + pair.current), previous: round2(have.previous + pair.previous) } : pair);
  };

  for (const page of pages) {
    const form = formOf(page);
    let above = ''; // the line before, when it carries words only
    let section: Section | null = null;
    const open = (statement: Statement, detailed: boolean, start: number) => {
      section = { statement, detailed, form, start, cols: null, current: null, previous: null };
    };
    let detailedBilan = false;

    if (form === '2033B' || form === '2052' || form === '2053') open('resultat', false, 0);
    else if (form === '2050') open('actif', false, 0);
    else if (form === '2051') open('passif', false, 0);

    for (let i = 0; i < page.length; i++) {
      const row = page[i];
      if (row.length === 0) continue;
      const words = row.filter(c => !isAmount(c)).map(c => c.text).join(' ');
      const title = plain(words).replace(/[^a-z0-9' -]/g, ' ').replace(/\s+/g, ' ').trim();
      const first = plain(row[0].text).trim();

      if (form) {
        if (form === '2033A' && (first === 'actif' || first === 'passif')) { open(first, false, i); continue; }
        if (form === '2033B' && /^b - resultat fiscal/.test(title)) { section = null; continue; }
      } else if (/^bilan detaille/.test(title)) {
        detailedBilan = true;
        section = null;
        if (detailedSide) open(detailedSide, true, i);
        continue;
      } else if (/^compte de resultat detaille/.test(title)) {
        detailedBilan = false;
        open('resultat', true, i);
        continue;
      } else if (detailedBilan && row.length === 1 && (first === 'actif' || first === 'passif')) {
        detailedSide = first;
        open(first, true, i);
        continue;
      } else if (/^bilan ?-? ?actif\b/.test(title)) { detailedBilan = false; open('actif', false, i); continue; }
      else if (/^bilan ?-? ?passif\b/.test(title)) { detailedBilan = false; open('passif', false, i); continue; }
      else if (/^compte de resultat\b/.test(title) && !/detail/.test(title)) { detailedBilan = false; open('resultat', false, i); continue; }
      else if (/^(detail|annexe|soldes intermediaires|tableau)/.test(title)) { section = null; detailedBilan = false; continue; }

      const s = section as Section | null;
      const labelAbove = above;
      above = row.some(isAmount) ? '' : words;
      if (!s) continue;
      if (!row.some(isAmount)) continue;

      if (!s.cols) {
        s.cols = buildColumns(page.slice(Math.max(0, s.start - 4), i));
        const values = s.cols.filter(c => c.kind === 'net' || c.kind === 'total');
        const pick = values.length > 0 ? values : s.cols.filter(c => c.kind === 'period');
        s.current = pick[0] ?? null;
        s.previous = pick[1] ?? null;
        // These two forms print the year before in a last column without a header.
        if (s.current && !s.previous && (form === '2052' || form === '2053')) {
          s.previous = { x0: s.current.x1 + 60, x1: s.current.x1 + 110, kind: 'period' };
          s.cols.push(s.previous);
        }
      }
      // A figure printed above the column headers (the form's year, a page number).
      if (!s.current) { if (i - s.start < 12) s.cols = null; continue; }

      let cur: number | null = null;
      let prev: number | null = null;
      const loose: LayoutCell[] = [];
      for (const cell of row) {
        const n = parseAmount(cell.text);
        // Statements without account lines are in whole euros: a figure with
        // decimals there is a percentage.
        const decimals = /[.,]\d{1,2}$/.test(cell.text.trim());
        const col = n !== null && (s.detailed || !decimals) ? columnOf(cell, s.cols) : null;
        if (col && col === s.current) { if (cur === null) cur = n; }
        else if (col && col === s.previous) { if (prev === null) prev = n; }
        else loose.push(cell); // a box code may stand under another column's header
      }
      if (cur === null && prev === null) continue;
      const pair: Pair = { current: cur ?? 0, previous: prev ?? 0 };
      // The name is what stands left of the first figure; a "100,00%" further right is not part of it.
      const firstFigure = Math.min(...row.filter(isAmount).map(c => c.x0));
      const label = loose.filter(c => !isAmount(c) && c.x0 < firstFigure).map(c => c.text).join(' ').trim();

      if (s.detailed) {
        const m = label.match(ACCOUNT_RE);
        if (!m) continue;
        const key = `${s.statement}:${m[1]}:${m[2]}`;
        if (!accounts.has(key)) accounts.set(key, { number: m[1], label: m[2].trim(), statement: s.statement, ...pair });
        continue;
      }
      if (s.form) {
        const boxes = BOXES[`${s.form}:${s.statement}`];
        if (!boxes) continue;
        const codeOf = (cells: LayoutCell[]) => {
          // "D L" is box DL; a box code may also end a cell ("VII 306").
          const codes = cells.flatMap(c => [c.text.replace(/\s/g, ''), ...c.text.split(/\s+/)]).map(c => c.toUpperCase());
          return codes.find(c => boxes[c]);
        };
        const code = codeOf(loose);
        if (code) { record(byBox, boxes[code], code, pair); continue; }
        // The official form prints one amount between the two lines of a brace
        // ("Production vendue { biens / services"), so it has no box of its own.
        // Only this turnover case is read: both empty boxes around it are turnover.
        const cols = s.cols;
        const around = [i - 2, i - 1, i + 1, i + 2]
          .map(j => page[j])
          .filter(r => r && !r.some(c => isAmount(c) && columnOf(c, cols) === s.current))
          .map(r => codeOf(r))
          .filter((c): c is string => !!c);
        if (around.length >= 2 && around.every(c => boxes[c] === 'ventes')) {
          record(byBox, 'ventes', `between:${around.join('+')}`, pair);
        }
        continue;
      }
      // A total whose name is printed on the line just above its amounts.
      const clean = cleanLabel(label || labelAbove);
      for (const [re, key] of LABELS[s.statement]) {
        if (re.test(clean)) { record(byName, key, re.source, pair); break; }
      }
    }
  }

  const sums = byBox.size > byName.size ? byBox : byName;
  const figures: Partial<KeyFigures> = {};
  const keys: (keyof KeyFigures)[] = [
    'chiffreAffaires', 'resultatExploitation', 'resultatFinancier', 'resultatExceptionnel', 'impotSocietes', 'resultatNet',
    'totalBilan', 'immobilisationsNettes', 'tresorerie', 'capitauxPropres', 'dettesFinancieres', 'comptesCourants',
  ];
  for (const k of keys) { const v = sums.get(k); if (v) figures[k] = v; }
  const zero: Pair = { current: 0, previous: 0 };
  const diff = (a: FigureKey, b: FigureKey): Pair | null => {
    const x = sums.get(a), y = sums.get(b);
    if (!x && !y) return null;
    return { current: round2((x ?? zero).current - (y ?? zero).current), previous: round2((x ?? zero).previous - (y ?? zero).previous) };
  };
  if (!figures.chiffreAffaires && sums.get('ventes')) figures.chiffreAffaires = sums.get('ventes');
  if (!figures.resultatFinancier) { const d = diff('produitsFinanciers', 'chargesFinancieres'); if (d) figures.resultatFinancier = d; }
  if (!figures.resultatExceptionnel) { const d = diff('produitsExceptionnels', 'chargesExceptionnelles'); if (d) figures.resultatExceptionnel = d; }
  // An income statement that gives its operating and net results was read in
  // full: a line it leaves empty is zero. A balance sheet likewise.
  if (figures.resultatNet && figures.resultatExploitation) {
    figures.chiffreAffaires ??= zero;
    figures.resultatFinancier ??= zero;
    figures.resultatExceptionnel ??= zero;
    figures.impotSocietes ??= zero;
  }
  if (figures.totalBilan) {
    figures.immobilisationsNettes ??= zero;
    figures.tresorerie ??= zero;
  }
  if (figures.capitauxPropres && sums.get('totalPassif')) figures.dettesFinancieres ??= zero;
  if (!figures.resultatNet && sums.get('resultatPassif')) figures.resultatNet = sums.get('resultatPassif');

  return {
    accounts: [...accounts.values()],
    figures,
    totalPassif: sums.get('totalPassif') ?? null,
    resultatPassif: sums.get('resultatPassif') ?? null,
  };
}

/**
 * Completes a document the text reader could not turn into figures. Leaves a
 * document that already has its account lines untouched.
 */
export function applyLayout(doc: ParsedFiscalDocument, pages: LayoutPage[]): void {
  if (doc.accounts.length > 0) return;
  if (doc.docType !== 'comptes_annuels' && doc.docType !== 'liasse_fiscale' && doc.docType !== 'autre') return;
  if (doc.docType === 'liasse_fiscale' && doc.fiscalYear === null) {
    const end = closingDateBelowLabel(pages);
    if (end) { doc.periodEnd = end; doc.fiscalYear = Number(end.slice(0, 4)); }
  }
  const read = readLayout(pages);
  const has = (st: Statement) => read.accounts.some(a => a.statement === st);

  if (has('actif') && has('passif') && has('resultat')) {
    const k = computeKeyFigures(read.accounts);
    doc.accounts = read.accounts;
    doc.keyFigures = k;
    doc.docType = 'comptes_annuels';
    const passif = round2(read.accounts.filter(a => a.statement === 'passif').reduce((t, a) => t + a.current, 0) + k.resultatNet.current);
    doc.checks.push({ name: 'passif', ok: near(passif, k.totalBilan.current), expected: k.totalBilan.current, found: passif });
    // The summary pages of the same document print the totals in whole euros.
    const total = read.figures.totalBilan;
    if (total) doc.checks.push({ name: 'actif', ok: near(k.totalBilan.current, total.current, 2), expected: total.current, found: k.totalBilan.current });
    const net = read.resultatPassif;
    if (net) doc.checks.push({ name: 'resultat', ok: near(k.resultatNet.current, net.current, 2), expected: net.current, found: k.resultatNet.current });
    return;
  }

  const f = read.figures;
  if (Object.keys(f).length === 0) return;
  doc.keyFigures = f;
  if (doc.docType === 'autre') doc.docType = 'comptes_annuels';
  if (f.totalBilan && read.totalPassif) {
    doc.checks.push({ name: 'passif', ok: near(read.totalPassif.current, f.totalBilan.current, 2), expected: f.totalBilan.current, found: read.totalPassif.current });
  }
  if (f.resultatNet && f.resultatExploitation && f.resultatFinancier && f.resultatExceptionnel && f.impotSocietes) {
    const built = round2(f.resultatExploitation.current + f.resultatFinancier.current + f.resultatExceptionnel.current - f.impotSocietes.current);
    doc.checks.push({ name: 'resultat', ok: near(built, f.resultatNet.current, 2), expected: f.resultatNet.current, found: built });
  } else if (f.resultatNet && read.resultatPassif && f.resultatNet !== read.resultatPassif) {
    doc.checks.push({ name: 'resultat', ok: near(read.resultatPassif.current, f.resultatNet.current, 2), expected: f.resultatNet.current, found: read.resultatPassif.current });
  }
}

// The tax office's own form prints the closing date in a box under "Exercice N clos le".
function closingDateBelowLabel(pages: LayoutPage[]): string | null {
  for (const page of pages.slice(0, 8)) {
    for (let i = 0; i < page.length; i++) {
      const label = page[i].find(c => /^exercice n,? clos le/.test(plain(c.text)));
      if (!label) continue;
      for (const row of page.slice(i, i + 3)) {
        for (const c of row) {
          const m = c.text.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
          if (m && c.x1 > label.x0 - 20 && c.x0 < label.x1 + 80 && Number(m[3]) > 1990 && Number(m[3]) < 2100) return `${m[3]}-${m[2]}-${m[1]}`;
        }
      }
    }
  }
  return null;
}

// Some software writes its text one letter at a time, or cuts a word where it
// adjusts the spacing ("TOT" + "AL"). Pieces that touch are one word, a small gap
// between letters is a space; real table cells stand further apart than that.
export function joinLetters(cells: LayoutCell[]): LayoutRow {
  const out: LayoutCell[] = [];
  let lastPiece = '';
  for (const cell of cells) {
    const prev = out[out.length - 1];
    const gap = prev ? cell.x0 - prev.x1 : Infinity;
    if (prev && (gap <= 0.5 || (gap <= 4 && (cell.text.length === 1 || lastPiece.length === 1)))) {
      prev.text += (gap > 1 ? ' ' : '') + cell.text;
      prev.x1 = Math.max(prev.x1, cell.x1);
    } else {
      out.push({ ...cell });
    }
    lastPiece = cell.text;
  }
  return out;
}

// Longer than any set of accounts seen; keeps a hostile PDF from stalling the reader.
const MAX_PAGES = 120;

export async function extractPdfLayout(buffer: Uint8Array): Promise<LayoutPage[]> {
  ensureDomMatrix();
  const g = globalThis as any;
  if (!g.pdfjsWorker) {
    // @ts-ignore the worker build ships no types
    g.pdfjsWorker = await import('../../../node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs');
  }
  // @ts-ignore the legacy build ships no types at this path
  const { getDocument } = await import('../../../node_modules/pdfjs-dist/legacy/build/pdf.mjs');
  const pdf = await getDocument({ data: new Uint8Array(buffer), useSystemFonts: true, isEvalSupported: false }).promise;
  const pages: LayoutPage[] = [];
  try {
    for (let p = 1; p <= Math.min(pdf.numPages, MAX_PAGES); p++) {
      const content = await (await pdf.getPage(p)).getTextContent();
      const lines: { y: number; cells: LayoutCell[] }[] = [];
      for (const item of content.items as any[]) {
        const text = typeof item.str === 'string' ? item.str.trim() : '';
        if (!text) continue;
        const x0 = item.transform[4], y = item.transform[5];
        let line = lines.find(l => Math.abs(l.y - y) < 3);
        if (!line) { line = { y, cells: [] }; lines.push(line); }
        line.cells.push({ x0, x1: x0 + (item.width || 0), text });
      }
      lines.sort((a, b) => b.y - a.y);
      pages.push(lines.map(l => joinLetters(l.cells.sort((a, b) => a.x0 - b.x0))));
    }
  } finally {
    await pdf.destroy?.();
  }
  return pages;
}
