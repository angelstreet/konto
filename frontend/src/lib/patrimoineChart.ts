export type ChartPoint = { date: string; value: number };

/**
 * Ends the curve on the live total shown on the page: today's snapshot is taken
 * once, so it may be older than the balances.
 */
export function withLivePoint(history: ChartPoint[], total: number, today: string): ChartPoint[] {
  return [...history.filter(p => p.date < today), { date: today, value: total }];
}

/** Round axis bounds and ticks around the values, instead of starting at zero. */
export function niceAxis(values: number[], intervals = 4): number[] {
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || Math.max(Math.abs(max) * 0.05, 1);
  const raw = span / intervals;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map(m => m * pow).find(s => s >= raw * 0.999) as number;
  const lo = Math.floor(min / step - 0.25);
  const hi = Math.max(Math.ceil(max / step), lo + 1);
  return Array.from({ length: hi - lo + 1 }, (_, i) => (lo + i) * step);
}

export function axisLabel(v: number, ticks: number[]): string {
  const top = Math.max(...ticks.map(Math.abs));
  const [unit, suffix] = top >= 1e6 ? [1e6, ' M'] : top >= 1e4 ? [1e3, ' k'] : [1, ''];
  // As many decimals as the step needs, so that no two ticks read the same.
  const step = (ticks[1] - ticks[0]) / unit;
  let digits = 0;
  while (digits < 6 && Math.abs(step * 10 ** digits - Math.round(step * 10 ** digits)) > 1e-6) digits++;
  return (v / unit).toLocaleString('fr-FR', { minimumFractionDigits: digits, maximumFractionDigits: digits }) + suffix;
}

/** Label of an automatic axis: 450, 1,5k, 12k. Rounding to thousands showed small amounts as "0k". */
export function compactTick(v: number): string {
  if (Math.abs(v) < 1000) return String(Math.round(v));
  return `${(v / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })}k`;
}
