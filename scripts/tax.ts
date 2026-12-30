/**
 * French tax rules from the command line, with the same code as Konto's assistant.
 *
 *   npm run -s tax -- search "location meublée amortissement"
 *   npm run -s tax -- article "39 C" [part]
 *   npm run -s tax -- guidance "location meublée"
 *   npm run -s tax -- guidance BOI-BIC-CHAMP-40-20 [part]
 */
import { getTaxArticle, searchTaxCode } from '../backend/src/tax/taxCode';
import { getGuidance, searchGuidance } from '../backend/src/tax/guidance';

const [command, value, part] = process.argv.slice(2);
const page = Number(part) || 1;
const result = !value ? undefined
  : command === 'search' ? searchTaxCode(value)
  : command === 'article' ? getTaxArticle(value, { part: page })
  : command === 'guidance' ? (value.startsWith('BOI-') ? await getGuidance(value, page) : await searchGuidance(value))
  : undefined;

if (result === undefined) {
  console.error('Usage: npm run -s tax -- search|article|guidance "<words, article number or BOI reference>" [part]');
  process.exit(2);
}
if (result === null) {
  console.error('Not found.');
  process.exit(1);
}
console.log(JSON.stringify(result, null, 2));
