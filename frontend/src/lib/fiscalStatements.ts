interface Pair { current: number; previous: number }
interface Statement {
  accounts: unknown[];
  keyFigures: Record<string, Pair> | null;
  checks: { name: string; ok: boolean }[];
  tax: { forms: string[] } | null;
}

const passes = (s: Statement) => s.checks.length > 0 && s.checks.every(c => c.ok);
const rank = (s: Statement) => (s.accounts.length > 0 ? 2 : 0) + (passes(s) ? 1 : 0);
const figureCount = (s: Statement) => Object.keys(s.keyFigures ?? {}).length;

/**
 * One view of a year whose figures are spread over several files: the balance
 * sheet and the income statement can be separate. The file with account lines
 * leads, then the one whose totals add up; the others only bring the figures it
 * lacks. Tax returns come last: they are read when nothing else has the figure.
 */
export function joinStatements<T extends Statement>(statements: T[], taxReturns: T[] = []): T | null {
  const best = (list: T[]) => [...list].sort((a, b) => rank(b) - rank(a) || figureCount(b) - figureCount(a));
  const ordered = [...best(statements), ...best(taxReturns)];
  if (ordered.length === 0) return null;
  // An unreadable file does not hide a readable one.
  const lead = ordered.find(s => figureCount(s) > 0) ?? ordered[0];
  const figures: Record<string, Pair> = { ...lead.keyFigures };
  const checks = [...lead.checks];
  for (const other of ordered) {
    const missing = Object.entries(other.keyFigures ?? {}).filter(([key]) => !figures[key]);
    if (missing.length === 0) continue;
    Object.assign(figures, Object.fromEntries(missing));
    checks.push(...other.checks);
  }
  const tax = [lead, ...ordered].find(s => s.tax && s.tax.forms.length > 0)?.tax ?? lead.tax;
  return { ...lead, keyFigures: Object.keys(figures).length > 0 ? figures : null, checks, tax };
}
