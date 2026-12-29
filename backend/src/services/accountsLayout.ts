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
  /** Employee profit-sharing (form 2053), part of the net result. */
  participation: Pair | null;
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
interface Col { x0: number; x1: number; kind: ColKind; /** closing date printed in the header, yyyymmdd */ date?: string }

// "du 01/01/31" opens a period: only a closing date tells which year a column is.
function headerDate(text: string): string | undefined {
  const p = plain(text).trim();
  // "Exercice N-1 | Exercice N" has no date but says which is which.
  if (/^(exercice )?n-1$/.test(p)) return '0';
  if (/^(exercice )?n$/.test(p)) return '1';
  const m = p.match(/(?:^|au |net )(\d{2})\/(\d{2})\/(\d{2}|\d{4})$/);
  if (!m) return undefined;
  return `${m[3].length === 2 ? `20${m[3]}` : m[3]}${m[2]}${m[1]}`;
}

function headerKind(text: string): ColKind | null {
  const p = plain(text).trim();
  if (/^%$|^\(%\)$|^var\.$|^abs\.$/.test(p)) return 'pct';
  if (/^variation|^absolue$|^\(montant\)$/.test(p)) return 'var';
  if (/^brut$/.test(p)) return 'brut';
  if (/^amort|^depreciations$|^provisions$/.test(p)) return 'amort';
  if (/^(montant )?net( au)? ?(\d{2}\/\d{2}\/\d{2,4})?$/.test(p)) return 'net';
  if (/^total$/.test(p)) return 'total';
  if (/^(au |du )?\d{2}\/\d{2}\/\d{2,4}$|^\d{1,2} mois$|^exercice n(-1)?$|^n(-1)?$/.test(p)) return 'period';
  if (/^france$|^export/.test(p)) return 'other';
  return null;
}

const overlaps = (a: { x0: number; x1: number }, b: { x0: number; x1: number }) => a.x0 <= b.x1 && b.x0 <= a.x1;
// A loss is printed "-3 000", "- 3 000", "\u22123 000" or "(3 000)".
function amountOf(text: string): number | null {
  let t = text.trim().replace(/\u2212/g, '-');
  let negative = false;
  // "(3)" is a footnote mark, "(3 000)" a loss.
  const inBrackets = t.match(/^\((-?\s?\d[\d \u00a0\u202f]{2,}(?:[.,]\d+)?)\)$/);
  if (inBrackets) { negative = true; t = inBrackets[1].trim(); }
  const signed = t.match(/^-\s+(\d.*)$/);
  if (signed) { negative = !negative; t = signed[1]; }
  const n = parseAmount(t);
  if (n === null) return null;
  return negative ? -n : n;
}
const isAmount = (c: LayoutCell) => amountOf(c.text) !== null;
const HEADER_MIN_X = 180; // labels sit left of this, column headers right of it

