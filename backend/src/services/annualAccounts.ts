// Reads the text of a French company's year-end documents (comptes annuels with
// their liasse fiscale, PV d'assemblée, rapport de gestion, rapport spécial,
// décision d'affectation, relevé de compte titres) and turns it into figures.
//
// The comptes annuels an accounting firm hands over carry a "détails de comptes"
// section: every general-ledger account with its balance for the year (N) and the
// year before (N-1). That is the whole trial balance, so everything else here is
// computed from it, and re-checked against the totals the accountant attests.
//
// Pure functions over text. `extractPdfText` is the only part that touches a PDF.

export type FiscalDocType =
  | 'comptes_annuels'
  | 'liasse_fiscale'
  | 'pv_assemblee'
  | 'rapport_gestion'
  | 'rapport_special'
  | 'affectation_resultat'
  | 'releve_titres'
  | 'autre';

export type Statement = 'actif' | 'passif' | 'resultat';

export interface AccountLine {
  number: string;
  label: string;
  statement: Statement;
  current: number;
  previous: number;
}

export interface Pair {
  current: number;
  previous: number;
}

export interface KeyFigures {
  chiffreAffaires: Pair;
  resultatExploitation: Pair;
  resultatFinancier: Pair;
  resultatExceptionnel: Pair;
  impotSocietes: Pair;
  resultatNet: Pair;
  totalBilan: Pair;
  immobilisationsNettes: Pair;
  tresorerie: Pair;
  capitauxPropres: Pair;
  dettesFinancieres: Pair;
  comptesCourants: Pair;
}

export interface Check {
  name: 'resultat' | 'actif' | 'passif' | 'attestation';
  ok: boolean;
  expected: number;
  found: number;
}

export interface ParsedFiscalDocument {
  docType: FiscalDocType;
  companyName: string | null;
  siren: string | null;
  fiscalYear: number | null;
  periodStart: string | null;
  periodEnd: string | null;
  accountant: string | null;
  accounts: AccountLine[];
  /** Every figure when the account lines were read; only those found otherwise. */
  keyFigures: Partial<KeyFigures> | null;
  attested: { totalBilan: number | null; chiffreAffaires: number | null; resultatNet: number | null } | null;
  tax: {
    forms: string[];
    taxGroup: boolean;
    deficitExercice: number | null;
    deficitsReportables: number | null;
  } | null;
  legal: {
    meetingDate: string | null;
    resultat: number | null;
    affectation: string | null;
    dividendes: boolean | null;
    conventions: string[];
  } | null;
  portfolio: { valuationDate: string | null; lines: number } | null;
  checks: Check[];
}

const MONTHS: Record<string, string> = {
  janvier: '01', fevrier: '02', mars: '03', avril: '04', mai: '05', juin: '06',
  juillet: '07', aout: '08', septembre: '09', octobre: '10', novembre: '11', decembre: '12',
};

