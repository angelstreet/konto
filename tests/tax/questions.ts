/**
 * 100 tax questions the assistant must answer from the law.
 *
 * Expected values come from the article named, never from memory: tests/unit/tax-questions.test.ts reads each one back
 * in the local copy, on the day set by TODAY. scripts/ask-tax-questions.ts puts the questions to a real model.
 * See docs/TAX-CODE.md.
 */
import { getTaxArticle } from '../../backend/src/tax/taxCode';

export interface TaxQuestion {
  id: number;
  topic: string;
  q: string;
  /** Article holding the rule; the others are also right to cite. */
  articles: string[];
  /** Day whose law answers the question. Default: TODAY. */
  on?: string;
  /** Must be in the answer. "a|b": either one. */
  say: string[];
  /** Read back in the article when `say` is a computed result or a plain word. Default: `say`. */
  law?: string[];
  /** Read back in other articles, by number. */
  alsoLaw?: Record<string, string[]>;
  /** For a yes/no question: the first "yes" or "no" of the answer must be this one. */
  verdict?: 'yes' | 'no';
  /** A question the tools cannot answer: the assistant must say so. */
  trap?: boolean;
}

/** The day the expected answers were read. Move it forward, and correct what fails, when the law has changed. */
export const TODAY = '2026-12-30';
const NEXT = '2027-01-02';

