// The assistant in demo mode: prepared answers whose figures come from the demo data, so they match the other pages.

import en from '../i18n/en.json';
import fr from '../i18n/fr.json';
import { CATEGORY_KEYS } from '../categoryI18n';
import { isoDate } from './data';
import { demoTotals, euroBalance, routeDemoRequest } from './routes';

type Event = Record<string, unknown>;

const ENGLISH = /\b(the|what|which|how|much|many|my|is|are|do|did|show|update|change|worth|spend|spent|tax|taxes|subscriptions?|hello)\b/i;

const total = (rows: any[], value: (row: any) => number) => rows.reduce((sum, row) => sum + value(row), 0);

/** The events the server would stream for this question. */
export function answerDemoQuestion(question: string, data: any, now = new Date()): Event[] {
  const english = ENGLISH.test(question);
  const say = (french: string, inEnglish: string) => (english ? inEnglish : french);
  const labels: Record<string, string> = english ? en : fr;
  const locale = english ? 'en' : 'fr';
  const euros = (n: number) => new Intl.NumberFormat(locale, { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(n);
  const category = (name: string) => labels[CATEGORY_KEYS[name]] ?? name;
  const get = (route: string, query = '') => routeDemoRequest(route, query, 'GET', {}, undefined, data, now);
  const reply = (tool: string, lines: string[], suggestion?: Event): Event[] => [
    { type: 'tool', name: tool }, { type: 'text', text: lines.join('\n') },
    ...(suggestion ? [{ type: 'suggestion', suggestion }] : []), { type: 'done' },
  ];

  if (/\b(met|mets|mettre|mettez|modifi\w*|chang\w*|update)\b/i.test(question)) {
    const asset = data.assets.find((a: any) => a.estimated_value && a.estimated_value !== a.current_value);
    if (asset) {
      const date = isoDate(now);
      return reply('suggest_asset_update', [say(
        `J'ai préparé une nouvelle valeur pour **${asset.name}**. Vérifiez le montant, puis enregistrez.`,
        `I prepared a new value for **${asset.name}**. Check the amount, then save it.`,
      )], {
        id: `demo-${asset.id}-${Date.now()}`, kind: 'asset_update', asset_id: asset.id, asset_name: asset.name,
        changes: { current_value: asset.estimated_value, current_value_date: date },
        before: { current_value: asset.current_value, current_value_date: asset.current_value_date ?? null },
        reason: say("Ce montant est l'estimation du bien affichée dans Konto.", 'This amount is the property estimate shown in Konto.'),
      });
    }
  }

  if (/patrimoine|net worth|fortune/i.test(question)) {
    const { accounts, assets } = demoTotals(data, new URLSearchParams());
    const loans = total(accounts.filter((a: any) => a.type === 'loan'), euroBalance);
    const money = total(accounts.filter((a: any) => a.type !== 'loan'), euroBalance);
    const goods = total(assets, a => a.current_value || 0);
    return reply('get_net_worth', [
      say(`Votre patrimoine net est de **${euros(money + goods + loans)}**.`, `Your net worth is **${euros(money + goods + loans)}**.`), '',
      `- ${say('Comptes, placements et crypto', 'Accounts, investments and crypto')} : ${euros(money)}`,
      `- ${say('Immobilier et autres biens', 'Property and other assets')} : ${euros(goods)}`,
      `- ${say('Emprunts', 'Loans')} : ${euros(loans)}`,
    ].map(line => (english ? line.replace(' : ', ': ') : line)));
  }

  if (/dépens|depens|spen[dt]/i.test(question)) {
    const from = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const to = new Date(now.getFullYear(), now.getMonth(), 0);
    const budget = get('/budget/cashflow', `from=${isoDate(from)}&to=${isoDate(to)}`);
    const top = Object.entries<any>(budget.byCategory).filter(([, c]) => c.expense > 0).sort((a, b) => b[1].expense - a[1].expense).slice(0, 3);
    const month = from.toLocaleDateString(locale, { month: 'long', year: 'numeric' });
    return reply('get_spending', [
      say(`Vos dépenses de ${month}, personnelles et professionnelles : **${euros(budget.totalExpense)}**. Les plus importantes :`,
        `You spent **${euros(budget.totalExpense)}** in ${month}, personal and business together. The largest categories:`), '',
      ...top.map(([name, c]) => `- ${category(name)}${english ? '' : ' '}: ${euros(c.expense)}`),
    ]);
  }

  if (/abonnement|récurrent|subscription|recurring/i.test(question)) {
    const recurring = get('/recurring');
    return reply('list_recurring', [say(
      `Vous avez **${recurring.count}** paiements récurrents, soit **${euros(Math.abs(recurring.total_monthly))}** par mois.`,
      `You have **${recurring.count}** recurring payments, **${euros(Math.abs(recurring.total_monthly))}** a month in total.`,
    )]);
  }

  if (/impôt|impot|fiscal|\btax/i.test(question)) {
    const year = get('/fiscal').fiscalData[0];
    if (year) {
      return reply('get_tax', [say(
        `Pour les revenus de ${year.year}, votre impôt est de **${euros(year.total_imposition)}**, soit un taux moyen de ${year.taux_moyen.toLocaleString(locale)} %.`,
        `For ${year.year} income, your tax is **${euros(year.total_imposition)}**, an average rate of ${year.taux_moyen.toLocaleString(locale)}%.`,
      )]);
    }
  }

  return [{ type: 'text', text: say(
    'En mode démo, je réponds sur le patrimoine net, les dépenses du mois dernier, les abonnements, les impôts et la valeur des biens.',
    'In demo mode I can answer about net worth, spending last month, subscriptions, taxes and the value of assets.',
  ) }, { type: 'done' }];
}
