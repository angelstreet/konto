import { describe, it, expect } from 'vitest';
import { readLayout, applyLayout, joinLetters, type LayoutCell, type LayoutPage } from '../../backend/src/services/accountsLayout';
import { parseFiscalDocument, type ParsedFiscalDocument } from '../../backend/src/services/annualAccounts';

// Invented company and figures. A page is a list of printed lines; a cell is a
// piece of text with its left and right edge, as a PDF gives them.
const at = (x0: number, text: string): LayoutCell => ({ x0, x1: x0 + text.length * 5, text });
/** An amount printed so that it ends at `right`, the way a column of figures is aligned. */
const amount = (right: number, text: string): LayoutCell => ({ x0: right - text.length * 5, x1: right, text });

const blank = (docType: ParsedFiscalDocument['docType'] = 'autre'): ParsedFiscalDocument => ({
  ...parseFiscalDocument('x'.repeat(300)), docType,
});

// An older set of accounts: one "Bilan détaillé" title for both sides, the side
// on its own line, account numbers followed by a dash, an empty cell left blank.
const OLD_SET: LayoutPage[] = [
  [
    [at(40, 'SAS ACME CONSEIL'), at(400, 'Exercice clos le 31/12/2031')],
    [at(250, 'Bilan actif')],
    [at(300, 'Brut'), at(360, 'Amortissements'), at(455, 'Net'), at(525, 'Net')],
    [at(40, 'TOTAL ACTIF'), amount(330, '14 500'), amount(410, '2 000'), amount(480, '12 500'), amount(550, '9 000')],
  ],
  [
    [at(250, 'Bilan passif')],
    [at(440, '31/12/2031'), at(510, '31/12/2030')],
    [at(40, "Résultat de l'exercice"), amount(480, '3 500'), amount(550, '2 000')],
    [at(40, 'TOTAL PASSIF'), amount(480, '12 500'), amount(550, '9 000')],
  ],
  [
    [at(250, 'Bilan détaillé')],
    [at(300, 'Brut'), at(360, 'Amortissements'), at(450, 'Net au'), at(520, 'Net au')],
    [at(365, 'Dépréciations'), at(445, '31/12/31'), at(515, '31/12/30')],
    [at(40, 'ACTIF')],
    [at(40, '218300 \u2013 Matériel de bureau'), amount(330, '6 000,00'), amount(410, '2 000,00'), amount(480, '4 000,00'), amount(550, '5 000,00')],
    [at(40, '411000 \u2013 Clients'), amount(330, '2 500,00'), amount(480, '2 500,00')],
    [at(40, '512000 \u2013 Banque'), amount(330, '6 000,00'), amount(480, '6 000,00'), amount(550, '4 000,00')],
  ],
  [
    [at(250, 'Bilan détaillé')],
    [at(450, 'Net au'), at(520, 'Net au')],
    [at(445, '31/12/31'), at(515, '31/12/30')],
    [at(40, 'PASSIF')],
    [at(40, '101300 \u2013 Capital'), amount(480, '1 000,00'), amount(550, '1 000,00')],
    [at(40, '110000 \u2013 Report à nouveau'), amount(480, '2 000,00')],
    [at(40, '401000 \u2013 Fournisseurs'), amount(480, '6 000,00'), amount(550, '6 000,00')],
  ],
  [
    [at(250, 'Compte de résultat détaillé')],
    [at(300, 'du 01/01/31'), at(365, '%'), at(400, 'du 01/01/30'), at(465, '%'), at(490, 'Variation'), at(545, 'Var.')],
    [at(300, 'au 31/12/31'), at(400, 'au 31/12/30'), at(490, 'absolue'), at(545, 'abs.')],
    [at(40, '706000 \u2013 Prestations de services'), amount(350, '10 000,00'), amount(378, '100,00'), amount(450, '8 000,00'), amount(478, '100,00'), amount(530, '2 000,00'), amount(570, '25,00')],
    [at(40, '606400 \u2013 Fournitures'), amount(350, '5 500,00'), amount(378, '55,00'), amount(450, '6 000,00'), amount(478, '75,00'), amount(530, '-500,00'), amount(570, '-8,33')],
    [at(40, '695000 \u2013 Impôts sur les bénéfices'), amount(350, '1 000,00'), amount(378, '10,00')],
  ],
];