const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// "1 234.56", "-1 234,56", "+1 000.00" → number. Anything else → null.
const NUM_RE = /^[+-]?\d{1,3}(?:[ \u00a0\u202f]\d{3})*(?:[.,]\d{1,2})?$|^[+-]?\d+(?:[.,]\d{1,2})?$/;
export function parseAmount(raw: string): number | null {
  const s = raw.trim();
  if (!NUM_RE.test(s)) return null;
  const n = Number(s.replace(/[ \u00a0\u202f]/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

const near = (a: number, b: number, tol = 0.011) => Math.abs(a - b) <= tol;
const round2 = (n: number) => Math.round(n * 100) / 100;

// The cells that follow an account label are: N, N-1, variation, variation %.
// Empty cells are simply absent, so the same three cells can mean different
// things. The variation (N minus N-1) settles which reading is the right one.
type Cell = number | '-';
export function solveColumns(cells: Cell[]): Pair | null {
  const nums = cells.filter((c): c is number => c !== '-');
  const endsWithDash = cells.length > 0 && cells[cells.length - 1] === '-';
  if (nums.length === 0) return null;
  if (nums.length >= 4) return { current: nums[0], previous: nums[1] };
  if (nums.length === 3) {
    const [a, b, c] = nums;
    if (near(a - b, c)) return { current: a, previous: b };
    if (near(b, -a)) return { current: 0, previous: a }; // N-1 only: variation = -a, then %
    if (near(a, b)) return { current: a, previous: 0 };
    return { current: a, previous: b };
  }
  if (nums.length === 2) {
    const [a, b] = nums;
    if (endsWithDash && near(a, b)) return { current: a, previous: 0 }; // new this year: N, variation, "-"
    if (near(b, -a) && a !== 0) return { current: 0, previous: a };
    return { current: a, previous: b };
  }
  return { current: nums[0], previous: 0 };
}

function cellsOf(line: string): Cell[] | null {
  const parts = line.split('\t').map(p => p.trim()).filter(p => p !== '');
  if (parts.length === 0) return null;
  const out: Cell[] = [];
  for (const p of parts) {
    if (p === '-') { out.push('-'); continue; }
    const n = parseAmount(p);
    if (n === null) return null;
    out.push(n);
  }
  return out;
}

// One line can fit two readings at once: "-50, 50, -100" is N = -50 with N-1 = 50
// and a variation of -100, or an empty N with N-1 = -50, a variation of 50 and
// -100 %. The second reading is kept aside; the balance sheet decides later.
const otherReading = new WeakMap<AccountLine, Pair>();
function secondReading(cells: Cell[]): Pair | null {
  const nums = cells.filter((c): c is number => c !== '-');
  if (nums.length !== 3) return null;
  const [a, b, c] = nums;
  return near(a - b, c) && near(b, -a) && near(c, -100) && a !== 0 ? { current: 0, previous: a } : null;
}

const SECTION_RE = /^(bilan actif|bilan passif|compte de resultat) detaille(.*)$/;
const ACCOUNT_RE = /^(\d{6,8})\s+(\S.*)$/;

export function parseAccounts(text: string): AccountLine[] {
  const lines = text.split(/\r?\n/);
  const byKey = new Map<string, AccountLine>();
  let statement: Statement | null = null;
  let skip = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const p = plain(line.trim());

    if (/n[°o]\s?20\d\d(\s?[a-z]{1,3})?(\s?bis)?\s?-\s?20\d\d/.test(p)) { statement = null; continue; } // liasse page
    // The firm prints the detailed accounts twice when it shows the ANC 2022-06
    // transition view, which also files some accounts under two headings. Only the
    // first page of that view says "Transition", so it stays off until the
    // "détails de comptes" divider that opens the plain view.
    if (p === 'details de comptes') { skip = false; statement = null; continue; }
    const sec = p.match(SECTION_RE);
    if (sec) {
      if (/\d\s*$/.test(sec[2])) continue; // table-of-contents entry, ends with a page number
      if (/transition/.test(sec[2])) skip = true;
      statement = sec[1] === 'bilan actif' ? 'actif' : sec[1] === 'bilan passif' ? 'passif' : 'resultat';
      continue;
    }
    if (!statement || skip) continue;

    const head = line.split('\t')[0].trim();
    const m = head.match(ACCOUNT_RE);
    if (!m) continue;

    const cells: Cell[] = [];
    const sameLine = cellsOf(line.split('\t').slice(1).join('\t'));
    if (sameLine) cells.push(...sameLine);
    let j = i + 1;
    while (j < lines.length && cells.length < 4) {
      // A bare page number on its own line is not an amount: amounts carry cents.
      const amounts = lines[j].split('\t').map(c => c.trim()).filter(Boolean).every(c => c === '-' || /[.,]\d{2}$/.test(c));
      const next = amounts ? cellsOf(lines[j]) : null;
      if (!next) break;
      cells.push(...next);
      j++;
    }
    i = j - 1;

    const pair = solveColumns(cells);
    if (!pair) continue;
    const key = `${statement}:${m[1]}:${m[2]}`;
    if (byKey.has(key)) continue;
    const account: AccountLine = { number: m[1], label: m[2].trim(), statement, current: pair.current, previous: pair.previous };
    const second = secondReading(cells);
    if (second) otherReading.set(account, second);
    byKey.set(key, account);
  }
  return [...byKey.values()];
}

function sum(accounts: AccountLine[], pick: (a: AccountLine) => boolean): Pair {
  let current = 0, previous = 0;
  for (const a of accounts) if (pick(a)) { current += a.current; previous += a.previous; }
  return { current: round2(current), previous: round2(previous) };
}
const minus = (a: Pair, b: Pair): Pair => ({ current: round2(a.current - b.current), previous: round2(a.previous - b.previous) });
const plus = (a: Pair, b: Pair): Pair => ({ current: round2(a.current + b.current), previous: round2(a.previous + b.previous) });

export function computeKeyFigures(accounts: AccountLine[]): KeyFigures {
  const res = (prefixes: string[]) => sum(accounts, a => a.statement === 'resultat' && prefixes.some(x => a.number.startsWith(x)));
  const on = (st: Statement, prefixes: string[]) => sum(accounts, a => a.statement === st && prefixes.some(x => a.number.startsWith(x)));

  const produits = res(['7']);
  const charges = res(['6']);
  const resultatNet = minus(produits, charges);
  const resultatFinancier = minus(res(['76', '786', '796']), res(['66', '686']));
  const resultatExceptionnel = minus(res(['77', '787', '797']), res(['67', '687']));
  const impotSocietes = res(['69']);
  const resultatExploitation = plus(minus(minus(resultatNet, resultatFinancier), resultatExceptionnel), impotSocietes);
  const equityAccounts = on('passif', ['10', '11', '12', '13', '14']);

  return {
    chiffreAffaires: res(['70']),
    resultatExploitation,
    resultatFinancier,
    resultatExceptionnel,
    impotSocietes,
    resultatNet,
    totalBilan: sum(accounts, a => a.statement === 'actif'),
    immobilisationsNettes: on('actif', ['2']),
    tresorerie: on('actif', ['50', '51', '53', '59']),
    capitauxPropres: plus(equityAccounts, resultatNet),
    dettesFinancieres: on('passif', ['16', '17']),
    comptesCourants: on('passif', ['45']),
  };
}

function frDate(day: string, month: string, year: string): string | null {
  const mm = MONTHS[plain(month)];
  if (!mm) return null;
  return `${year}-${mm}-${day.replace(/\D/g, '').padStart(2, '0')}`;
}
const isoFromSlash = (d: string) => { const [dd, mm, yyyy] = d.split('/'); return `${yyyy}-${mm}-${dd}`; };

export function detectDocType(text: string): FiscalDocType {
  const p = plain(text.slice(0, 6000));
  if (/releve de compte titres/.test(p)) return 'releve_titres';
  if (/comptes annuels/.test(p) && /(bilan actif|attestation|sommaire)/.test(p)) return 'comptes_annuels';
  // A PV quotes the reports it approves, so the title that comes first decides.
  const titles: [FiscalDocType, RegExp][] = [
    ['rapport_special', /rapport special/],
    ['pv_assemblee', /proces-?\s?verbal/],
    ['rapport_gestion', /rapport de (la )?(gerance|gestion)|rapport du president/],
    ['affectation_resultat', /decision (annuelle )?d'affectation d[eu] resultat/],
  ];
  let best: FiscalDocType | null = null;
  let at = Infinity;
  for (const [type, re] of titles) {
    const i = p.search(re);
    if (i >= 0 && i < at) { at = i; best = type; }
  }
  if (best) return best;
  // A tax return on its own opens on its first form. A set of accounts that
  // lists its account lines is read as accounts, whatever its cover page says.
  const detailed = /(bilan actif|bilan passif|compte de resultat) detaille/.test(plain(text.slice(0, 400000)));
  if (!detailed && /n[°o]\s?20(65|33|50)(?!\d)(?!-\d)/.test(p.slice(0, 2500)) && !/comptes annuels/.test(p.slice(0, 2500))
    && /cerfa|dgfip|d\.g\.f\.i\.p|impot sur les societes|bilan simplifie|compte de resultat simplifie|formulaire obligatoire|bilan - actif/.test(p)) return 'liasse_fiscale';
  if (/bilan actif/.test(plain(text.slice(0, 40000)))) return 'comptes_annuels';
  return 'autre';
}

const LEGAL_PREFIX = /^(sas|sasu|sarl|eurl|sci|sa|snc|scp|selarl|societe)\s+/i;

function findSiren(text: string): string | null {
  const siret = text.match(/SIRE[NT]\s{0,5}:?\s{0,5}(\d{3})\s?(\d{3})\s?(\d{3})/i);
  if (siret) return siret[1] + siret[2] + siret[3];
  const rcs = text.match(/(\d{3})\s?(\d{3})\s?(\d{3})\s+RCS/i);
  if (rcs) return rcs[1] + rcs[2] + rcs[3];
  return null;
}

function firstLine(text: string): string | null {
  for (const l of text.split(/\r?\n/)) {
    const t = l.trim();
    if (t.length > 2 && /[A-Za-z]{3}/.test(t)) return t;
  }
  return null;
}

function parseComptesAnnuels(text: string, out: ParsedFiscalDocument) {
  const period = text.match(/P[ée]riode du (\d{2}\/\d{2}\/\d{4}) au (\d{2}\/\d{2}\/\d{4})/i);
  if (period) {
    out.periodStart = isoFromSlash(period[1]);
    out.periodEnd = isoFromSlash(period[2]);
    out.fiscalYear = Number(period[2].slice(6));
  }
  readPeriod(text, out);
  const name = firstLine(text);
  out.companyName = name ? name.replace(LEGAL_PREFIX, '').trim() : null;

  const firm = text.slice(0, 1500).match(/^(.+)\r?\n\s*Soci[ée]t[ée] d'Expertise Comptable/im);
  out.accountant = firm ? firm[1].trim() : null;

  const att = (label: RegExp) => {
    const m = text.match(label);
    return m ? parseAmount(m[1].trim()) : null;
  };
  out.attested = {
    totalBilan: att(/Total du bilan\s*:\s*(-?[\d \u00a0\u202f]+)/i),
    chiffreAffaires: att(/Chiffre d'affaires\s*:\s*(-?[\d \u00a0\u202f]+)/i),
    resultatNet: att(/R[ée]sultat net comptable\s*:\s*(-?[\d \u00a0\u202f]+)/i),
  };

  out.accounts = parseAccounts(text);
  if (out.accounts.length > 0) {
    // Liabilities plus the result must equal the assets. When they do not, a line
    // that could be read two ways is read the other way if that closes the gap fully.
    const gap = () => {
      const figures = computeKeyFigures(out.accounts);
      return Math.abs(sum(out.accounts, a => a.statement === 'passif').current + figures.resultatNet.current - figures.totalBilan.current);
    };
    // Such lines are rare: a document with many of them is not settled this way.
    const twoWays = out.accounts.filter(a => otherReading.has(a));
    if (twoWays.length > 0 && twoWays.length <= 8 && gap() > 1) {
      const first = twoWays.map(a => ({ current: a.current, previous: a.previous }));
      for (const account of twoWays) {
        const before = gap();
        if (before <= 1) break;
        const mine = { current: account.current, previous: account.previous };
        Object.assign(account, otherReading.get(account));
        if (gap() >= before) Object.assign(account, mine);
      }
      // Narrowing the gap is not enough: all of it or nothing.
      if (gap() > 1) twoWays.forEach((a, n) => Object.assign(a, first[n]));
    }
    const k = computeKeyFigures(out.accounts);
    out.keyFigures = k;
    const passif = sum(out.accounts, a => a.statement === 'passif').current + k.resultatNet.current;
    out.checks.push({ name: 'passif', ok: near(passif, k.totalBilan.current, 1), expected: k.totalBilan.current, found: round2(passif) });
    if (out.attested.resultatNet !== null) {
      out.checks.push({ name: 'resultat', ok: near(k.resultatNet.current, out.attested.resultatNet, 1), expected: out.attested.resultatNet, found: k.resultatNet.current });
    }
    if (out.attested.totalBilan !== null) {
      out.checks.push({ name: 'actif', ok: near(k.totalBilan.current, out.attested.totalBilan, 1), expected: out.attested.totalBilan, found: k.totalBilan.current });
    }
    if (out.attested.chiffreAffaires !== null) {
      out.checks.push({ name: 'attestation', ok: near(k.chiffreAffaires.current, out.attested.chiffreAffaires, 1), expected: out.attested.chiffreAffaires, found: k.chiffreAffaires.current });
    }
  }

  out.tax = readTax(text);
}

function readTax(text: string): ParsedFiscalDocument['tax'] {
  const forms = new Set<string>();
  // "N°2033 A - 2022" as accounting software prints it, "N° 2033-A" on the tax office's own form.
  for (const m of text.matchAll(/N[°º]\s?(20\d{2})\s?([A-Z]{1,3})?(\s?BIS)?\s?-\s?20\d{2}/g)) {
    forms.add([m[1], m[2], m[3] ? 'BIS' : null].filter(Boolean).join(' '));
  }
  for (const m of text.matchAll(/N[°º] (20(?:3[1-9]|[5-8]\d))(?:-([A-Z]))?(?:-SD)?(?![\w-])/g)) {
    forms.add(m[2] ? `${m[1]} ${m[2]}` : m[1]);
  }
  const deficit = text.match(/D[ée]ficit \(II - I\)\s+XJ\s+([\d \u00a0\u202f]+)/);
  const reportables = text.match(/Total des d[ée]ficits restant [àa] reporter[^\n]{0,200}?YK\s+([\d \u00a0\u202f]+)/);
  return {
    forms: [...forms].sort(),
    taxGroup: /Date d'entr[ée]e dans le groupe de la soci[ée]t[ée] d[ée]clarante\s+\d{2}\/\d{2}\/\d{4}/.test(text),
    deficitExercice: deficit ? parseAmount(deficit[1].trim()) : null,
    deficitsReportables: reportables ? parseAmount(reportables[1].trim()) : null,
  };
}

// The closing date, as the statements that carry no "Période du … au …" print it.
function readPeriod(text: string, out: ParsedFiscalDocument) {
  if (out.fiscalYear !== null) return;
  const head = text.slice(0, 20000);
  // Several wordings can appear in one document: the first one printed is the
  // year of the document, later ones often quote the year before.
  const wordings: [RegExp, number][] = [
    [/Exercice du (\d{2}\/\d{2}\/\d{4})\s{0,5}au (\d{2}\/\d{2}\/\d{4})/i, 2],
    [/Exercice ouvert le (\d{2}\/\d{2}\/\d{4}) et clos le (\d{2}\/\d{2}\/\d{4})/i, 2],
    [/Exercice(?: N,?)? clos le\s{0,5}:?\s{0,5}(\d{2}\/\d{2}\/\d{4})/i, 1],
    [/Arr[êe]t[ée] au (\d{2}\/\d{2}\/\d{4})/i, 1],
    [/[ÉE]tats de synth[èe]se au (\d{2}\/\d{2}\/\d{4})/i, 1],
  ];
  let found: { at: number; start: string | null; end: string } | null = null;
  for (const [re, group] of wordings) {
    const m = head.match(re);
    if (m && m.index !== undefined && (!found || m.index < found.at)) found = { at: m.index, start: group === 2 ? m[1] : null, end: m[group] };
  }
  const end = found?.end;
  // The opening date may be printed with another wording of the same year.
  if (found && !found.start) {
    for (const [re, group] of wordings) {
      const m = group === 2 ? head.match(re) : null;
      if (m && m[2] === found.end) found.start = m[1];
    }
  }
  if (!end) return;
  const year = Number(end.slice(6));
  if (year < 1990 || year > 2100) return;
  if (found?.start) out.periodStart = isoFromSlash(found.start);
  out.periodEnd = isoFromSlash(end);
  out.fiscalYear = year;
}

function parseLiasse(text: string, out: ParsedFiscalDocument) {
  const name = firstLine(text);
  // The first line is "<company>	N°2065 - 2022" when the software prints the form.
  const company = name ? name.split('\t')[0].trim() : '';
  out.companyName = company && !/^n[°º]|imp[ôo]t|formulaire|cerfa/i.test(company) ? company.replace(LEGAL_PREFIX, '').trim() : null;
  readPeriod(text, out);
  out.tax = readTax(text);
}

function parseLegal(text: string, out: ParsedFiscalDocument) {
  out.companyName = firstLine(text);
  const flat = text.replace(/\s+/g, ' ');

  const closed = flat.match(/exercice clos le (\d{1,2})(?:er)? ([a-zéû]+) (\d{4})/i);
  if (closed) {
    out.periodEnd = frDate(closed[1], closed[2], closed[3]);
    out.fiscalYear = Number(closed[3]);
  }
  const meeting = flat.match(/\bDU (\d{1,2})(?:er)? ?([A-Za-zéûÉÛ]+) ?(\d{4})/);
  const result = flat.match(/(perte|b[ée]n[ée]fice) de l'exercice clos le [^.]{0,200}?s'[ée]levant [àa] (-?\d[\d \u00a0\u202f]*(?:[.,]\d+)?)(?= ?(?:euros|€|en totalit[ée]))/i);
  const shown = flat.match(/font appara[îi]tre (?:une |un )?(perte|b[ée]n[ée]fice) de (-?[\d \u00a0\u202f]+(?:[.,]\d+)?) euros/i);
  const account = flat.match(/(?:au|sur le) compte [«"“]\s{0,5}([^»"”]{1,120}?)\s{0,5}[»"”]/i);
  const noDividend = /aucun(e)? (distribution de )?dividende n'a [ée]t[ée] (distribu[ée]|effectu[ée]e)/i.test(flat);

  let resultat: number | null = null;
  const stated = result || shown;
  if (stated) {
    const n = parseAmount(stated[2].trim());
    if (n !== null) resultat = /perte/i.test(stated[1]) ? -Math.abs(n) : Math.abs(n);
  }

  const conventions: string[] = [];
  if (out.docType === 'rapport_special') {
    for (const m of flat.matchAll(/\s\d\/ (.+?)(?=\s\d\/ |$)/g)) {
      conventions.push(m[1].trim().slice(0, 240));
    }
  }
  const meetingDate = meeting ? frDate(meeting[1], meeting[2], meeting[3]) : null;
  // A report that names no closing date still belongs to the year before its meeting.
  if (out.fiscalYear === null && meetingDate) out.fiscalYear = Number(meetingDate.slice(0, 4)) - 1;

  out.legal = {
    meetingDate,
    resultat,
    affectation: account ? account[1].toLowerCase() : null,
    dividendes: noDividend ? false : null,
    conventions,
  };
}

function parsePortfolio(text: string, out: ParsedFiscalDocument) {
  const holder = text.match(/COMPTE TITRES de (.+)/);
  out.companyName = holder ? holder[1].trim() : null;
  out.siren = null; // the only SIREN on a bank statement is the bank's
  const val = text.match(/valoris[ée] au (\d{1,2})(?:er)? ([a-zéû]+) (\d{4})/i);
  const date = val ? frDate(val[1], val[2], val[3]) : null;
  if (val) { out.periodEnd = date; out.fiscalYear = Number(val[3]); }
  const isins = new Set([...text.matchAll(/^([A-Z]{2}[A-Z0-9]{9}\d)\s/gm)].map(m => m[1]));
  out.portfolio = { valuationDate: date, lines: isins.size };
}

// Far above the longest set of accounts seen; keeps a hostile PDF from stalling the parser.
const MAX_TEXT_CHARS = 1_000_000;

export function parseFiscalDocument(input: string): ParsedFiscalDocument {
  const text = input.length > MAX_TEXT_CHARS ? input.slice(0, MAX_TEXT_CHARS) : input;
  const out: ParsedFiscalDocument = {
    docType: detectDocType(text),
    companyName: null,
    siren: findSiren(text),
    fiscalYear: null,
    periodStart: null,
    periodEnd: null,
    accountant: null,
    accounts: [],
    keyFigures: null,
    attested: null,
    tax: null,
    legal: null,
    portfolio: null,
    checks: [],
  };
  if (out.docType === 'comptes_annuels') parseComptesAnnuels(text, out);
  else if (out.docType === 'liasse_fiscale') parseLiasse(text, out);
  else if (out.docType === 'releve_titres') parsePortfolio(text, out);
  else if (out.docType !== 'autre') parseLegal(text, out);
  else {
    // Possibly a statement the layout reader will recognise: keep its date.
    out.companyName = firstLine(text)?.split('\t')[0].trim() ?? null;
    readPeriod(text.slice(0, 3000), out);
  }
  return out;
}

// The PDF library expects a browser's DOMMatrix. Locally a native canvas module
// supplies it; the serverless host has none, and reading text needs no real one.
export function ensureDomMatrix() {
  const g = globalThis as any;
  if (typeof g.DOMMatrix !== 'undefined') return;
  g.DOMMatrix = class DOMMatrix {
    a = 1; b = 0; c = 0; d = 1; e = 0; f = 0;
    isIdentity = true;
    constructor(init?: unknown) {
      if (Array.isArray(init) && init.length >= 6) [this.a, this.b, this.c, this.d, this.e, this.f] = init;
    }
    multiplySelf() { return this; }
    preMultiplySelf() { return this; }
    translateSelf() { return this; }
    scaleSelf() { return this; }
    invertSelf() { return this; }
    translate() { return this; }
    scale() { return this; }
    toFloat64Array() { return new Float64Array([this.a, this.b, this.c, this.d, this.e, this.f]); }
  };
}

export async function extractPdfText(buffer: Uint8Array): Promise<string> {
  ensureDomMatrix();
  // The PDF engine loads its worker from a path computed at run time, which the
  // serverless bundle cannot follow, so the file is missing there. Importing it
  // by a fixed path puts it in the bundle; the engine uses it when preloaded.
  // It must be the copy the PDF library itself runs on (the root one).
  const g = globalThis as any;
  if (!g.pdfjsWorker) {
    // @ts-ignore the worker build ships no types
    g.pdfjsWorker = await import('../../../node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs');
  }
  const { PDFParse } = await import('pdf-parse');
  const parser = new PDFParse(new Uint8Array(buffer));
  const result = await parser.getText();
  return result.text || '';
}

// "https://drive.google.com/file/d/<id>/view", "...open?id=<id>", or the bare id.
export function driveFileIdFromLink(link: string): string | null {
  const s = link.trim();
  const path = s.match(/\/(?:file\/)?d\/([A-Za-z0-9_-]{15,})/);
  if (path) return path[1];
  const query = s.match(/[?&]id=([A-Za-z0-9_-]{15,})/);
  if (query) return query[1];
  if (/^[A-Za-z0-9_-]{20,}$/.test(s)) return s;
  return null;
}