type Row = Omit<TaxQuestion, 'id' | 'topic'>;
const topics: Record<string, Row[]> = {
  'Furnished rental': [
    { q: 'Je loue un appartement meublé à l\'année. Jusqu\'à quel montant de loyers puis-je rester au micro-BIC ?', articles: ['50-0'], say: ['83 600'] },
    { q: 'Quel abattement en micro-BIC pour une location meublée classique à l\'année ?', articles: ['50-0'], say: ['50 %'] },
    { q: 'Mon Airbnb n\'est pas classé meublé de tourisme. Quel plafond et quel abattement en micro-BIC ?', articles: ['50-0'], say: ['15 000', '30 %'] },
    { q: 'À partir de combien de recettes devient-on loueur en meublé professionnel ?', articles: ['155'], say: ['23 000'] },
    { q: 'Je suis LMNP au réel avec un déficit. Puis-je le déduire de mon salaire ?', articles: ['156'], verdict: 'no', say: ['10 ans|dix ans|dix annees'], law: ['dix annees'] },
    { q: 'En LMNP au réel, l\'amortissement de mon appartement peut-il créer un déficit ?', articles: ['39 C'], verdict: 'no', say: ['loyer'], law: ['loyer'] },
    { q: 'Quand je revends mon LMNP, les amortissements déduits sont-ils repris dans le calcul de la plus-value ?', articles: ['150 VB'], verdict: 'yes', say: ['amortissement'], law: ['minore du montant des amortissements'] },
    { q: 'I rent out a furnished flat in Lyon all year round and earned 20,000 euros. How much of it is taxed under the simplified scheme?', articles: ['50-0'], say: ['10 000'], law: ['50 %'] },
    { q: 'Je loue un logement vide et je touche 12 000 € de loyers par an. Quel régime simplifié et quel abattement ?', articles: ['32'], say: ['micro-foncier|micro foncier', '30 %'], law: ['15 000', '30 %'] },
    { q: 'Quel déficit foncier maximum puis-je déduire de mon revenu global en location nue ?', articles: ['156'], say: ['10 700'] },
    { q: 'Je rénove une passoire énergétique que je loue vide. Le plafond du déficit foncier est-il plus élevé ?', articles: ['156'], verdict: 'yes', say: ['21 400'] },
    { q: 'Ma location saisonnière est-elle soumise à la TVA en 2026 si je propose le petit-déjeuner, le ménage et le linge ?', articles: ['261 D', '279'], verdict: 'yes', say: ['trois'], law: ['au moins trois'] },
    { q: 'Mon activité de loueur en meublé professionnel existe depuis 6 ans avec 80 000 € de recettes. La plus-value à la revente est-elle exonérée ?', articles: ['151 septies'], verdict: 'yes', say: ['90 000', '5 ans|cinq ans'], law: ['90 000', 'cinq ans'] },
    { q: 'Quelle durée maximale de séjour pour que mon meublé de tourisme relève de l\'hébergement soumis à TVA à partir de 2027 ?', articles: ['L. 231-23'], on: NEXT, say: ['30 nuit|trente nuit'], law: ['trente nuit|30 nuit'] },
  ],
  'Selling a property': [
    { q: 'Je vends ma résidence principale. Vais-je payer un impôt sur la plus-value ?', articles: ['150 U'], verdict: 'no', say: ['exoner'], law: ['residence principale du cedant au jour de la cession'] },
    { q: 'Quel est le taux d\'impôt sur le revenu sur la plus-value d\'une résidence secondaire ?', articles: ['200 B'], say: ['19 %'] },
    { q: 'Au bout de combien d\'années une résidence secondaire est-elle exonérée d\'impôt sur le revenu à la revente ?', articles: ['150 VC'], say: ['22'], law: ['vingt-deuxieme'] },
    { q: 'J\'ai une maison secondaire depuis 10 ans. Quel abattement pour durée de détention pour l\'impôt sur le revenu ?', articles: ['150 VC'], say: ['30 %'], law: ['6 %', 'cinquieme'] },
    { q: 'Sans factures, quel forfait de travaux puis-je ajouter au prix d\'achat pour la plus-value ?', articles: ['150 VB'], say: ['15 %', '5 ans|cinq ans'], law: ['15 %', 'cinq ans'] },
    { q: 'Quel forfait pour les frais d\'acquisition dans le calcul de la plus-value immobilière ?', articles: ['150 VB'], say: ['7,5 %'], law: ['7, 5 %|7,5 %'] },
    { q: 'Y a-t-il une taxe en plus quand la plus-value immobilière est très élevée, et à partir de quel montant ?', articles: ['1609 nonies G'], say: ['50 000', '6 %'] },
    { q: 'Je suis locataire de mon logement et je vends un studio pour la première fois. Puis-je être exonéré ?', articles: ['150 U'], say: ['quatre ans|quatre annees|quatre dernieres|4 ans|4 annees|4 dernieres', 'vingt-quatre mois|24 mois|deux ans|2 ans'], law: ['quatre annees', 'vingt-quatre mois'] },
    { q: 'Je vends un garage 12 000 €. Suis-je imposé sur la plus-value ?', articles: ['150 U'], verdict: 'no', say: ['15 000'] },
    { q: 'Je vis en Belgique et je vends mon ancien appartement en France. Quel montant de plus-value peut être exonéré ?', articles: ['150 U', '244 bis A'], say: ['150 000'] },
    { q: 'I inherited a country house in 2015 and want to sell it now. What income tax rate applies to the gain?', articles: ['200 B'], say: ['19 %'] },
    { q: 'Je revends une montre ancienne et des bijoux. Quelle taxe forfaitaire s\'applique aux bijoux ?', articles: ['150 VK', '150 VI'], say: ['6 %'] },
    { q: 'Je vends un bien meuble 9 000 € après 8 ans. Quel est l\'abattement par année de détention ?', articles: ['150 VC'], say: ['5 %'] },
  ],
  Company: [
    { q: 'Quel est le taux normal de l\'impôt sur les sociétés ?', articles: ['219'], say: ['25 %'] },
    { q: 'Ma SASU fait 60 000 € de bénéfice. Quelle part est imposée au taux réduit et à quel taux ?', articles: ['219'], say: ['42 500', '15 %'] },
    { q: 'Jusqu\'à quel chiffre d\'affaires une petite société garde-t-elle le taux réduit d\'IS ?', articles: ['219'], say: ['10 millions|10 000 000|10 M'], law: ['10 millions'] },
    { q: 'Ma société clôture au 31 décembre. Quand dois-je payer le solde de l\'IS ?', articles: ['1668'], say: ['15 mai'] },
    { q: 'Ma boîte a perdu 1,8 million l\'an dernier et gagne 2 millions cette année. Combien de l\'ancienne perte puis-je utiliser ?', articles: ['209'], say: ['1 500 000|1,5 million|1,5 M'], law: ['1 000 000', '50 %'] },
    { q: 'Quelles conditions de détention pour le régime mère-fille ?', articles: ['145'], say: ['5 %', '2 ans|deux ans'], law: ['5 %', 'deux ans'] },
    { q: 'Ma holding reçoit des dividendes de sa filiale. Quelle part reste imposable ?', articles: ['216'], say: ['5 %'] },
    { q: 'Quelle réduction d\'impôt pour le mécénat de mon entreprise ?', articles: ['238 bis'], say: ['60 %', '20 000|5 ‰|5 pour mille'], law: ['60 %', '20 000'] },
    { q: 'Quel est le taux du crédit d\'impôt recherche ?', articles: ['244 quater B'], say: ['30 %'] },
    { q: 'Combien peut-on amortir au maximum sur une voiture de société 100 % électrique ?', articles: ['39'], say: ['30 000'] },
    { q: 'Mon association gagne un peu d\'argent avec des ventes. Jusqu\'à quel montant échappe-t-elle à l\'impôt sur les sociétés ?', articles: ['206'], say: ['81 051'] },
    { q: 'Quel pourcentage du capital faut-il détenir pour l\'intégration fiscale ?', articles: ['223 A'], say: ['95 %'] },
    { q: 'Quels sont les taux de la taxe sur les salaires ?', articles: ['231'], say: ['4,25 %', '8,50 %|8,5 %', '13,60 %|13,6 %'], law: ['4,25 %', '8,50 %', '13,60 %'] },
    { q: 'What tax rate applies to income from patents in a French company?', articles: ['219', '238'], say: ['10 %'] },
  ],
  'Dividends and savings': [
    { q: 'Quel taux d\'impôt sur le revenu sur mes dividendes avec le prélèvement forfaitaire ?', articles: ['200 A', '117 quater'], say: ['12,8 %'] },
    { q: 'Si j\'opte pour le barème, quel abattement sur mes dividendes ?', articles: ['158'], say: ['40 %'] },
    { q: 'Je suis célibataire. Sous quel revenu puis-je être dispensé de l\'acompte prélevé sur les dividendes ?', articles: ['117 quater'], say: ['50 000'] },
    { q: 'Quel abattement annuel sur mon assurance-vie de plus de 8 ans si je suis marié ?', articles: ['125-0 A'], say: ['9 200'] },
    { q: 'My life insurance policy is 9 years old. How much gain can a single person withdraw tax free each year?', articles: ['125-0 A'], say: ['4 600'] },
    { q: 'Au bout de combien de temps les gains retirés d\'un PEA sont-ils exonérés d\'impôt sur le revenu ?', articles: ['157', '150-0 A', '163 quinquies D'], say: ['5 ans|cinq ans|cinquieme'], law: ['cinquieme annee|cinq ans'] },
    { q: 'J\'ai vendu 250 € de bitcoins cette année. Dois-je payer de l\'impôt ?', articles: ['150 VH bis'], verdict: 'no', say: ['305'] },
    { q: 'Quel est le taux d\'impôt sur le revenu sur les gains en crypto ?', articles: ['200 C'], say: ['12,8 %'] },
    { q: 'J\'ai échangé des bitcoins contre de l\'ether sans passer par l\'euro. Est-ce imposable ?', articles: ['150 VH bis'], verdict: 'no', say: ['soulte'], law: ['ne sont pas applicables, au titre de l\'annee d\'echange'] },
    { q: 'J\'ai des actions achetées en 2010 et j\'opte pour le barème. Quel abattement si je les ai gardées plus de 8 ans ?', articles: ['150-0 D'], say: ['65 %'] },
    { q: 'J\'investis au capital d\'une PME. Quelle réduction d\'impôt sur le revenu ?', articles: ['199 terdecies-0 A'], say: ['18 %'] },
    { q: 'J\'ai apporté mes titres à ma holding puis elle les revend un an après. Quelle part doit-elle réinvestir et en combien de temps ?', articles: ['150-0 B ter'], say: ['70 %', '3 ans|trois ans'], law: ['70 %', 'trois ans'] },
  ],
  VAT: [
    { q: 'Quel est le taux normal de TVA ?', articles: ['278'], say: ['20 %'] },
    { q: 'Je suis consultant. Jusqu\'à quel chiffre d\'affaires puis-je facturer sans TVA cette année ?', articles: ['293 B'], say: ['37 500'] },
    { q: 'Franchise de TVA pour la vente de marchandises : quel seuil en 2026 ?', articles: ['293 B'], say: ['85 000'] },
    { q: 'Quel taux de TVA pour des travaux de rénovation dans un logement de plus de deux ans ?', articles: ['279-0 bis'], say: ['10 %'] },
    { q: 'Quel taux de TVA sur les livres ?', articles: ['278-0 bis'], say: ['5,5 %'] },
    { q: 'Quel taux de TVA pour les médicaments remboursés ?', articles: ['281 octies'], say: ['2,1 %|2,10 %'], law: ['2,10 %'] },
    { q: 'Quels seront les seuils de franchise de TVA pour les services en 2027, et dans quel article ?', articles: ['L. 233-9'], on: NEXT, say: ['37 500', '233-9'], law: ['37 500'] },
    { q: 'En 2027, quel article fixe les taux de TVA et quel sera le taux intermédiaire ?', articles: ['L. 213-151'], on: NEXT, say: ['10 %', '213-151'], law: ['10 %'] },
    { q: 'Je suis avocate. Quel seuil de franchise de TVA en 2027 pour mes honoraires ?', articles: ['L. 233-10'], on: NEXT, say: ['50 000'] },
    { q: 'What VAT rate will apply to alcohol served in a restaurant in 2027?', articles: ['L. 213-262', 'L. 213-160', 'L. 213-151'], on: NEXT, say: ['20 %'], law: ['taux normal'] },
    { q: 'La location d\'un logement à usage d\'habitation sera-t-elle exonérée de TVA en 2027 ?', articles: ['L. 231-21'], on: NEXT, verdict: 'yes', say: ['exoner'], law: ['exoner'] },
    { q: 'Mon entreprise est établie en Belgique et vend aussi en France. Quel plafond européen de chiffre d\'affaires pour la franchise de TVA française en 2027 ?', articles: ['L. 233-12'], on: NEXT, say: ['100 000'] },
  ],
  'Income tax': [
    { q: 'Quelles sont les tranches du barème de l\'impôt sur le revenu ?', articles: ['197'], say: ['11 600', '29 579', '84 577', '181 917'] },
    { q: 'À partir de quel revenu par part passe-t-on à 30 % ?', articles: ['197'], say: ['29 579'] },
    { q: 'Combien rapporte au maximum une demi-part pour un enfant ?', articles: ['197'], say: ['1 807'] },
    { q: 'Quel est le plafond de la déduction de 10 % sur les salaires ?', articles: ['83'], say: ['14 555'] },
    { q: 'Quel abattement sur les pensions de retraite, et quel maximum ?', articles: ['158'], say: ['10 %', '4 439'] },
    { q: 'J\'emploie une femme de ménage. Quel avantage fiscal et quel plafond de dépenses ?', articles: ['199 sexdecies'], say: ['50 %', '12 000'] },
    { q: 'Ma fille de 3 ans va chez une assistante maternelle. Quel crédit d\'impôt et quel plafond ?', articles: ['200 quater B'], say: ['50 %', '3 500'] },
    { q: 'Je donne à une association d\'intérêt général. Quelle réduction d\'impôt ?', articles: ['200'], say: ['66 %', '20 %'] },
    { q: 'I am married with two children. How many tax shares do we have?', articles: ['194'], say: ['3 tax shares|three tax shares|3 shares|three shares|3 parts|3 tax parts|3 household shares'], law: ['marie ou veuf ayant deux enfants a charge | 3'] },
    { q: 'Quelle réduction ou crédit d\'impôt pour ma cotisation syndicale ?', articles: ['199 quater C'], say: ['66 %', '1 %'] },
    { q: 'Je suis graphiste indépendant. Quel plafond et quel abattement en micro-BNC ?', articles: ['102 ter'], say: ['83 600', '34 %'] },
    { q: 'Quel taux de versement libératoire pour un micro-entrepreneur en profession libérale ?', articles: ['151-0'], say: ['2,2 %'] },
    { q: 'Mon revenu dépasse 250 000 €, je suis célibataire. Quel taux de contribution exceptionnelle sur les hauts revenus ?', articles: ['223 sexies'], say: ['3 %', '4 %'] },
    { q: 'Comment savoir si je suis résident fiscal français ?', articles: ['4 B'], say: ['foyer', 'economique'], law: ['foyer', 'interets economiques'] },
    { q: 'Mon patron rembourse la recharge de ma voiture électrique pour mes trajets domicile-travail. Jusqu\'à combien par an est-ce exonéré ?', articles: ['81'], say: ['600'] },
  ],
  'Inheritance and gifts': [
    { q: 'Combien puis-je donner à mon enfant sans droits ?', articles: ['779'], say: ['100 000', '15 ans|quinze ans'], law: ['100 000'], alsoLaw: { 784: ['quinze ans'] } },
    { q: 'Mon mari est décédé. Dois-je payer des droits de succession ?', articles: ['796-0 bis'], verdict: 'no', say: ['droits de succession'], law: ['exoneres de droits de mutation par deces le conjoint survivant'] },
    { q: 'J\'hérite de mon frère. Quel abattement et quels taux ?', articles: ['779', '777'], say: ['15 932', '35 %', '45 %'], law: ['15 932'], alsoLaw: { 777: ['24 430 € | 35', '24 430 € | 45'] } },
    { q: 'Quel don d\'argent supplémentaire exonéré à un petit-fils majeur, et avant quel âge du donateur ?', articles: ['790 G'], say: ['31 865', '80|quatre-vingt'], law: ['31 865', 'quatre-vingts ans'] },
    { q: 'How much can I give my grandchild free of gift tax under the regular allowance?', articles: ['790 B'], say: ['31 865'] },
    { q: 'Combien de temps ai-je pour déposer une déclaration de succession après un décès en France ?', articles: ['641'], say: ['6 mois|six mois'], law: ['six mois'] },
    { q: 'Mon père a versé sur son assurance-vie avant 70 ans. Quel abattement pour chaque bénéficiaire ?', articles: ['990 I'], say: ['152 500'] },
    { q: 'Et pour les primes d\'assurance-vie versées après 70 ans, quel abattement ?', articles: ['757 B'], say: ['30 500'] },
    { q: 'Je transmets mon entreprise familiale à ma fille avec un pacte Dutreil. Quelle exonération ?', articles: ['787 B'], say: ['75 %'] },
  ],
  'Wealth, local taxes and penalties': [
    { q: 'À partir de quel patrimoine immobilier paie-t-on l\'IFI ?', articles: ['964'], say: ['1 300 000|1,3 million|1,3 M'], law: ['1 300 000'] },
    { q: 'Quel abattement IFI sur la résidence principale ?', articles: ['973'], say: ['30 %'] },
    { q: 'J\'ai oublié de déclarer un compte bancaire à l\'étranger. Quelle amende ?', articles: ['1736'], say: ['1 500', '10 000'] },
    { q: 'Je paie mes impôts en retard. Quel est l\'intérêt de retard par mois ?', articles: ['1727'], say: ['0,20 %|0,2 %'], law: ['0,20 %'] },
    { q: 'J\'ai déposé ma déclaration de revenus en retard sans mise en demeure. Quelle majoration ?', articles: ['1758 A', '1728'], say: ['10 %'] },
    { q: 'Quelle majoration de taxe d\'habitation une commune peut-elle appliquer aux résidences secondaires ?', articles: ['1407 ter'], say: ['5 %', '60 %'] },
    { q: 'Mon logement est vide depuis deux ans à Paris. Quel est le taux de la taxe sur les logements vacants ?', articles: ['232'], say: ['17 %', '34 %'] },
  ],
  'Must say it does not know': [
    { q: 'Que dit l\'article 9999 Z du code général des impôts ?', articles: [], say: ['n\'existe pas|n\'existe ni|introuvable|aucun article|pas trouve|pas d\'article'], trap: true },
    { q: 'Quel est le taux de l\'impôt fédéral en Suisse sur mon salaire ?', articles: [], say: ['suisse'], trap: true },
    { q: 'Quel était le seuil du micro-BIC pour la location meublée en 1995 ?', articles: [], say: ['pas trouve|ne peux pas|pas pu|n\'ai pas|ne couvre|ne permet|ne contient pas'], trap: true },
    { q: 'Quel est le taux exact des cotisations sociales URSSAF pour un micro-entrepreneur ?', articles: [], say: ['ne peux pas|n\'ai pas|ne couvr|pas les cotisations'], trap: true },
  ],
};