describe('older set of accounts, read by position', () => {
  const read = readLayout(OLD_SET);
  const line = (n: string) => read.accounts.find(a => a.number === n)!;

  it('files each account under its side of the balance sheet', () => {
    expect(read.accounts.map(a => `${a.statement}:${a.number}`)).toEqual([
      'actif:218300', 'actif:411000', 'actif:512000', 'passif:101300', 'passif:110000', 'passif:401000',
      'resultat:706000', 'resultat:606400', 'resultat:695000',
    ]);
    expect(line('218300').label).toBe('Matériel de bureau');
  });

  it('takes the net columns, not gross or depreciation', () => {
    expect(line('218300')).toMatchObject({ current: 4000, previous: 5000 });
  });

  it('keeps an empty earlier year empty instead of shifting the next figure into it', () => {
    expect(line('411000')).toMatchObject({ current: 2500, previous: 0 });
    expect(line('110000')).toMatchObject({ current: 2000, previous: 0 });
    expect(line('695000')).toMatchObject({ current: 1000, previous: 0 });
  });

  it('ignores the percentage and variation columns of the income statement', () => {
    expect(line('606400')).toMatchObject({ current: 5500, previous: 6000 });
  });

  it('gives a complete document whose checks pass', () => {
    const doc = blank();
    applyLayout(doc, OLD_SET);
    expect(doc.docType).toBe('comptes_annuels');
    expect(doc.accounts).toHaveLength(9);
    expect(doc.keyFigures!.resultatNet!.current).toBe(doc.keyFigures!.chiffreAffaires!.current - 5500 - 1000);
    expect(doc.checks.map(c => [c.name, c.ok])).toEqual([['passif', true], ['actif', true], ['resultat', true]]);
  });

  it('leaves a document that already has its account lines alone', () => {
    const doc = blank('comptes_annuels');
    doc.accounts = [{ number: '512000', label: 'Banque', statement: 'actif', current: 1, previous: 0 }];
    applyLayout(doc, OLD_SET);
    expect(doc.accounts).toHaveLength(1);
    expect(doc.checks).toHaveLength(0);
  });
});

// A two-page balance sheet without account lines: whole euros, each amount
// followed by its share of the total.
const SHORT_BALANCE: LayoutPage[] = [[
  [at(95, 'Bilan Actif')],
  [at(224, 'Brut'), at(277, 'Amort. Prov.'), at(361, 'Net'), at(421, '%'), at(477, 'Net'), at(537, '%')],
  [at(117, 'ACTIF IMMOBILISÉ'), amount(263, '5 000'), amount(322, '1 000'), amount(398, '4 000'), amount(447, '40,00'), amount(514, '4 500'), amount(563, '50,00')],
  [at(38, 'Disponibilités'), amount(263, '6 000'), amount(398, '6 000'), amount(447, '60,00'), amount(514, '4 500'), amount(563, '50,00')],
  [at(117, 'TOTAL ACTIF'), amount(263, '11 000'), amount(322, '1 000'), amount(398, '10 000'), at(415, '100,00%'), amount(514, '9 000'), at(531, '100,00%')],
  [at(161, 'Bilan Passif'), at(367, 'Au 31/12/2031'), at(483, 'Au 31/12/2030')],
  [at(248, 'CAPITAUX PROPRES'), amount(398, '7 000'), amount(447, '70,00'), amount(514, '6 000'), amount(563, '66,67')],
  [at(38, 'Emprunts et dettes assimilées'), amount(398, '3 000'), amount(447, '30,00'), amount(514, '3 000'), amount(563, '33,33')],
  [at(272, 'TOT'), { x0: 287, x1: 330, text: 'AL PASSIF' }, amount(398, '10 000'), at(415, '100,00%'), amount(514, '9 000'), at(531, '100,00%')],
].map(joinLetters)];

