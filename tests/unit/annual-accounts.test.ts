import { describe, it, expect } from 'vitest';
import {
  parseAmount,
  solveColumns,
  parseAccounts,
  computeKeyFigures,
  parseFiscalDocument,
  detectDocType,
  driveFileIdFromLink,
} from '../../backend/src/services/annualAccounts';

// Invented company and figures, laid out the way pdf-parse returns an
// accounting firm's "comptes annuels": cells split by tabs and line breaks.
const account = (label: string, ...cells: string[]) => `${label}\t\n${cells[0]}\n${cells.slice(1).map(c => `\t${c}`).join('\n')}`;

const DETAIL = [
  'DETAILS DE COMPTES',
  'ACME IMMO \tArrêté au 31/12/2031',
  'Bilan Actif détaillé',
  'Net \tNet \tMontant \t%',
  account('213100 Batiments', '100 000.00', '100 000.00'),
  account('281310 Amortis. constructions', '-10 000.00', '-5 000.00', '-5 000.00', '-100.00'),
  account('512100 Banque', '4 000.00', '4 000.00', '-'),
  account('411000 Clients', '1 200.00', '-1 200.00', '-100.00'),
  'TOTAL GÉNÉRAL DE L\'ACTIF \t94 000.00 \t96 200.00 \t-2 200.00 \t-2.29',
  'Bilan Passif détaillé',
  account('101300 Capital', '1 000.00', '1 000.00'),
  account('119000 Report à nouveau', '-4 800.00', '-1 000.00', '-3 800.00', '-380.00'),
  account('164100 Emprunts', '80 000.00', '85 000.00', '-5 000.00', '-5.88'),
  account('455000 Compte courant', '20 000.00', '15 000.00', '5 000.00', '33.33'),
  'Compte de résultat détaillé',
  account('706000 Loyers', '12 000.00', '9 000.00', '3 000.00', '33.33'),
  account('615200 Entretien', '3 000.00', '2 000.00', '1 000.00', '50.00'),
  account('681120 Dotations amortissements', '5 000.00', '5 000.00'),
  account('661160 Intérêts des emprunts', '6 200.00', '5 800.00', '400.00', '6.90'),
].join('\n');

const COMPTES = [
  'SCI ACME IMMO',
  '1 RUE DU TEST',
  'NAF : 6820B \tSIRET : 999888777 00011',
  'CABINET EXEMPLE',
  "Société d'Expertise Comptable inscrite au Tableau de l'Ordre",
  'COMPTES ANNUELS \t2031',
  'Période du 01/01/2031 au 31/12/2031',
  'Sommaire',
  'Bilan Actif détaillé \t17',
  'ATTESTATION',
  '• Total du bilan : 94 000 €',
  "• Chiffre d'affaires : 12 000 €",
  '• Résultat net comptable : -2 200 €',
  'Bilan Actif détaillé - Transition',
  'Bilan Actif détaillé',
  account('213100 Batiments', '999 999.00', '999 999.00'),
  DETAIL,
  'ACME IMMO \tN°2065 - 2032',
  'RÉGIME FISCAL DES GROUPES \tDate d\'entrée dans le groupe de la société déclarante \t01/01/2030',
  'ACME IMMO \tN°2058 A - 2032',
  'Déficit (II - I) \tXJ \t2 200',
  'ACME IMMO \tN°2058 B - 2032',
  'Total des déficits restant à reporter (somme K6 + YJ) YK \t7 000',
].join('\n');

describe('amounts and columns', () => {
  it('reads French and plain number formats', () => {
    expect(parseAmount('1 234.56')).toBe(1234.56);
    expect(parseAmount('-1 234,5')).toBe(-1234.5);
    expect(parseAmount('+1 000.00')).toBe(1000);
    expect(parseAmount('12 rue')).toBeNull();
  });

  it('tells this year from last year when a cell is empty', () => {
    expect(solveColumns([10, 4, 6, 150])).toEqual({ current: 10, previous: 4 });
    expect(solveColumns([10, 10])).toEqual({ current: 10, previous: 10 }); // unchanged
    expect(solveColumns([10, 10, '-'])).toEqual({ current: 10, previous: 0 }); // new this year
    expect(solveColumns([10, -10, -100])).toEqual({ current: 0, previous: 10 }); // gone this year
    expect(solveColumns([-8, -3, -5, -166.67])).toEqual({ current: -8, previous: -3 });
  });
});

