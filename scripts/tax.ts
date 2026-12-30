/**
 * French tax rules from the command line, with the same code as Konto's assistant.
 *
 *   npm run -s tax -- search "location meublée amortissement"
 *   npm run -s tax -- article "39 C" [part]
 *   npm run -s tax -- search "franchise TVA" --on 2027-01-01   (also for article)
 *   npm run -s tax -- guidance "location meublée"
 *   npm run -s tax -- guidance BOI-BIC-CHAMP-40-20 [part]
 */
import { getTaxArticle, searchTaxCode } from '../backend/src/tax/taxCode';
import { getGuidance, searchGuidance } from '../backend/src/tax/guidance';

const args = process.argv.slice(2);
const at = args.indexOf('--on');
const on = at < 0 ? undefined : args.splice(at, 2)[1] ?? '';
if (on !== undefined && (!/^\d{4}-\d{2}-\d{2}$/.test(on) || Number.isNaN(Date.parse(on)))) {
  console.error('--on needs a date, YYYY-MM-DD');
  process.exit(2);
}
const [command, value, part] = args;
const page = Number(part) || 1;
const result = !value ? undefined
  : command === 'search' ? searchTaxCode(value, { on })
  : command === 'article' ? getTaxArticle(value, { part: page, on })
  : command === 'guidance' ? (value.startsWith('BOI-') ? await getGuidance(value, page) : await searchGuidance(value))
  : undefined;

if (result === undefined) {
  console.error('Usage: npm run -s tax -- search|article|guidance "<words, article number or BOI reference>" [part] [--on YYYY-MM-DD]');
  process.exit(2);
}
if (result === null) {
  console.error('Not found.');
  process.exit(1);
}
console.log(JSON.stringify(result, null, 2));