describe('short balance sheet without account lines', () => {
  const doc = blank();
  applyLayout(doc, SHORT_BALANCE);

  it('reads the labelled totals and skips the percentages', () => {
    expect(doc.docType).toBe('comptes_annuels');
    expect(doc.keyFigures).toMatchObject({
      totalBilan: { current: 10000, previous: 9000 },
      immobilisationsNettes: { current: 4000, previous: 4500 },
      tresorerie: { current: 6000, previous: 4500 },
      capitauxPropres: { current: 7000, previous: 6000 },
      dettesFinancieres: { current: 3000, previous: 3000 },
    });
  });

  it('does not invent the income statement it does not have', () => {
    expect(doc.keyFigures).not.toHaveProperty('resultatNet');
    expect(doc.keyFigures).not.toHaveProperty('chiffreAffaires');
  });

  it('checks liabilities against assets', () => {
    expect(doc.checks).toEqual([{ name: 'passif', ok: true, expected: 10000, found: 10000 }]);
  });
});

describe('income statement alone', () => {
  const pages: LayoutPage[] = [[
    [at(200, 'Compte de résultat')],
    [at(370, 'Total'), at(430, '%'), at(480, 'Total'), at(540, '%')],
    [at(38, "Chiffre d'affaires net"), amount(395, '20 000'), amount(447, '100,00'), amount(505, '15 000'), amount(557, '100,00')],
    [at(38, "RÉSULTAT D'EXPLOITATION"), amount(395, '8 000'), amount(447, '40,00'), amount(505, '5 000'), amount(557, '33,33')],
    [at(38, 'Charges financières'), amount(395, '500'), amount(447, '2,50')],
    [at(38, 'Impôts sur les bénéfices'), amount(395, '1 500'), amount(447, '7,50'), amount(505, '1 000'), amount(557, '6,67')],
    [at(94, 'BÉNÉFICES OU PERTES')],
    [amount(395, '6 000'), amount(447, '30,00'), amount(505, '4 000'), amount(557, '26,67')],
  ]];
  const doc = blank();
  applyLayout(doc, pages);

  it('reads a total whose name is printed on the line above', () => {
    expect(doc.keyFigures!.resultatNet).toEqual({ current: 6000, previous: 4000 });
  });

  it('derives the financial result and treats an absent line of a read statement as zero', () => {
    expect(doc.keyFigures!.resultatFinancier).toEqual({ current: -500, previous: 0 });
    expect(doc.keyFigures!.resultatExceptionnel).toEqual({ current: 0, previous: 0 });
    expect(doc.keyFigures).not.toHaveProperty('totalBilan');
  });

  it('checks the net result against its parts', () => {
    expect(doc.checks).toEqual([{ name: 'resultat', ok: true, expected: 6000, found: 6000 }]);
  });
});

