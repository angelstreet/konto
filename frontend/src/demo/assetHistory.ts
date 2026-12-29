// Daily value of the demo's crypto wallets or investment accounts: what was held that day, at that day's price.

import { CRYPTO_EUR, DemoTx, isoDate, round2 } from './data';
import { accountsIn } from './routes';

/** Yearly growth, then the size of the slow and fast swings. The curve always ends on today's price. */
const MARKET: Record<string, [number, number, number]> = {
  BTC: [0.28, 0.09, 0.02], ETH: [-0.1, 0.13, 0.025], SOL: [0.2, 0.15, 0.03], EUR: [0.09, 0.016, 0.004],
};

/** Price some days ago, as a share of today's. */
function priceRatio(symbol: string, daysAgo: number): number {
  const [growth, slow, fast] = MARKET[symbol] ?? MARKET.EUR;
  const phase = symbol.charCodeAt(0) / 10;
  const swing = (size: number, period: number) => size * (Math.sin(daysAgo / period + phase) - Math.sin(phase));
  return Math.exp((-growth * daysAgo) / 365 + swing(slow, 23) + swing(fast, 5.3));
}

const isIncome = (t: DemoTx) => /^(DIVIDENDE|INTERETS)/.test(t.label);

export function demoAssetHistory(data: any, params: URLSearchParams, days: number, now = new Date()) {
  const crypto = params.get('asset_class') === 'crypto';
  const holdings = accountsIn(data, params)
    .filter((a: any) => a.type === 'investment' && !a.hidden && (a.subtype === 'crypto') === crypto)
    .map((a: any) => ({
      balance: Number(a.balance || 0), symbol: crypto ? a.currency : 'EUR', price: crypto ? CRYPTO_EUR[a.currency] ?? 0 : 1,
      // Coins bought or sold, or money paid in. A trade inside an account does not change what it holds.
      flows: (data.transactions as DemoTx[]).filter(t => t.bank_account_id === a.id && (crypto || (t.amount > 0 && !isIncome(t)))),
    }));
  const history = Array.from({ length: days + 1 }, (_, i) => {
    const daysAgo = days - i;
    const date = isoDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo));
    const value = holdings.reduce((total, h) => {
      const since = h.flows.reduce((sum, t) => (t.date > date ? sum + t.amount : sum), 0);
      return total + Math.max(0, h.balance - since) * h.price * priceRatio(h.symbol, daysAgo);
    }, 0);
    return { date, value: round2(value) };
  });
  return { history: holdings.length ? history : [], baselineDate: holdings.length ? history[0].date : null };
}