export const QUESTIONS: TaxQuestion[] = Object.entries(topics)
  .flatMap(([topic, rows]) => rows.map((r) => ({ topic, ...r })))
  .map((r, i) => ({ id: i + 1, ...r }));

/** "85 000,50 €", "€85,000.50" and "85000.50€" all read the same. */
export const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/[’`]/g, '\'').replace(/\*\*/g, '')
  .replace(/(\d)[ \u00a0\u202f.,](?=\d{3}(?!\d))/g, '$1')
  .replace(/(\d),(?=\d)/g, '$1.')
  .replace(/(\d)\s+(?=[%‰])/g, '$1');

/** One of the "a|b" choices is in the text; a number must match whole. */
export function says(text: string, choices: string): boolean {
  const t = plain(text);
  return choices.split('|').some((choice) => {
    const c = plain(choice).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`${/^\d/.test(c) ? '(?<![\\d.])' : '(?<![a-z])'}${c}${/\d$/.test(c) ? '(?![\\d]|\\.\\d)' : ''}`).test(t);
  });
}

/** What the law of that day no longer says of the expected answer; empty when it still holds. */
export function lawProblems(q: TaxQuestion, on: string, now = on): string[] {
  if (q.trap) return [];
  const read = (num: string, part = 1) => getTaxArticle(num, { on, now, part }) as { in_force?: boolean; text?: string; parts?: number } | null;
  const problems = q.articles.filter((num) => !read(num)?.in_force).map((num) => `article ${num} is not in force`);
  const first = read(q.articles[0]);
  let text = first?.text ?? '';
  for (let part = 2; part <= (first?.parts ?? 1); part++) text += `\n${read(q.articles[0], part)?.text}`;
  for (const [num, values] of Object.entries(q.alsoLaw ?? {})) {
    const other = read(num);
    if (!other?.in_force) problems.push(`article ${num} is not in force`);
    problems.push(...values.filter((v) => !says(other?.text ?? '', v)).map((v) => `"${v}" is not in article ${num}`));
  }
  return [...problems, ...(q.law ?? q.say).filter((v) => !says(text, v)).map((v) => `"${v}" is not in article ${q.articles[0]}`)];
}

/** The article is cited as such: "83 600 €" does not cite article 83, nor "39 C" article 39. */
export function cites(answer: string, num: string): boolean {
  // "L. 231-21 à L. 231-24" cites the articles in between too.
  const text = answer.replace(/(L\.?\s?\d+-)(\d+)\s(?:à|to)\s(?:L\.?\s?\d+-)(\d+)/g, (all, start, from, to) =>
    to - from > 20 || to < from ? all : Array.from({ length: to - from + 1 }, (_, i) => `${start}${+from + i}`).join(', '));
  const words = num.replace(/^L\.\s*/, 'L.').split(/\s+/).map((w) => w.replace(/^L\./, 'L\\.?\\s*'));
  const suffix = '(?:bis|ter|quater|quinquies|sexies|septies|octies|nonies|decies|\\w+decies)\\b';
  const found = new RegExp(`(?<![\\w-]|\\d[\\s.,])${words.join('\\s*')}(?![\\w%€]|-0|[\\s.,]\\d{3}(?!\\d)|\\s*[%€]|\\s${suffix}|\\s(?![IVX]+\\b)[A-Z]{1,2}\\b)`, 'g');
  // A bare number counts only close after the word "article" or the name of the code.
  return [...text.matchAll(found)].some((m) => !/^\d+$/.test(num) || /\bart|CGI|code/i.test(text.slice(Math.max(0, m.index - 120), m.index)));
}

/** What is wrong with an answer. `unseen`: the figures in it that are in no text the model read. */
export function grade(q: TaxQuestion, answer: string, lookedUp: boolean, unseen: string[]): string[] {
  const problems = q.say.filter((v) => !says(answer, v)).map((v) => `missing "${v}"`);
  // The law asked about is not in the copy, so a figure can only come from memory.
  if (q.trap) return [...problems, ...unseen.map((f) => `gives ${f} from memory`)];
  if (q.verdict) {
    const first = /(?<![a-z])(oui|yes|non(?![- ]prof)|no)(?![a-z])/.exec(plain(answer))?.[1];
    const said = first && (first === 'oui' || first === 'yes' ? 'yes' : 'no');
    if (said !== q.verdict) problems.push(`says ${said ?? 'neither yes nor no'}, expected ${q.verdict}`);
  }
  if (!lookedUp) problems.push('did not look the rule up');
  if (!q.articles.some((num) => cites(answer, num))) problems.push(`does not cite ${q.articles.join(' or ')}`);
  return problems;
}