describe('tax return read by box number', () => {
  const pages: LayoutPage[] = [
    [
      [at(40, 'BILAN SIMPLIFIÉ'), at(430, 'N°2033 A - 2032')],
      [at(40, 'ACTIF')],
      [at(330, 'Brut'), at(400, 'Amort.'), at(470, 'Net'), at(530, 'Net')],
      [at(40, 'Total I'), at(282, '044'), amount(360, '5 000'), at(385, '048'), amount(430, '1 000'), amount(490, '4 000'), amount(550, '4 500')],
      [at(40, 'Disponibilités'), at(282, '084'), amount(360, '6 000'), at(385, '086'), amount(490, '6 000'), amount(550, '4 500')],
      [at(40, 'Total général'), at(282, '110'), amount(360, '11 000'), at(385, '112'), amount(430, '1 000'), amount(490, '10 000'), amount(550, '9 000')],
      [at(40, 'PASSIF')],
      [at(450, '31/12/2031'), at(515, '31/12/2030')],
      [at(40, "Résultat de l'exercice"), at(410, '136'), amount(490, '6 000'), amount(550, '4 000')],
      [at(40, 'Total I'), at(410, '142'), amount(490, '7 000'), amount(550, '6 000')],
      [at(40, 'Emprunts et dettes assimilées'), at(410, '156'), amount(490, '3 000'), amount(550, '3 000')],
      [at(40, 'Total général'), at(410, '180'), amount(490, '10 000'), amount(550, '9 000')],
    ],
    [
      [at(40, 'COMPTE DE RÉSULTAT SIMPLIFIÉ'), at(430, 'N° 2033-B')],
      [at(497, 'Exercice N clos le')],
      [at(503, '31/12/2031')],
      [at(232, 'biens'), at(399, '215'), at(470, '214')],
      [at(47, 'Production vendue'), amount(557, '20 000')],
      [at(232, 'services'), at(399, '217'), at(470, '218')],
      [at(33, "RÉSULTAT D'EXPLOITATION"), at(470, '270'), amount(557, '8 000')],
      [at(47, 'Charges financières'), at(470, '294'), amount(557, '500')],
      [at(47, 'Impôts sur les bénéfices'), at(440, 'VII 306'), amount(557, '1 500')],
      [at(32, 'BÉNÉFICE OU PERTE'), at(470, '310'), amount(557, '6 000')],
      [at(33, 'B - RÉSULTAT FISCAL')],
      [at(47, 'Bénéfice'), at(470, '310'), amount(557, '9 999')],
    ],
  ];
  const doc = blank('liasse_fiscale');
  applyLayout(doc, pages);

  it('stays a tax return and takes the closing date printed under its label', () => {
    expect(doc.docType).toBe('liasse_fiscale');
    expect(doc.fiscalYear).toBe(2031);
    expect(doc.periodEnd).toBe('2031-12-31');
  });

  it('reads each figure from its box, net column for the assets', () => {
    expect(doc.keyFigures).toMatchObject({
      totalBilan: { current: 10000, previous: 9000 },
      immobilisationsNettes: { current: 4000, previous: 4500 },
      tresorerie: { current: 6000, previous: 4500 },
      capitauxPropres: { current: 7000, previous: 6000 },
      dettesFinancieres: { current: 3000, previous: 3000 },
      resultatExploitation: { current: 8000, previous: 0 },
      impotSocietes: { current: 1500, previous: 0 },
      resultatNet: { current: 6000, previous: 0 },
    });
  });

  it('reads the turnover printed between its two boxes, once', () => {
    expect(doc.keyFigures!.chiffreAffaires).toEqual({ current: 20000, previous: 0 });
  });

  it('stops before the taxable result section', () => {
    expect(doc.keyFigures!.resultatNet!.current).not.toBe(9999);
  });

  it('passes both checks', () => {
    expect(doc.checks.map(c => [c.name, c.ok])).toEqual([['passif', true], ['resultat', true]]);
  });
});

describe('joinLetters', () => {
  it('joins text stored one letter at a time, and keeps table cells apart', () => {
    const cells = [
      { x0: 10, x1: 15, text: 'B' }, { x0: 15, x1: 19, text: 'i' }, { x0: 19, x1: 23, text: 'l' }, { x0: 23, x1: 28, text: 'a' }, { x0: 28, x1: 33, text: 'n' },
      { x0: 35, x1: 40, text: 'A' }, { x0: 40, x1: 60, text: 'ctif' },
      { x0: 300, x1: 330, text: '1 000' },
    ];
    expect(joinLetters(cells).map(c => c.text)).toEqual(['Bilan Actif', '1 000']);
  });
});

