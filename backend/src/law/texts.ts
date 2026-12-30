// Copied from the law repo by its "npm run export". Do not edit here: the next copy replaces it.
/** The laws in the copy, and the topics (domains) they belong to. */
export type Domain = 'labour' | 'accounting' | 'housing';
export type Country = 'fr' | 'ch';

export interface LawText {
  /** Short name, used in file names and with --text. */
  key: string;
  title: string;
  country: Country;
  domains: Domain[];
  /** LEGITEXT ids for codes, JORFTEXT ids for other laws (LEGI), KALITEXT ids (collective agreements), the ELI path (Fedlex), or the page that lists the file (PCG). */
  source: { kind: 'legi' | 'kali'; ids: string[] } | { kind: 'fedlex'; eli: string } | { kind: 'pcg' };
  /** Keep only the articles whose place in the law matches: for a code of which we need one chapter. */
  only?: RegExp;
  /** What the user must be told is not in the copy. */
  missing?: string;
  /** For a law that covers several topics: the articles of each, by number range. */
  ranges?: Partial<Record<Domain, [number, number][]>>;
}

export const TEXTS: LawText[] = [
  { key: 'code-travail', title: 'Code du travail', country: 'fr', domains: ['labour'], source: { kind: 'legi', ids: ['LEGITEXT000006072050'] } },
  { key: 'code-securite-sociale', title: 'Code de la sécurité sociale', country: 'fr', domains: ['labour'], source: { kind: 'legi', ids: ['LEGITEXT000006073189'] } },
  { key: 'ccn-3239', title: 'Convention collective des particuliers employeurs et de l’emploi à domicile (IDCC 3239)', country: 'fr', missing: 'The pay scales of this agreement are not in this copy: give no figure from memory, send the user to legifrance.gouv.fr.', domains: ['labour'], source: { kind: 'kali', ids: ['KALITEXT000043941642'] } },
  { key: 'ccn-3043', title: 'Convention collective des entreprises de propreté (IDCC 3043)', country: 'fr', missing: 'The pay scales of this agreement are not in this copy: give no figure from memory, send the user to legifrance.gouv.fr.', domains: ['labour'], source: { kind: 'kali', ids: ['KALITEXT000027172340'] } },
  { key: 'code-commerce', title: 'Code de commerce', country: 'fr', domains: ['accounting'], source: { kind: 'legi', ids: ['LEGITEXT000005634379'] } },
  { key: 'pcg', title: 'Plan comptable général (règlement ANC 2014-03)', country: 'fr', domains: ['accounting'], source: { kind: 'pcg' } },
  { key: 'loi-89-462', title: 'Loi n° 89-462 du 6 juillet 1989 (rapports locatifs)', country: 'fr', domains: ['housing'], source: { kind: 'legi', ids: ['JORFTEXT000000509310'] } },
  { key: 'loi-65-557', title: 'Loi n° 65-557 du 10 juillet 1965 (copropriété)', country: 'fr', domains: ['housing'], source: { kind: 'legi', ids: ['JORFTEXT000000880200'] } },
  { key: 'decret-67-223', title: 'Décret n° 67-223 du 17 mars 1967 (copropriété)', country: 'fr', domains: ['housing'], source: { kind: 'legi', ids: ['JORFTEXT000000305770'] } },
  { key: 'decret-87-713', title: 'Décret n° 87-713 du 26 août 1987 (charges récupérables)', country: 'fr', domains: ['housing'], source: { kind: 'legi', ids: ['JORFTEXT000000333863'] } },
  { key: 'decret-2002-120', title: 'Décret n° 2002-120 du 30 janvier 2002 (logement décent)', country: 'fr', domains: ['housing'], source: { kind: 'legi', ids: ['JORFTEXT000000217471'] } },
  { key: 'loi-70-9', title: 'Loi n° 70-9 du 2 janvier 1970 (Hoguet : agents immobiliers, gestion pour autrui)', country: 'fr', domains: ['housing'], source: { kind: 'legi', ids: ['JORFTEXT000000512228'] } },
  { key: 'code-construction-habitation', title: 'Code de la construction et de l’habitation', country: 'fr', domains: ['housing'], source: { kind: 'legi', ids: ['LEGITEXT000006074096'] } },
  { key: 'code-civil', title: 'Code civil', country: 'fr', domains: ['housing'], source: { kind: 'legi', ids: ['LEGITEXT000006070721'] },
    // Property, joint ownership, liability, sale, leases and works, time limits: not family or inheritance.
    ranges: { housing: [[515, 717], [815, 815], [1231, 1253], [1582, 1799], [2219, 2254]] } },
  { key: 'code-tourisme', title: 'Code du tourisme', country: 'fr', domains: ['housing'], source: { kind: 'legi', ids: ['LEGITEXT000006074073'] } },
  { key: 'cgct-taxe-sejour', title: 'Code général des collectivités territoriales (taxe de séjour)', country: 'fr', domains: ['housing'], source: { kind: 'legi', ids: ['LEGITEXT000006070633'] }, only: /taxes? de séjour/i },
  { key: 'code-procedures-execution', title: 'Code des procédures civiles d’exécution (expulsion)', country: 'fr', domains: ['housing'], source: { kind: 'legi', ids: ['LEGITEXT000025024948'] }, only: /expulsion/i },
  { key: 'co', title: 'Code des obligations (RS 220)', country: 'ch', domains: ['labour', 'accounting', 'housing'], source: { kind: 'fedlex', eli: 'cc/27/317_321_377' },
    ranges: { labour: [[319, 362]], accounting: [[957, 964]], housing: [[253, 304]] } },
  { key: 'ltr', title: 'Loi sur le travail, LTr (RS 822.11)', country: 'ch', domains: ['labour'], source: { kind: 'fedlex', eli: 'cc/1966/57_57_57' } },
  { key: 'olt1', title: 'Ordonnance 1 relative à la loi sur le travail, OLT 1 (RS 822.111)', country: 'ch', domains: ['labour'], source: { kind: 'fedlex', eli: 'cc/2000/243' } },
  { key: 'olt2', title: 'Ordonnance 2 relative à la loi sur le travail, OLT 2 (RS 822.112)', country: 'ch', domains: ['labour'], source: { kind: 'fedlex', eli: 'cc/2000/244' } },
  { key: 'oblf', title: 'Ordonnance sur le bail à loyer, OBLF (RS 221.213.11)', country: 'ch', domains: ['housing'], source: { kind: 'fedlex', eli: 'cc/1990/835_835_835' } },
  { key: 'cc', title: 'Code civil suisse, propriété par étages (RS 210)', country: 'ch', domains: ['housing'], source: { kind: 'fedlex', eli: 'cc/24/233_245_233' }, ranges: { housing: [[641, 712]] } },
  { key: 'lrs', title: 'Loi sur les résidences secondaires, LRS (RS 702)', country: 'ch', domains: ['housing'], source: { kind: 'fedlex', eli: 'cc/2015/886' } },
];