describe('comptes annuels', () => {
  const doc = parseFiscalDocument(COMPTES);

  it('identifies the document', () => {
    expect(doc.docType).toBe('comptes_annuels');
    expect(doc.companyName).toBe('ACME IMMO');
    expect(doc.siren).toBe('999888777');
    expect(doc.fiscalYear).toBe(2031);
    expect(doc.accountant).toBe('CABINET EXEMPLE');
  });

  it('skips the transition view and the table of contents', () => {
    const batiments = doc.accounts.filter(a => a.number === '213100');
    expect(batiments).toHaveLength(1);
    expect(batiments[0].current).toBe(100000);
  });

  it('does not take a page number for an amount', () => {
    const [bank] = parseAccounts(['DETAILS DE COMPTES', 'Bilan Actif détaillé', '512100 Banque\t', '4 000.00', '\t4 000.00', '17'].join('\n'));
    expect(bank).toMatchObject({ current: 4000, previous: 4000 });
  });

  it('stays fast on text built to stall it', () => {
    const start = Date.now();
    parseFiscalDocument('SIRET' + ' '.repeat(200_000) + 'au compte « '.repeat(20_000));
    expect(Date.now() - start).toBeLessThan(2000);
  });

  it('files each account under its statement', () => {
    const by = (n: string) => doc.accounts.find(a => a.number === n)!;
    expect(by('512100')).toMatchObject({ statement: 'actif', current: 4000, previous: 0 });
    expect(by('411000')).toMatchObject({ statement: 'actif', current: 0, previous: 1200 });
    expect(by('455000').statement).toBe('passif');
    expect(by('706000').statement).toBe('resultat');
  });

  it('derives the key figures from the accounts', () => {
    const k = doc.keyFigures!;
    const [produits, charges] = [12000, 3000 + 5000 + 6200];
    expect(k.chiffreAffaires.current).toBe(produits);
    expect(k.resultatNet.current).toBe(produits - charges);
    expect(k.resultatFinancier.current).toBe(-6200);
    expect(k.resultatExploitation.current).toBe(k.resultatNet.current - k.resultatFinancier.current);
    expect(k.totalBilan.current).toBe(100000 - 10000 + 4000);
    expect(k.capitauxPropres.current).toBe(1000 - 4800 + k.resultatNet.current);
    expect(k.dettesFinancieres.current).toBe(80000);
    expect(k.comptesCourants.current).toBe(20000);
  });

  it('reconciles with what the accountant attests', () => {
    expect(doc.checks.map(c => c.name).sort()).toEqual(['actif', 'attestation', 'passif', 'resultat']);
    expect(doc.checks.every(c => c.ok)).toBe(true);
  });

  it('flags accounts that do not add up', () => {
    const broken = parseFiscalDocument(COMPTES.replace('80 000.00\n\t85 000.00', '70 000.00\n\t85 000.00'));
    expect(broken.checks.find(c => c.name === 'passif')!.ok).toBe(false);
  });

  it('reads the tax return', () => {
    expect(doc.tax).toEqual({ forms: ['2058 A', '2058 B', '2065'], taxGroup: true, deficitExercice: 2200, deficitsReportables: 7000 });
  });
});

