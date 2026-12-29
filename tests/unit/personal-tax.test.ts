import { describe, it, expect } from 'vitest';
import { parsePersonalTaxItems, isEmptyTaxResult, mergeColumn } from '../../backend/src/services/personalTax';

// Invented figures only, placed the way the PDF reader returns them:
// one entry per piece of text with its position on the page.
type Cell = [number, string];
const page = (rows: [number, ...Cell[]][]) => ({
  page: 1,
  items: rows.flatMap(([y, ...cells]) => cells.map(([x, str]) => ({ x, y, str }))),
});

describe('personal tax notice reader', () => {
  it('reads a French avis d\'impôt', () => {
    const r = parsePersonalTaxItems([page([
      [800, [40, 'Impôt sur les revenus de 2024']],
      [700, [40, 'Salaires, pensions, rentes nets'], [500, '31 000']],
      [680, [40, 'Revenus fonciers nets'], [500, '4 000']],
      [660, [40, 'Revenu brut global'], [500, '35 000']],
      [640, [40, 'Revenu imposable'], [500, '33 500']],
      [600, [40, 'Total de votre imposition nette'], [500, '2 750']],
    ])]);
    expect(r.pays).toBe('FR');
    expect(r.year).toBe(2024);
    expect(r.salaries).toBe(31000);
    expect(r.revenusFonciers).toBe(4000);
    expect(r.revenuBrutGlobal).toBe(35000);
    expect(r.revenuImposable).toBe(33500);
    expect(r.totalImposition).toBe(2750);
    expect(r.cantonalTax).toBeNull();
    expect(isEmptyTaxResult(r)).toBe(false);
  });

  it('reads a Swiss provisional statement from the row of each label', () => {
    const r = parsePersonalTaxItems([page([
      [796, [141, 'Provisorische'], [515, '2024']],
      [777, [141, 'Steuerberechnung']],
      [757, [28, 'Kanton Zürich']],
      [529, [28, 'Einkommen'], [265, '60 000'], [366, '60 000'], [424, '5.000'], [535, '3 000.00']],
      [321, [28, 'Total Kantons- und Gemeindesteuern'], [419, '200.00'], [449, '%'], [535, '6 000.40']],
      [150, [28, 'Einkommen'], [265, '60 000'], [366, '60 000'], [535, '1 200.60']],
      // the amount sits a few points above its label, as in the real form
      [105, [535, '1 200.60']],
      [102, [28, 'Total Direkte Bundessteuer']],
    ]), page([
      [593, [42, '199'], [67, 'Total der Einkünfte'], [270, '64 000'], [520, '64 000']],
      [580, [42, '299'], [67, 'Total der Abzüge'], [275, '3 500'], [529, '3 500']],
      [496, [42, '390'], [67, 'Steuerbares Einkommen gesamt'], [270, '60 500'], [520, '60 500']],
    ])]);
    expect(r.pays).toBe('CH');
    expect(r.year).toBe(2024);
    expect(r.revenuBrutGlobal).toBe(64000);
    expect(r.deductions).toBe(3500);
    expect(r.revenuImposable).toBe(60500);
    expect(r.cantonalTax).toBe(6000);
    expect(r.federalTax).toBe(1201);
    // effective rate = all tax over taxable income
    expect(r.tauxMoyen).toBeCloseTo(((6000 + 1201) / 60500) * 100, 1);
  });

  it('leaves gross income empty on a one-page provisional statement', () => {
    const r = parsePersonalTaxItems([page([
      [796, [141, 'Provisorische'], [515, '2025']],
      [757, [28, 'Kanton Zürich']],
      [529, [28, 'Einkommen'], [265, '80 000'], [366, '80 000'], [535, '4 000.00']],
      [321, [28, 'Total Kantons- und Gemeindesteuern'], [535, '8 000.00']],
      [105, [535, '2 000.00']],
      [102, [28, 'Total Direkte Bundessteuer']],
    ])]);
    expect(r.revenuBrutGlobal).toBeNull();
    expect(r.revenuImposable).toBe(80000);
    expect(r.cantonalTax).toBe(8000);
    expect(r.federalTax).toBe(2000);
  });

  it('reads the compact Swiss return, where a form code follows each label', () => {
    const r = parsePersonalTaxItems([page([
      [796, [140, 'Steuererklärung kompakt'], [400, 'Kanton Zürich 2025']],
      [652, [40, 'Total der Einkünfte'], [290, '199'], [536, '90 000']],
      [592, [40, 'Total der Abzüge'], [290, '299'], [455, '5 000'], [545, '5 000']],
      [528, [40, 'Steuerbares Einkommen'], [290, '398'], [446, '85 000'], [536, '85 000']],
      [481, [30, 'Provisorische Steuerberechnung']],
      [405, [40, 'Total Staats- und Gemeindesteuern'], [529, '9 000.30']],
      [362, [40, 'Total Direkte Bundessteuer'], [534, '2 500.80']],
    ])]);
    expect(r.year).toBe(2025);
    expect(r.revenuBrutGlobal).toBe(90000);
    expect(r.deductions).toBe(5000);
    expect(r.revenuImposable).toBe(85000);
    expect(r.cantonalTax).toBe(9000);
    expect(r.federalTax).toBe(2501);
  });

  it('never takes a form code for an amount when a full return prints a provisional block', () => {
    const r = parsePersonalTaxItems([page([
      [796, [140, 'Steuererklärung 2025'], [400, 'Kanton Zürich 2025']],
      [652, [40, 'Total der Einkünfte'], [290, '199'], [536, '90 000']],
      [528, [40, 'Steuerbares Einkommen'], [290, '398'], [446, '85 000'], [536, '85 000']],
      [481, [30, 'Provisorische Steuerberechnung']],
    ])]);
    expect(r.revenuBrutGlobal).toBe(90000);
    expect(r.revenuImposable).toBe(85000);
  });

  it('accepts a notice titled "avis d\'imposition" and refuses a Swiss salary certificate', () => {
    const fr = parsePersonalTaxItems([page([
      [800, [40, 'Avis d\'imposition']],
      [660, [40, 'Revenu brut global'], [500, '35 000']],
    ])]);
    expect(fr.recognised).toBe(true);
    const ch = parsePersonalTaxItems([page([
      [800, [40, 'Lohnausweis'], [300, 'Kanton Zürich']],
      [660, [40, 'Bruttolohn'], [500, '70 000']],
    ])]);
    expect(isEmptyTaxResult(ch)).toBe(true);
  });

  it('reports a document with no tax figures as empty', () => {
    const r = parsePersonalTaxItems([page([[700, [40, 'Facture'], [500, '120']]])]);
    expect(r.recognised).toBe(false);
    expect(isEmptyTaxResult(r)).toBe(true);
  });
});