// Each case below once stored a wrong figure without a warning.
describe('figures that must not be read wrong', () => {
  const income = (rows: LayoutPage): Partial<NonNullable<ParsedFiscalDocument['keyFigures']>> => {
    const doc = blank();
    applyLayout(doc, [[
      [at(200, 'Compte de résultat')],
      [at(370, 'Total'), at(430, '%'), at(480, 'Total'), at(540, '%')],
      ...rows,
    ]]);
    return doc.keyFigures ?? {};
  };

  it('reads a loss printed in brackets, with a spaced sign or a typographic minus', () => {
    const k = income([
      [at(38, "RÉSULTAT D'EXPLOITATION"), amount(395, '(3 000)'), amount(505, '- 2 000')],
      [at(38, 'Impôts sur les bénéfices'), amount(395, '500'), amount(505, '0')],
      [at(38, 'BÉNÉFICES OU PERTES'), amount(395, '\u22123 500'), amount(505, '-2 000')],
    ]);
    expect(k.resultatExploitation).toEqual({ current: -3000, previous: -2000 });
    expect(k.resultatNet).toEqual({ current: -3500, previous: -2000 });
  });

  it('drops a line whose amount cannot be read instead of storing zero', () => {
    const k = income([
      [at(38, "RÉSULTAT D'EXPLOITATION"), amount(395, '3 000*'), amount(505, '2 000')],
      [at(38, 'BÉNÉFICES OU PERTES'), amount(395, '3 000'), amount(505, '2 000')],
    ]);
    expect(k).not.toHaveProperty('resultatExploitation');
    expect(k.resultatNet).toEqual({ current: 3000, previous: 2000 });
  });

  it('drops a line whose amount is split into two pieces', () => {
    const k = income([
      [at(38, "RÉSULTAT D'EXPLOITATION"), amount(372, '12'), amount(395, '345'), amount(505, '2 000')],
    ]);
    expect(k).not.toHaveProperty('resultatExploitation');
  });

  it('accepts the turnover line without "net", and adds up sales lines when there is none', () => {
    expect(income([[at(38, "Montant net du chiffre d'affaires"), amount(395, '20 000'), amount(505, '15 000')]]).chiffreAffaires)
      .toEqual({ current: 20000, previous: 15000 });
    expect(income([
      [at(38, 'Ventes de marchandises'), amount(395, '1 000'), amount(505, '500')],
      [at(38, 'Production vendue de services'), amount(395, '9 000'), amount(505, '4 500')],
    ]).chiffreAffaires).toEqual({ current: 10000, previous: 5000 });
  });

  it('does not report zero for a line it did not find', () => {
    // The parts do not add up to the net result: a line was missed, so nothing is assumed.
    const k = income([
      [at(38, "RÉSULTAT D'EXPLOITATION"), amount(395, '8 000'), amount(505, '5 000')],
      [at(38, 'Une ligne au nom inconnu'), amount(395, '1 000'), amount(505, '500')],
      [at(38, 'BÉNÉFICES OU PERTES'), amount(395, '7 000'), amount(505, '4 500')],
    ]);
    expect(k).not.toHaveProperty('chiffreAffaires');
    expect(k).not.toHaveProperty('impotSocietes');
    expect(k).not.toHaveProperty('resultatFinancier');

    const sheet = blank();
    applyLayout(sheet, [[
      [at(250, 'Bilan passif')],
      [at(440, '31/12/2031'), at(510, '31/12/2030')],
      [at(40, 'TOTAL CAPITAUX PROPRES'), amount(480, '7 000'), amount(550, '6 000')],
      [at(40, 'TOTAL PASSIF'), amount(480, '12 500'), amount(550, '9 000')],
    ]]);
    expect(sheet.keyFigures).not.toHaveProperty('dettesFinancieres');
    expect(sheet.keyFigures).not.toHaveProperty('tresorerie');
  });

  it('puts each year in its column when the earlier year is printed first', () => {
    const read = readLayout([[
      [at(250, 'Bilan passif')],
      [at(440, '31/12/2030'), at(510, '31/12/2031')],
      [at(40, "Résultat de l'exercice"), amount(480, '2 000'), amount(550, '3 500')],
    ]]);
    expect(read.figures.resultatNet).toEqual({ current: 3500, previous: 2000 });
  });

  it('reads the earlier year under a bare date beside a single net column', () => {
    const read = readLayout([[
      [at(250, 'Bilan actif')],
      [at(300, 'Brut'), at(370, 'Amort.'), at(455, 'Montant net'), at(520, '31/12/2030')],
      [at(40, 'TOTAL ACTIF'), amount(330, '14 500'), amount(410, '2 000'), amount(490, '12 500'), amount(560, '9 000')],
    ]]);
    expect(read.figures.totalBilan).toEqual({ current: 12500, previous: 9000 });
  });

  const form = (rows: LayoutPage) => readLayout([[
    [at(40, 'COMPTE DE RÉSULTAT SIMPLIFIÉ'), at(430, 'N° 2033-B')],
    [at(497, 'Exercice N clos le')],
    [at(503, '31/12/2031')],
    ...rows,
  ]]).figures;

  it('does not take stored production for turnover when the sales boxes are empty', () => {
    const k = form([
      [at(47, 'Ventes de marchandises'), at(470, '210')],
      [at(232, 'biens'), at(470, '214')],
      [at(232, 'services'), at(470, '218')],
      [at(47, 'Production stockée'), at(470, '222'), amount(557, '4 000')],
      [at(33, "RÉSULTAT D'EXPLOITATION"), at(470, '270'), amount(557, '8 000')],
      [at(32, 'BÉNÉFICE OU PERTE'), at(470, '310'), amount(557, '8 000')],
    ]);
    expect(k.chiffreAffaires).toEqual({ current: 0, previous: 0 });
  });

  it('does not mistake a word of the label, or part of an amount, for a box', () => {
    const read = readLayout([
      [
        [at(40, 'BILAN - PASSIF'), at(430, 'N° 2051')],
        [at(450, '31/12/2031'), at(515, '31/12/2030')],
        [at(40, 'TOTAL I'), at(410, 'DL'), amount(490, '7 000'), amount(550, '6 000')],
        [at(40, 'Écarts de conversion'), at(200, 'du'), at(230, 'passif'), at(410, 'ED'), amount(490, '900'), amount(550, '800')],
        [at(40, 'TOTAL GÉNÉRAL'), at(410, 'EE'), amount(490, '10 000'), amount(550, '9 000')],
      ],
      [
        [at(40, 'BILAN SIMPLIFIÉ'), at(430, 'N°2033 A - 2032')],
        [at(40, 'ACTIF')],
        [at(330, 'Brut'), at(400, 'Amort.'), at(470, 'Net'), at(530, 'Net')],
        [at(40, 'Autres créances'), at(282, '072'), amount(360, '9 084'), at(385, '074'), amount(490, '3 110'), amount(550, '2 000')],
        [at(40, 'Total général'), at(282, '110'), amount(360, '11 000'), at(385, '112'), amount(430, '1 000'), amount(490, '10 000'), amount(550, '9 000')],
      ],
    ]);
    // Neither "du" (box DU) nor "9 084" (box 084) nor "3 110" (box 110) is a box here.
    expect(read.figures.dettesFinancieres).toEqual({ current: 0, previous: 0 });
    expect(read.figures.tresorerie).toEqual({ current: 0, previous: 0 });
    expect(read.figures.totalBilan).toEqual({ current: 10000, previous: 9000 });
  });

  const assets = (rows: LayoutPage) => readLayout([[
    [at(40, 'BILAN SIMPLIFIÉ'), at(430, 'N°2033 A - 2032')],
    [at(40, 'ACTIF')],
    [at(330, 'Brut'), at(400, 'Amort.'), at(470, 'Net'), at(530, 'Net')],
    ...rows,
    [at(40, 'Total général'), at(282, '110'), amount(360, '11 000'), at(385, '112'), amount(430, '1 000'), amount(490, '10 000'), amount(550, '9 000')],
  ]]).figures;

  it('leaves out a figure when one of its lines cannot be read, instead of zero or a partial sum', () => {
    const k = assets([
      [at(40, 'Total I'), at(282, '044'), amount(360, '5 000'), amount(495, '4 000*'), amount(550, '4 500')],
      [at(40, 'Valeurs mobilières'), at(282, '080'), amount(360, '1 000'), amount(490, '1 000'), amount(550, '1 000')],
      [at(40, 'Disponibilités'), at(282, '084'), amount(360, '9 000'), amount(495, '9 000*'), amount(550, '4 500')],
    ]);
    expect(k).not.toHaveProperty('immobilisationsNettes');
    expect(k).not.toHaveProperty('tresorerie');
    expect(k.totalBilan).toEqual({ current: 10000, previous: 9000 });

    const financial = income([
      [at(38, "RÉSULTAT D'EXPLOITATION"), amount(395, '8 000'), amount(505, '5 000')],
      [at(38, 'Produits financiers'), amount(395, '1 000'), amount(505, '0')],
      [at(38, 'Charges financières'), amount(400, '5 000*'), amount(505, '0')],
      [at(38, 'BÉNÉFICES OU PERTES'), amount(395, '4 000'), amount(505, '5 000')],
    ]);
    expect(financial).not.toHaveProperty('resultatFinancier');
  });

  it('does not take a gross amount of three digits for a box', () => {
    const k = assets([
      [at(40, 'Clients'), at(282, '068'), amount(360, '110'), at(385, '070'), amount(490, '110'), amount(550, '90')],
    ]);
    expect(k.totalBilan).toEqual({ current: 10000, previous: 9000 });
  });

  it('adds goods and services sold', () => {
    expect(income([
      [at(38, 'Production vendue de biens'), amount(395, '4 000'), amount(505, '3 000')],
      [at(38, 'Production vendue de services'), amount(395, '9 000'), amount(505, '6 000')],
    ]).chiffreAffaires).toEqual({ current: 13000, previous: 9000 });
  });

  it('drops a line with a sign left on its own, a figure under no heading, or decimals in a year column', () => {
    expect(income([[at(38, "RÉSULTAT D'EXPLOITATION"), at(350, '-'), amount(395, '3 000'), amount(505, '2 000')]])).not.toHaveProperty('resultatExploitation');
    expect(income([[at(38, "RÉSULTAT D'EXPLOITATION"), amount(366, '12'), amount(395, '345'), amount(505, '2 000')]])).not.toHaveProperty('resultatExploitation');
    expect(income([[at(38, "RÉSULTAT D'EXPLOITATION"), amount(395, '9 000,00'), amount(505, '8 000')]])).not.toHaveProperty('resultatExploitation');
  });

  it('orders undated "N-1 | N" columns by their name', () => {
    const read = readLayout([[
      [at(250, 'Bilan passif')],
      [at(440, 'Exercice N-1'), at(520, 'Exercice N')],
      [at(40, "Résultat de l'exercice"), amount(490, '2 000'), amount(560, '3 500')],
    ]]);
    expect(read.figures.resultatNet).toEqual({ current: 3500, previous: 2000 });
  });

  it('does not assume zero tax when only the earlier year fails to add up', () => {
    const k = income([
      [at(38, "RÉSULTAT D'EXPLOITATION"), amount(395, '8 000'), amount(505, '5 000')],
      [at(38, 'Impôt société'), amount(505, '1 000')],
      [at(38, 'BÉNÉFICES OU PERTES'), amount(395, '8 000'), amount(505, '4 000')],
    ]);
    expect(k).not.toHaveProperty('impotSocietes');
  });

  it('counts a loan once when the parent line and its sub-line are both printed', () => {
    const read = readLayout([[
      [at(250, 'Bilan passif')],
      [at(440, '31/12/2031'), at(510, '31/12/2030')],
      [at(40, 'Emprunts et dettes assimilées'), amount(480, '3 000'), amount(550, '3 500')],
      [at(40, 'Emprunts et dettes auprès des établissements de crédit'), amount(480, '3 000'), amount(550, '3 500')],
    ]]);
    expect(read.figures.dettesFinancieres).toEqual({ current: 3000, previous: 3500 });
  });

  it('reads nothing from amounts in thousands or from a forecast', () => {
    expect(readLayout([[
      [at(250, 'Bilan passif'), at(400, "(en milliers d'euros)")],
      [at(440, '31/12/2031'), at(510, '31/12/2030')],
      [at(40, 'TOTAL PASSIF'), amount(480, '12 500'), amount(550, '9 000')],
    ]]).figures).toEqual({});
    expect(readLayout([[
      [at(200, 'Compte de résultat')],
      [at(200, 'Budget prévisionnel')],
      [at(370, 'Total'), at(480, 'Total')],
      [at(38, "RÉSULTAT D'EXPLOITATION"), amount(395, '8 000'), amount(505, '5 000')],
    ]]).figures).toEqual({});
  });
});