describe('legal documents', () => {
  const head = 'ACME IMMO\nSociété civile immobilière\n999 888 777 RCS PARIS\n';

  it('reads a PV even though it quotes the reports', () => {
    const doc = parseFiscalDocument(head + [
      "PROCÈS-VERBAL DES DÉLIBÉRATIONS DE",
      "L'ASSEMBLÉE GÉNÉRALE ORDINAIRE ANNUELLE",
      'DU 30 JUIN 2032',
      "- Lecture du rapport spécial sur les conventions,",
      "L'Assemblée Générale décide d'affecter la perte de l'exercice",
      "clos le 31 décembre 2031 s'élevant à -2 200 euros en totalité sur le compte « report à nouveau ».",
      "L'Assemblée constate qu'aucun dividende n'a été distribué au titre des trois exercices précédents.",
    ].join('\n'));
    expect(doc.docType).toBe('pv_assemblee');
    expect(doc.siren).toBe('999888777');
    expect(doc.fiscalYear).toBe(2031);
    expect(doc.legal).toMatchObject({ meetingDate: '2032-06-30', resultat: -2200, affectation: 'report à nouveau', dividendes: false });
  });

  it('reads a profit as positive', () => {
    const doc = parseFiscalDocument(head + "DÉCISION D'AFFECTATION DU RÉSULTAT\nDU 28 JUIN 2032\ndécide d'affecter le bénéfice de\nl'exercice clos le 31 décembre 2031 s'élevant à 3 000 euros en totalité au compte « autres réserves ».");
    expect(doc.docType).toBe('affectation_resultat');
    expect(doc.legal).toMatchObject({ resultat: 3000, affectation: 'autres réserves' });
  });

  it('lists the agreements of a special report and dates it by its meeting', () => {
    const doc = parseFiscalDocument(head + 'RAPPORT SPÉCIAL DE LA GÉRANCE SUR LES CONVENTIONS\nDU 30 juin 2032\nconventions reconduites :\n1/ Un compte courant non rémunéré.\n2/ Une convention de trésorerie.');
    expect(doc.docType).toBe('rapport_special');
    expect(doc.fiscalYear).toBe(2031);
    expect(doc.legal!.conventions).toEqual(['Un compte courant non rémunéré.', 'Une convention de trésorerie.']);
  });

  it('recognises a securities statement and ignores the bank SIREN', () => {
    const doc = parseFiscalDocument('BANQUE TEST - 111 222 333 RCS Paris\nRELEVE DE COMPTE TITRES valorisé au 31 décembre 2031\nCOMPTE TITRES de ACME IMMO\nFR0000000001 \t10 \t5,00 EUR \t50,00\nFR0000000002 \t3 \t7,00 EUR \t21,00');
    expect(doc.docType).toBe('releve_titres');
    expect(doc.siren).toBeNull();
    expect(doc.companyName).toBe('ACME IMMO');
    expect(doc.portfolio).toEqual({ valuationDate: '2031-12-31', lines: 2 });
  });

  it('leaves anything else alone', () => {
    expect(detectDocType('Facture n° 12\nTotal TTC 120,00')).toBe('autre');
  });
});

describe('helpers', () => {
  it('keeps one figure set for both years', () => {
    const k = computeKeyFigures(parseAccounts(DETAIL));
    expect(k.chiffreAffaires.previous).toBe(9000);
    expect(k.resultatNet.previous).toBe(9000 - (2000 + 5000 + 5800));
  });

  it('finds the file id in a Drive link', () => {
    const id = 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4';
    expect(driveFileIdFromLink(`https://drive.google.com/file/d/${id}/view?usp=sharing`)).toBe(id);
    expect(driveFileIdFromLink(`https://drive.google.com/open?id=${id}`)).toBe(id);
    expect(driveFileIdFromLink(id)).toBe(id);
    expect(driveFileIdFromLink('https://example.com/report.pdf')).toBeNull();
  });
});

