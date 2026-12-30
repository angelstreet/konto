// Copied from the law repo by its "npm run export". Do not edit here: the next copy replaces it.
/** The law lookup as tools for an AI assistant inside an app. `npm run export` copies this file into the app. */
import { accounts, getArticle, search, textsOf } from './law.js';
import { TEXTS, type Country, type Domain } from './texts.js';

export interface LawTool { name: string; description: string; properties: Record<string, unknown>; required: string[] }
export interface LawScope { topics: Domain[]; countries: Country[] }

const ABOUT: Record<Domain, string> = {
  labour: 'labour (employment, pay, leave, dismissal, social contributions, cleaners at home and cleaning companies)',
  accounting: 'accounting (accounts, invoices, year-end, keeping records)',
  housing: 'housing (leases, deposits, short lets, tourist tax, co-ownership, property managers, eviction)',
};
const DATE = { type: 'string', description: 'Day to look the law up for, YYYY-MM-DD. Today by default.' };

export function lawTools({ topics, countries }: LawScope): LawTool[] {
  const country = countries.length > 1 ? { country: { type: 'string', enum: countries, description: 'fr by default' } } : {};
  return [
    {
      name: 'search_law',
      description: `Search ${countries.includes('ch') ? 'French and Swiss' : 'French'} law, in the official text. Topics: ${topics.map((t) => ABOUT[t]).join('; ')}. Returns the articles to read first on common questions, then the best matches with an excerpt. An excerpt is not enough to answer: read the article with get_law_article.`,
      properties: {
        topic: { type: 'string', enum: topics }, query: { type: 'string', description: 'Legal terms in French, such as "dépôt de garantie meublé". Never a name or other personal detail.' }, ...country, date: DATE,
      },
      required: ['topic', 'query'],
    },
    {
      name: 'get_law_article',
      description: 'The full text of one article found with search_law, with its date and a link. Long articles come in parts.',
      properties: {
        text: { type: 'string', description: 'The "text" value from search_law, such as "loi-89-462"' }, article: { type: 'string', description: 'Article number, such as "22" or "L1234-1". For an annex, the "id" from search_law.' },
        date: DATE, part: { type: 'integer', description: 'Part to read, 1 by default' },
      },
      required: ['text', 'article'],
    },
    ...(topics.includes('accounting') && countries.includes('fr') ? [{
      name: 'search_chart_of_accounts',
      description: 'Accounts of the French chart of accounts (plan comptable général), by number or by words.',
      properties: { query: { type: 'string', description: 'Account number such as "615", or words in French such as "intérêts emprunts"' } },
      required: ['query'],
    }] : []),
  ];
}

/** For the assistant's instructions. */
export const LAW_PROMPT = 'For a question about the law covered by search_law, look the rule up instead of answering from memory: search, then read the article, then answer. When the question is about another day, pass that date. Name the law and the article. Never present an article with in_force false as the current rule, and pass on any warning about the age of the copy. When a collective agreement, a contract, a town or a canton can change the answer, say so. If you did not find the rule, or the copy does not have it, say that instead of guessing. You are not a lawyer: for a dispute, a dismissal or an eviction, advise the user to check with a professional.';

const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v);

/** Null when the tool is not one of these. `error` is a message for the model. */
export function runLawTool({ topics, countries }: LawScope, name: string, input: Record<string, unknown>): { result: unknown } | { error: string } | null {
  if (!['search_law', 'get_law_article', 'search_chart_of_accounts'].includes(name)) return null;
  const word = (key: string) => (typeof input[key] === 'string' ? (input[key] as string).trim().slice(0, 200) : '');
  if (input.date != null && !isDate(input.date)) return { error: 'date must be a real date, YYYY-MM-DD.' };
  const on = (input.date ?? undefined) as string | undefined;
  if (name === 'get_law_article') {
    const text = word('text');
    const article = word('article');
    if (!article) return { error: 'article is required.' };
    if (!TEXTS.some((t) => t.key === text && countries.includes(t.country))) return { error: `text must be one of: ${[...new Set(countries.flatMap((c) => topics.flatMap((d) => textsOf(d, c).map((t) => t.key))))].join(', ')}.` };
    const result = getArticle(article, { text, on, part: Number.isInteger(input.part) ? input.part as number : 1 });
    return result ? { result } : { error: 'This copy does not have this article. It can still exist: some laws are only partly in the copy. Use search_law, or tell the user it could not be checked.' };
  }
  const query = word('query');
  if (!query) return { error: 'query is required.' };
  if (name === 'search_chart_of_accounts') return { result: accounts(query, { on }) };
  const topic = input.topic as Domain;
  if (!topics.includes(topic)) return { error: `topic must be one of: ${topics.join(', ')}.` };
  const country = (input.country ?? countries[0]) as Country;
  if (!countries.includes(country)) return { error: `country must be one of: ${countries.join(', ')}.` };
  return { result: search(topic, query, { country, on }) };
}