describe('a provisional statement next to an exact document of the same year', () => {
  it('flags the stand-alone provisional statement, not the return that prints a provisional block', () => {
    const alone = parsePersonalTaxItems([page([
      [796, [141, 'Provisorische'], [515, '2031']],
      [777, [141, 'Steuerberechnung']],
      [757, [28, 'Kanton Zürich']],
      [528, [40, 'Steuerbares Einkommen gesamt'], [536, '80 000']],
    ])]);
    const fullReturn = parsePersonalTaxItems([page([
      [796, [140, 'Steuererklärung 2031'], [400, 'Kanton Zürich 2031']],
      [528, [40, 'Steuerbares Einkommen'], [290, '398'], [446, '85 000'], [536, '85 000']],
      [481, [30, 'Provisorische Steuerberechnung']],
    ])]);
    expect(alone.provisional).toBe(true);
    expect(fullReturn.provisional).toBe(false);
  });

  it('lets a provisional figure fill a gap only, and any other document replace without blanking', () => {
    expect(mergeColumn('revenu_imposable', true)).toBe('COALESCE(revenu_imposable, excluded.revenu_imposable)');
    expect(mergeColumn('revenu_imposable', false)).toBe('COALESCE(excluded.revenu_imposable, revenu_imposable)');
    expect(mergeColumn('parts_fiscales', true, '?')).toBe('COALESCE(parts_fiscales, ?)');
  });
});