// Column headers are printed over one to three lines, sometimes with the date
// beside the word ("Net 31/12/2021") and sometimes under it.
function buildColumns(rows: LayoutRow[]): Col[] {
  const typed: (Col & { order: number })[] = [];
  let order = 0;
  for (const row of rows) {
    if (row.some(isAmount)) continue;
    let prev: (Col & { order: number }) | null = null;
    const headers = row.filter(c => c.x0 >= HEADER_MIN_X && headerKind(c.text));
    const nets = headers.filter(c => ['net', 'total'].includes(headerKind(c.text) as string)).length;
    const lastHeader = headers[headers.length - 1];
    for (const cell of row) {
      const kind = cell.x0 >= HEADER_MIN_X ? headerKind(cell.text) : null;
      if (!kind) { prev = null; continue; }
      // "Net 31/12/2031" and "Amort. provisions" are one heading in two pieces;
      // a date further away heads a column of its own.
      const gap = prev ? cell.x0 - prev.x1 : Infinity;
      const alone = nets === 1 && cell === lastHeader; // "Brut | Amort. | Net | 31/12/2030"
      const beside = prev && ((kind === 'period' && (prev.kind === 'net' || prev.kind === 'total') && (gap <= 8 || (gap <= 22 && !alone)))
        || (kind === 'amort' && prev.kind === 'amort' && gap <= 22));
      if (beside && prev) { prev.x1 = cell.x1; prev.date ??= headerDate(cell.text); continue; }
      prev = { x0: cell.x0, x1: cell.x1, kind, order: order++, date: headerDate(cell.text) };
      typed.push(prev);
    }
  }
  const cols: Col[] = [];
  const add = (c: Col, onlyPeriods: boolean) => {
    const hit = cols.find(k => overlaps(k, c));
    if (!hit) { cols.push({ x0: c.x0, x1: c.x1, kind: c.kind, date: c.date }); return; }
    // A date under "Net au" belongs to that column, whatever it is called.
    hit.date ??= c.date;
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
  | 'produitsFinanciers' | 'chargesFinancieres' | 'produitsExceptionnels' | 'chargesExceptionnelles' | 'ventes' | 'participation' | 'dettesTotal';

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
  '2053:resultat': { HI: 'resultatExceptionnel', HJ: 'participation', HK: 'impotSocietes', HN: 'resultatNet' },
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
    [/^emprunts et dettes assimilees$/, 'dettesTotal'],
    [/^emprunts et dettes aupres des etablissements de credits?$/, 'dettesFinancieres'],
    [/^emprunts obligataires convertibles$/, 'dettesFinancieres'],
    [/^autres emprunts obligataires$/, 'dettesFinancieres'],
    [/^comptes courants d'associes$/, 'comptesCourants'],
    [/^total (general|passif|du passif)$/, 'totalPassif'],
    [/^resultat de l'exercice$/, 'resultatPassif'],
  ],
  resultat: [
    [/^(montant net du )?chiffres? d'affaires?( nets?)?$/, 'chiffreAffaires'],
    // Without a turnover line, turnover is goods sold plus production sold.
    [/^ventes de marchandises$/, 'ventes'],
    [/^production vendue( de| \(|$)/, 'ventes'],
    [/^production vendue (biens|services)$/, 'ventes'],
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
  if (text.length > 200) return ''; // no total has a name that long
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

// A box code is a cell of its own ("044", "DL", "D L") or ends a cell of words
// ("VII 306"). Never part of an amount ("9 084"), never a word ("du").
function codeCells(row: LayoutRow): { code: string; x0: number; x1: number }[] {
  const out: { code: string; x0: number; x1: number }[] = [];
  for (const c of row) {
    if (c.text.length > 40) continue;
    const t = c.text.trim();
    if (/^[IVX]+$/.test(t)) continue; // "II", "VI": the numeral of a total, not a box
    const whole = t.match(/^(\d{3}|[A-Z]{2}|[A-Z] [A-Z])$/);
    const last = whole ? null : t.match(/[^\d\s]\S*\s+(\d{3})$/);
    const code = whole ? whole[1].replace(' ', '') : last ? last[1] : null;
    if (code) out.push({ code, x0: c.x0, x1: c.x1 });
  }
  return out;
}

// Left edge of the first amount that follows a cell on its line.
function firstFigureAfter(row: LayoutRow, cell: { x0: number; x1: number }): number {
  const next = row.filter(c => c.x0 > cell.x0 && isAmount(c) && !/^\d{3}$/.test(c.text.trim())).map(c => c.x0);
  return next.length > 0 ? Math.min(...next) : Infinity;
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

  // Figures with a line that could not be read for sure: left out, never
  // summed, subtracted or taken for zero.
  const badName = new Set<FigureKey>();
  const badBox = new Set<FigureKey>();
  let unsure = false;
  const record = (sums: Map<FigureKey, Pair>, key: FigureKey, source: string, pair: Pair) => {
    if (unsure) { (sums === byBox ? badBox : badName).add(key); return; }
    const id = `${key}:${source}`;
    if (used.has(id)) return; // a page printed twice counts once
    used.add(id);
    const have = sums.get(key);
    sums.set(key, have ? { current: round2(have.current + pair.current), previous: round2(have.previous + pair.previous) } : pair);
  };

  // Amounts in thousands are not the amounts of the accounts.
  const inThousands = pages.some(page => page.some(row => row.some(c => c.text.length < 200 && /en (milliers|k) ?d.euros|\bk€|\bkeur\b/i.test(c.text))));
  for (const page of inThousands ? [] : pages) {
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
      // A forecast is not the accounts of the year.
      if (section && /previsionnel|budget/.test(title) && !row.some(isAmount)) { section = null; continue; }

      const s = section as Section | null;
      const labelAbove = above;
      above = row.some(isAmount) ? '' : words;
      if (!s) continue;
      if (!row.some(isAmount)) continue;

      if (!s.cols) {
        s.cols = buildColumns(page.slice(Math.max(0, s.start - 4), i));
        const values = s.cols.filter(c => c.kind === 'net' || c.kind === 'total');
        const periods = s.cols.filter(c => c.kind === 'period');
        const pick = values.length > 0 ? values : periods;
        s.current = pick[0] ?? null;
        // "Brut | Amort. | Net | 31/12/2030": the year before has only its date.
        s.previous = pick[1] ?? (values.length === 1 ? periods.find(c => c.x0 > values[0].x1) ?? null : null);
        // Some firms print the earlier year first: the closing dates decide.
        if (s.current?.date && s.previous?.date && s.current.date < s.previous.date) {
          [s.current, s.previous] = [s.previous, s.current];
        }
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
      let curCell: LayoutCell | null = null;
      let prevCell: LayoutCell | null = null;
      unsure = false;
      const loose: LayoutCell[] = [];
      const isYear = (c: Col | null) => c !== null && (c === s.current || c === s.previous);
      for (const cell of row) {
        const n = amountOf(cell.text);
        const text = cell.text.trim();
        const where = cell.x0 >= HEADER_MIN_X ? columnOf(cell, s.cols) : null;
        // Statements without account lines are in whole euros: a figure with
        // decimals there is a percentage, in a column of its own.
        const decimals = /[.,]\d{1,2}\)?$/.test(text);
        const col = n !== null && (s.detailed || !decimals) ? where : null;
        // Digits that do not read as an amount where an amount is expected, a
        // sign or bracket left on its own, a figure with decimals in a year
        // column, a figure under no heading at all.
        if (n === null && /\d/.test(text) && !/%/.test(text) && text.length < 30 && isYear(where)) unsure = true;
        if (/^[-\u2212()]+$/.test(text)) unsure = true;
        if (n !== null && !s.detailed && decimals && where && isYear(where) && overlaps(cell, where)) unsure = true;
        if (n !== null && where === null && (s.detailed || !decimals) && cell.x0 >= HEADER_MIN_X && !/^\d{1,3}$/.test(text)) unsure = true;
        if (col && col === s.current) {
          if (cur === null) { cur = n; curCell = cell; } else unsure = true; // two figures for one column
        } else if (col && col === s.previous) {
          if (prev === null) { prev = n; prevCell = cell; } else unsure = true;
        } else loose.push(cell);
      }
      // A wrong figure is worse than none: an unsure line is not stored, and
      // record() marks the figure it belongs to.
      if (cur === null && prev === null && !unsure) continue;
      const pair: Pair = { current: cur ?? 0, previous: prev ?? 0 };
      // The name is what stands left of the first figure; a "100,00%" further right is not part of it.
      const firstFigure = Math.min(...row.filter(isAmount).map(c => c.x0));
      // nor is an unreadable figure standing in a column.
      const inColumn = (c: LayoutCell) => /\d/.test(c.text) && c.x0 >= HEADER_MIN_X && isYear(columnOf(c, s.cols as Col[]));
      const label = loose.filter(c => !isAmount(c) && c.x0 < firstFigure && !inColumn(c)).map(c => c.text).join(' ').trim();
      // A few digits touching an amount are the start of that amount, cut off.
      for (const value of [curCell, prevCell]) {
        if (value && loose.some(c => isAmount(c) && c.x1 <= value.x0 && value.x0 - c.x1 < 15)) unsure = true;
      }

      if (s.detailed) {
        const m = label.match(ACCOUNT_RE);
        if (!m || unsure) continue;
        const key = `${s.statement}:${m[1]}:${m[2]}`;
        if (!accounts.has(key)) accounts.set(key, { number: m[1], label: m[2].trim(), statement: s.statement, ...pair });
        continue;
      }
      if (s.form) {
        const boxes = BOXES[`${s.form}:${s.statement}`];
        if (!boxes) continue;
        const valueCell = curCell ?? prevCell;
        const allCodes = codeCells(row.filter(c => c !== curCell && c !== prevCell));
        // Assets: the box is the first code of the line, before the gross
        // amount (a gross amount of "110" is not box 110). Elsewhere it is the
        // code just left of the amount.
        const code = s.statement === 'actif' || !valueCell
          ? allCodes[0]?.code
          : allCodes.filter(c => c.x1 <= valueCell.x0 + 1).pop()?.code;
        if (code && boxes[code]) { record(byBox, boxes[code], code, pair); continue; }
        if (allCodes.length > 0) continue;
        // The official form prints one amount between the two lines of a brace
        // ("Production vendue { biens / services"), so it has no box of its own.
        // Only this turnover case is read: an empty turnover box just above and
        // one just below.
        const emptyBox = (from: number, step: number) => {
          for (let j = from; j !== from + 2 * step; j += step) {
            const r = page[j];
            if (!r) return null;
            const found = codeCells(r).map(c => c.code).filter(c => boxes[c]);
            if (r.some(c => /^[-\u2212()]+$/.test(c.text.trim()))) return null;
            if (found.length === 0) continue;
            return r.some(c => isAmount(c) && s.current !== null && overlaps(c, s.current)) ? null : found[found.length - 1];
          }
          return null;
        };
        const up = emptyBox(i - 1, -1), down = emptyBox(i + 1, 1);
        if (up && down && boxes[up] === 'ventes' && boxes[down] === 'ventes') record(byBox, 'ventes', `between:${up}+${down}`, pair);
        continue;
      }
      // A total whose name is printed on the line just above its amounts.
      const clean = cleanLabel(label || labelAbove);
      for (const [re, key] of LABELS[s.statement]) {
        // Goods and services sold are two lines under one name pattern.
        if (re.test(clean)) { record(byName, key, key === 'ventes' ? clean : re.source, pair); break; }
      }
    }
  }

  const sums = byBox.size + badBox.size > byName.size + badName.size ? byBox : byName;
  const bad = sums === byBox ? badBox : badName;
  for (const k of bad) sums.delete(k);
  // The parent line already holds its sub-lines.
  if (sums.get('dettesTotal') || bad.has('dettesTotal')) {
    sums.delete('dettesFinancieres');
    const all = sums.get('dettesTotal');
    if (all && !bad.has('dettesTotal')) sums.set('dettesFinancieres', all); else bad.add('dettesFinancieres');
  }
  const figures: Partial<KeyFigures> = {};
  const keys: (keyof KeyFigures)[] = [
    'chiffreAffaires', 'resultatExploitation', 'resultatFinancier', 'resultatExceptionnel', 'impotSocietes', 'resultatNet',
    'totalBilan', 'immobilisationsNettes', 'tresorerie', 'capitauxPropres', 'dettesFinancieres', 'comptesCourants',
  ];
  for (const k of keys) { const v = sums.get(k); if (v) figures[k] = v; }
  const zero: Pair = { current: 0, previous: 0 };
  const diff = (a: FigureKey, b: FigureKey): Pair | null => {
    const x = sums.get(a), y = sums.get(b);
    if ((!x && !y) || bad.has(a) || bad.has(b)) return null;
    return { current: round2((x ?? zero).current - (y ?? zero).current), previous: round2((x ?? zero).previous - (y ?? zero).previous) };
  };
  const fromBoxes = sums === byBox;
  // Turnover is the sum of its sales lines (three boxes on a tax form).
  if (!figures.chiffreAffaires && sums.get('ventes')) figures.chiffreAffaires = sums.get('ventes');
  if (!figures.resultatFinancier) { const d = diff('produitsFinanciers', 'chargesFinancieres'); if (d) figures.resultatFinancier = d; }
  if (!figures.resultatExceptionnel) { const d = diff('produitsExceptionnels', 'chargesExceptionnelles'); if (d) figures.resultatExceptionnel = d; }
  if (!figures.resultatNet && sums.get('resultatPassif')) figures.resultatNet = sums.get('resultatPassif');
  // A line the statement leaves empty is zero, but a line whose name was not
  // recognised is not. An income statement tells the two apart: its parts must
  // add up to its net result. Only a tax form, read box by box, does for the rest.
  if (figures.resultatNet && figures.resultatExploitation) {
    const filled: (keyof KeyFigures)[] = [];
    const parts: Record<string, FigureKey[]> = {
      resultatFinancier: ['resultatFinancier', 'produitsFinanciers', 'chargesFinancieres'],
      resultatExceptionnel: ['resultatExceptionnel', 'produitsExceptionnels', 'chargesExceptionnelles'],
      impotSocietes: ['impotSocietes'],
    };
    for (const k of ['resultatFinancier', 'resultatExceptionnel', 'impotSocietes'] as const) {
      if (!figures[k] && !parts[k].some(x => bad.has(x))) { figures[k] = zero; filled.push(k); }
    }
    const part = sums.get('participation') ?? zero;
    const adds = (col: 'current' | 'previous') => near(
      figures.resultatExploitation![col] + figures.resultatFinancier![col] + figures.resultatExceptionnel![col] - figures.impotSocietes![col] - part[col],
      figures.resultatNet![col], 2);
    const complete = figures.resultatFinancier && figures.resultatExceptionnel && figures.impotSocietes;
    if (filled.length > 0 && (!complete || !adds('current') || !adds('previous'))) for (const k of filled) delete figures[k];
  }
  if (fromBoxes) {
    if (figures.resultatNet && figures.resultatExploitation && !bad.has('ventes') && !bad.has('chiffreAffaires')) figures.chiffreAffaires ??= zero;
    if (figures.totalBilan) {
      if (!bad.has('immobilisationsNettes')) figures.immobilisationsNettes ??= zero;
      if (!bad.has('tresorerie')) figures.tresorerie ??= zero;
    }
    if (figures.capitauxPropres && sums.get('totalPassif') && !bad.has('dettesFinancieres')) figures.dettesFinancieres ??= zero;
  }

  return {
    participation: sums.get('participation') ?? null,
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
    const built = round2(f.resultatExploitation.current + f.resultatFinancier.current + f.resultatExceptionnel.current - f.impotSocietes.current - (read.participation?.current ?? 0));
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

// A page of accounts holds a few hundred pieces of text.
const MAX_ITEMS = 6000;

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
      let count = 0;
      for (const item of content.items as any[]) {
        const text = typeof item.str === 'string' ? item.str.trim() : '';
        if (!text) continue;
        if (++count > MAX_ITEMS) break;
        const x0 = item.transform[4], y = item.transform[5];
        let line = lines.filter(l => Math.abs(l.y - y) < 3).sort((a, b) => Math.abs(a.y - y) - Math.abs(b.y - y))[0];
        if (!line) { line = { y, cells: [] }; lines.push(line); }
        // Bold is sometimes drawn as the same text twice, a hair apart.
        if (line.cells.some(c => c.text === text && Math.abs(c.x0 - x0) < 1.5)) continue;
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
