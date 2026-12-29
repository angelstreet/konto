// Reads a personal income-tax PDF (French avis d'impôt, Swiss/Zurich tax
// statements) in-process, so it also works on the serverless host.
// @ts-nocheck: ported as-is from the former standalone script.
import { ensureDomMatrix } from './annualAccounts.js';

export interface PersonalTaxResult {
  /** false when the text does not look like a tax notice at all */
  recognised: boolean;
  year: number | null;
  pays: 'FR' | 'CH';
  revenuBrutGlobal: number | null;
  revenuImposable: number | null;
  partsFiscales: number | null;
  tauxMoyen: number | null;
  tauxMarginal: number | null;
  salaries: number | null;
  lmnp: number | null;
  revenusFonciers: number | null;
  totalImposition: number | null;
  deductions: number | null;
  cantonalTax: number | null;
  federalTax: number | null;
  /** A stand-alone provisional statement: an estimate, weaker than a return or a notice of the same year. */
  provisional: boolean;
}

async function loadPdfjs() {
  ensureDomMatrix();
  const g = globalThis as any;
  if (!g.pdfjsWorker) {
    g.pdfjsWorker = await import('../../../node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs');
  }
  return await import('../../../node_modules/pdfjs-dist/legacy/build/pdf.mjs');
}

async function getItems(pdf, pageNum) {
  try {
    const page = await pdf.getPage(pageNum);
    const tc = await page.getTextContent();
    return tc.items
      .filter(i => i.str && i.str.trim())
      .map(i => ({ x: Math.round(i.transform[4]), y: Math.round(i.transform[5]), str: i.str.trim() }));
  } catch { return []; }
}

// Find value at the same y-row as a label, on the right side of the page (x > minX)
function findValueAtRow(items, labelY, minX = 400, tolerance = 6) {
  const rowItems = items.filter(i => Math.abs(i.y - labelY) <= tolerance && i.x >= minX);
  // Prefer the rightmost number
  const nums = rowItems
    .map(i => ({ ...i, num: parseNum(i.str) }))
    .filter(i => i.num !== null)
    .sort((a, b) => b.x - a.x);
  return nums.length ? nums[0].num : null;
}

function parseNum(str) {
  // Match numbers like 12000, 12 000 (space thousands), -300
  const cleaned = str.replace(/\s/g, '').replace(',', '.');
  const m = cleaned.match(/^-?[\d]+\.?\d*$/);
  return m ? parseFloat(cleaned) : null;
}

// Find label row by searching for a string (case-insensitive, partial match)
function findLabelRow(items, needle) {
  const lower = needle.toLowerCase();
  const match = items.find(i => i.x < 300 && i.str.toLowerCase().includes(lower));
  return match ? match.y : null;
}

// Get all text on a page concatenated
function pageText(items) {
  return items.map(i => i.str).join(' ');
}

/**
 * How a figure of a second document for the same year meets the one already
 * stored. A document never blanks a figure. A provisional statement only fills
 * what is missing: it must not replace the exact figure of a return or notice.
 * The table does not record where a figure came from, so a second provisional
 * statement does not replace the first either.
 */
export function mergeColumn(column: string, provisional: boolean, incoming = `excluded.${column}`): string {
  return provisional ? `COALESCE(${column}, ${incoming})` : `COALESCE(${incoming}, ${column})`;
}

/** True when the document gave nothing usable: saving it would only blank a year. */
export function isEmptyTaxResult(r: PersonalTaxResult): boolean {
  return !r.recognised || r.revenuBrutGlobal == null && r.revenuImposable == null && r.totalImposition == null
    && r.cantonalTax == null && r.federalTax == null && r.salaries == null;
}

export async function parsePersonalTaxPdf(buffer: Uint8Array): Promise<PersonalTaxResult> {
  const { getDocument } = await loadPdfjs();
  const pdf = await getDocument({ data: new Uint8Array(buffer), useSystemFonts: true, isEvalSupported: false }).promise;

  // Collect all items from all pages
  const allPageItems = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const items = await getItems(pdf, i);
    allPageItems.push({ page: i, items });
  }
  return parsePersonalTaxItems(allPageItems);
}

