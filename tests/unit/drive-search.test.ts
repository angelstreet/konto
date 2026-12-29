import { describe, it, expect } from 'vitest';
import { looksLikeFiscalDocument, normaliseName } from '../../backend/src/services/driveSearch';

describe('drive search for company documents', () => {
  it('matches a folder to a company whatever the case, accents or spacing', () => {
    expect(normaliseName('Société  Démo')).toBe(normaliseName('SOCIETE DEMO'));
    expect(normaliseName('Demo & Co.')).toBe('democo');
  });

  it('spots year-end documents by file name', () => {
    for (const name of ['Bilan 2023.pdf', 'Comptes annuels 2022 - Demo.pdf', 'DEMO_Comptes_sociaux_2021.pdf', 'Liasse fiscale 2023.pdf',
      'Plaquette 2024.pdf', '2065-SD 2023.pdf', 'PV AGO 2023.pdf', 'Procès-verbal assemblée.pdf', 'Rapport de gestion 2024.pdf', 'FEC 2023.pdf',
      'PV_2023.pdf', 'AGO_2023.pdf', 'FEC_2023.txt.pdf', '2065_2023.pdf', '2065SD.pdf', '2033A.pdf', '123456789FEC20231231.pdf',
      'Compte resultat 2023.pdf', 'Comptes 2023.pdf', 'AGE 2023.pdf', '2058-A.pdf', 'Rapport sur les conventions.pdf']) {
      expect(looksLikeFiscalDocument(name), name).toBe(true);
    }
  });

  it('leaves ordinary files out of the likely list', () => {
    for (const name of ['Facture 2023-014.pdf', 'Contrat de bail.pdf', 'Kbis.pdf', 'RIB.pdf', 'Devis menuiserie.pdf', 'Page 2023.pdf', 'Agenda.pdf', 'Bordereau acompte 2021.pdf', 'Facture 20331.pdf']) {
      expect(looksLikeFiscalDocument(name), name).toBe(false);
    }
  });
});