describe('year-end documents in other wordings', () => {
  it('lets the balance sheet settle a line that fits two readings', () => {
    // "-50, 50, -100": N = -50 and N-1 = 50, or an empty N with N-1 = -50.
    const text = [
      'ACME CONSEIL \tArrêté au 31/12/2031',
      'COMPTES ANNUELS',
      'DETAILS DE COMPTES',
      'Bilan Actif détaillé',
      account('512100 Banque', '1 000.00', '950.00', '50.00', '5.26'),
      'Bilan Passif détaillé',
      account('101300 Capital', '400.00', '400.00'),
      'Compte de résultat détaillé',
      account('706000 Prestations', '900.00', '800.00', '100.00', '12.50'),
      account('606400 Fournitures', '300.00', '200.00', '100.00', '50.00'),
      account('791000 Transfert de charges', '-50.00', '50.00', '-100.00'),
    ].join('\n');
    const doc = parseFiscalDocument(text);
    const line = doc.accounts.find(a => a.number === '791000')!;
    expect(line).toMatchObject({ current: 0, previous: -50 });
    expect(doc.checks.find(c => c.name === 'passif')!.ok).toBe(true);
  });

  it('keeps the first reading of such a line when the balance sheet already agrees', () => {
    expect(solveColumns([-50, 50, -100])).toEqual({ current: -50, previous: 50 });
  });

  it('recognises a tax return on its own', () => {
    const text = `ACME CONSEIL\nN° 2065-SD\nIMPÔT SUR LES SOCIÉTÉS\nExercice ouvert le 01/01/2031 et clos le 31/12/2031\n${'x '.repeat(200)}`;
    expect(detectDocType(text)).toBe('liasse_fiscale');
  });

  it('recognises an allocation decision by its annual title and reads a loss stated without a currency', () => {
    const text = [
      'ACME CONSEIL', 'Société par actions simplifiée', "DÉCISION ANNUELLE D'AFFECTATION DU RÉSULTAT", 'DU 30 JUIN 2032',
      "L'Associé Unique décide d'affecter la perte de l'exercice clos le 31 décembre 2031 s'élevant à",
      '1 234 en totalité au compte « report à nouveau ».', 'x '.repeat(150),
    ].join('\n');
    const doc = parseFiscalDocument(text);
    expect(doc.docType).toBe('affectation_resultat');
    expect(doc.fiscalYear).toBe(2031);
    expect(doc.legal!.resultat).toBe(-1234);
  });

  it('takes the year of a short statement from "Arrêté au" and the company before the tab', () => {
    const doc = parseFiscalDocument(`ACME CONSEIL\tArrêté au 31/12/2031\nCompte de résultat\n${'x '.repeat(200)}`);
    expect(doc.fiscalYear).toBe(2031);
    expect(doc.companyName).toBe('ACME CONSEIL');
  });

  it('reads the year of a tax return from its "ouvert le … et clos le" line', () => {
    const doc = parseFiscalDocument(`ACME CONSEIL\nN° 2065-SD\nIMPÔT SUR LES SOCIÉTÉS\nExercice ouvert le 01/01/2031 et clos le 31/12/2031\n${'x '.repeat(200)}`);
    expect(doc.docType).toBe('liasse_fiscale');
    expect(doc.fiscalYear).toBe(2031);
  });

  it('takes the year printed first when a later line quotes the year before', () => {
    const doc = parseFiscalDocument(`ACME CONSEIL\nN° 2065-SD\nIMPÔT SUR LES SOCIÉTÉS\nExercice ouvert le 01/01/2031 et clos le 31/12/2031\nDéficit de l'exercice clos le 31/12/2030\n${'x '.repeat(200)}`);
    expect(doc.fiscalYear).toBe(2031);
    expect(doc.periodStart).toBe('2031-01-01');
  });

  it('does not take for a tax return a document that only mentions one', () => {
    const filler = 'x '.repeat(200);
    // Minutes that approve the accounts and quote the return.
    expect(detectDocType(`ACME CONSEIL\nPROCÈS-VERBAL DES DÉCISIONS DE L'ASSOCIÉ UNIQUE\nvu la déclaration n° 2065 déposée\n${filler}`)).toBe('pv_assemblee');
    // An invoice whose number starts like a form.
    expect(detectDocType(`ACME CONSEIL\nFacture N°20331 du 03/02/2031\n${filler}`)).toBe('autre');
    expect(detectDocType(`ACME CONSEIL\nFACTURE N° 2033 du 03/02/2031\n${filler}`)).toBe('autre');
    // A set of accounts whose cover lists the return among its contents.
    const set = `ACME CONSEIL\nDossier annuel\nLiasse fiscale N°2065\n${filler}\nBilan Actif détaillé\n${account('512100 Banque', '1 000.00', '950.00', '50.00', '5.26')}`;
    expect(detectDocType(set)).not.toBe('liasse_fiscale');
  });

  it('keeps every first reading when the other readings do not close the gap', () => {
    const text = [
      'ACME CONSEIL \tArrêté au 31/12/2031',
      'COMPTES ANNUELS',
      'DETAILS DE COMPTES',
      'Bilan Actif détaillé',
      account('512100 Banque', '1 000.00', '950.00', '50.00', '5.26'),
      'Bilan Passif détaillé',
      account('101300 Capital', '100.00', '100.00'),
      'Compte de résultat détaillé',
      account('706000 Prestations', '900.00', '800.00', '100.00', '12.50'),
      account('606400 Fournitures', '300.00', '200.00', '100.00', '50.00'),
      account('791000 Transfert de charges', '-50.00', '50.00', '-100.00'),
    ].join('\n');
    const doc = parseFiscalDocument(text);
    // Reading the line the other way narrows the gap without closing it.
    expect(doc.accounts.find(a => a.number === '791000')).toMatchObject({ current: -50, previous: 50 });
    expect(doc.checks.find(c => c.name === 'passif')!.ok).toBe(false);
  });
});