/** The reading rules, on text items already placed on the page (x, y, str). */
export function parsePersonalTaxItems(allPageItems: { page: number; items: { x: number; y: number; str: string }[] }[]): PersonalTaxResult {
  const allItems = allPageItems.flatMap(p => p.items);
  const fullText = pageText(allItems);

  // Year
  let year = null;
  const yearMatch = fullText.match(/revenus de (202[0-9])/i);
  if (yearMatch) year = parseInt(yearMatch[1]);

  // Country detection
  let pays = 'FR';
  if (fullText.toLowerCase().includes('kanton') || fullText.toLowerCase().includes('steuererklärung') || fullText.toLowerCase().includes('bundessteuer')) {
    pays = 'CH';
  }

  // A tax document names itself; anything else (an invoice, company accounts) is refused.
  const recognised = pays === 'CH'
    ? /Steuererkl[äa]rung|Steuerberechnung|Bundessteuer|Staatssteuer|Gemeindesteuer/i.test(fullText)
    : /avis d.imp(?:[oô]t|osition)|revenus de 20\d\d/i.test(fullText);

  // Household shares (French notices only): the first small decimal on the notice.
  // Left empty when not found, so it never replaces a value already saved.
  let partsFiscales = null;
  if (pays === 'FR') {
    const partsMatch = fullText.match(/(\d+)[,.](\d{2})\b/);
    if (partsMatch) {
      const val = parseFloat(partsMatch[1] + '.' + partsMatch[2]);
      if (val >= 1 && val <= 10) partsFiscales = val;
    }
  }

  // Helper: search label across all pages and return the right-side value
  function extractByLabel(needle, minX = 400) {
    for (const { items } of allPageItems) {
      const labelY = findLabelRow(items, needle);
      if (labelY !== null) {
        const val = findValueAtRow(items, labelY, minX);
        if (val !== null) return val;
      }
    }
    return null;
  }

  let revenuBrutGlobal = null;
  let revenuImposable = null;
  let salaries = null;
  let lmnp = null;
  let revenusFonciers = null;
  let tauxMoyen = null;
  let tauxMarginal = null;
  let totalImposition = null;
  let deductions = null;
  let cantonalTax = null;
  let federalTax = null;
  let provisional = false;

  if (pays === 'CH') {
    // ── Swiss / German extraction ──────────────────────────────────────────
    // Swiss numbers use a space or an apostrophe between thousands
    function parseChf(str) {
      if (!str) return null;
      const n = parseInt(str.replace(/[\s']/g, ''));
      return isNaN(n) ? null : n;
    }
    // Values often repeat in the Staat and Bund columns: take the first
    function firstChf(str) {
      if (!str) return null;
      const tokens = str.trim().split(/\s+/);
      for (let len = 1; len <= Math.floor(tokens.length / 2); len++) {
        if (tokens.slice(0, len).join('') === tokens.slice(len, len * 2).join(''))
          return parseInt(tokens.slice(0, len).join(''));
      }
      return parseInt(tokens.join(''));
    }

    // Year: detect format first, then extract
    // The stand-alone provisional statement. The tax return also prints a
    // "Provisorische Steuerberechnung" block, but is read by the rules further down.
    const isProvisorische = fullText.includes('Provisorische') && !/Steuererkl[äa]rung/i.test(fullText);
    provisional = isProvisorische;
    
    // Year: prefer specific context patterns over max year
    const yrK = fullText.match(/Kanton\s+Z[üu]rich\s+(202[0-9])/i);
    if (yrK) year = parseInt(yrK[1]);
    if (!year) { const m = fullText.match(/Steuererklärung\s+(202[0-9])/i); if (m) year = parseInt(m[1]); }
    if (!year) { const m = fullText.match(/Steuerberechnung\s+(202[0-9])/i); if (m) year = parseInt(m[1]); }
    if (!year) { const m = fullText.match(/Steuerperiode\s+vom\s+\d{2}\.\d{2}\.(202[0-9])/i); if (m) year = parseInt(m[1]); }
    if (!year) { const ys = [...fullText.matchAll(/\b(202[0-9])\b/g)].map(m => parseInt(m[1])); if (ys.length) year = Math.max(...ys); }

    // Provisional statement (Provisorische Steuerberechnung): read each amount
    // from the row of its label. The first column is the taxable amount, the
    // last one the tax due.
    const chAmount = (str) => {
      const t = str.replace(/[\s'’]/g, '');
      return /^-?\d+(\.\d+)?$/.test(t) ? Math.abs(parseFloat(t)) : null;
    };
    // Form line codes that can sit between a label and its amounts
    const CH_FORM_CODES = new Set([199, 299, 310, 350, 390, 398]);
    function chRow(label, exact = false) {
      const needle = label.toLowerCase();
      for (const { items } of allPageItems) {
        const hits = items.filter(i => exact ? i.str.toLowerCase() === needle : i.str.toLowerCase().startsWith(needle));
        for (const hit of hits) {
          const cells = items
            .filter(i => i !== hit && Math.abs(i.y - hit.y) <= 4 && i.x > hit.x)
            .sort((a, b) => a.x - b.x);
          if (cells.length > 1 && /^\d{3}$/.test(cells[0].str) && CH_FORM_CODES.has(Number(cells[0].str))) cells.shift();
          const vals = cells.map(i => chAmount(i.str)).filter(v => v !== null);
          if (vals.length) return vals;
        }
      }
      return null;
    }
    if (isProvisorische) {
      revenuBrutGlobal = chRow('Total der Einkünfte')?.[0] ?? null;
      deductions = chRow('Total der Abzüge')?.[0] ?? null;
      revenuImposable = chRow('Steuerbares Einkommen gesamt')?.[0] ?? chRow('Einkommen', true)?.[0] ?? null;
      // Canton and commune together, like the full tax return's total
      const cantonRow = chRow('Total Kantons- und Gemeindesteuern');
      if (cantonRow) cantonalTax = Math.round(cantonRow[cantonRow.length - 1]);
      const fedRow = chRow('Total Direkte Bundessteuer');
      if (fedRow) federalTax = Math.round(fedRow[fedRow.length - 1]);
    }
    // Standard format
    if (!revenuBrutGlobal) {
      let incM = fullText.match(/Total\s+der\s+Eink[üu]nfte\s+199\s+([\d ]+)/);
      if (incM) revenuBrutGlobal = firstChf(incM[1]);
    }
    if (!revenuBrutGlobal) { const m = fullText.match(/Unselbst[äa]ndiger\s+Erwerb\s+([\d ]+)/); if (m) revenuBrutGlobal = firstChf(m[1]); }

    // Standard format
    if (!deductions) {
      let dedM = fullText.match(/Total\s+der\s+Abz[üu]ge\s+299\s+([\d ]+)/);
      if (dedM) deductions = firstChf(dedM[1]);
    }

    // Standard format
    if (!revenuImposable) {
      const taxM = fullText.match(/Steuerbares\s+Einkommen\s+398\s+([\d ]+)/);
      if (taxM) revenuImposable = firstChf(taxM[1]);
    }
    if (!revenuImposable) { const m = fullText.match(/Nettoeinkommen\s+310\s+([\d ]+)/); if (m) revenuImposable = firstChf(m[1]); }
    if (!revenuImposable) { const m = fullText.match(/Steuerbares\s+Einkommen\s+gesamt[\s\S]{0,100}?(\d{4,6}\b)/); if (m) revenuImposable = parseInt(m[1]); }
    if (!revenuImposable && revenuBrutGlobal && deductions) revenuImposable = revenuBrutGlobal - deductions;

    // Cantonal tax
    let canM = fullText.match(/Total\s+Staats[\s-]+und\s+Gemeindesteuern[\s\S]{0,200}?([\d ]+\.\d{2})/);
    if (canM) cantonalTax = Math.round(parseFloat(canM[1].replace(/\s/g, '')));
    if (!cantonalTax) { const m = fullText.match(/(?:Steuerbetrag|Gemeindesteuern)[^\d]*([\d ]+\.\d{2})/); if (m) cantonalTax = Math.round(parseFloat(m[1].replace(/\s/g, ''))); }
    // Federal tax
    let fedM = fullText.match(/Total\s+Direkte\s+Bundessteuer\s+([\d ]+\.\d{2})/);
    if (fedM) federalTax = Math.round(parseFloat(fedM[1].replace(/\s/g, '')));
    if (!federalTax) { const m = fullText.match(/Direkte\s+Bundessteuer[^\d]*([\d ]+\.\d{2})/); if (m) federalTax = Math.round(parseFloat(m[1].replace(/\s/g, ''))); }
    // Total tax and effective rate
    const totalTax = (cantonalTax || 0) + (federalTax || 0);
    if (totalTax && revenuImposable) tauxMoyen = Math.round((totalTax / revenuImposable) * 10000) / 100;

    // Parts fiscales: "1 Kind" → 2 parts
    const kindM = fullText.match(/\b([1-9])\s*Kind\b/i);
    if (kindM) partsFiscales = 1 + parseInt(kindM[1]);

    // Positional fallbacks using German labels
    // A one-page provisional statement shows no gross income: leave it empty rather than guess.
    if (!revenuBrutGlobal && !isProvisorische) revenuBrutGlobal = extractByLabel('bruttolohn') ?? extractByLabel('nettolohn') ?? extractByLabel('einkommen');
    if (!revenuImposable) revenuImposable = extractByLabel('steuerbares einkommen');
    if (!deductions) deductions = extractByLabel('abzüge') ?? extractByLabel('total abzüge');
    if (!cantonalTax) cantonalTax = extractByLabel('staatssteuer') ?? extractByLabel('kantonssteuer');
    if (!federalTax) federalTax = extractByLabel('bundessteuer');

  } else {
    // ── French extraction ──────────────────────────────────────────────────
    revenuBrutGlobal = extractByLabel('revenu brut global');
    revenuImposable = extractByLabel('revenu imposable');
    salaries = extractByLabel('salaires, pensions, rentes nets', 490)
      ?? extractByLabel('salaires, pensions, rentes nets', 250)
      ?? extractByLabel('salaires', 490);
    revenusFonciers = extractByLabel('revenus fonciers nets', 490) ?? extractByLabel('revenus fonciers');
    lmnp = extractByLabel('locations meublées non pro. imposables', 490);

    // Taux — skip prélèvements sociaux rates
    const PREL_SOC_RATES = new Set([9.7, 7.5, 17.2, 9.9]);
    const tauxPos = extractByLabel("taux de l'imposition", 300);
    if (tauxPos !== null && !PREL_SOC_RATES.has(tauxPos)) tauxMoyen = tauxPos;
    const irSection = fullText.split(/PRELEVEMENTS SOCIAUX|prélèvements sociaux/i)[0];
    for (const m of [...irSection.matchAll(/(\d{1,2})[,.](\d{1,2})%/g)]) {
      const val = parseFloat(m[1] + '.' + m[2]);
      if (val > 0 && val < 60 && !PREL_SOC_RATES.has(val)) {
        if (tauxMoyen === null) tauxMoyen = val;
        else if (tauxMarginal === null && val !== tauxMoyen) tauxMarginal = val;
      }
    }

    // Total à payer
    totalImposition = extractByLabel('total de votre imposition nette', 400)
      ?? extractByLabel("somme qu'il vous reste", 400)
      ?? extractByLabel('solde des prélèvements sociaux', 490);
  }

  return {
    recognised, year, pays, revenuBrutGlobal, revenuImposable, partsFiscales, tauxMoyen, tauxMarginal,
    salaries, lmnp, revenusFonciers, totalImposition, deductions, cantonalTax, federalTax, provisional,
  };
}
