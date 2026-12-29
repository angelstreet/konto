interface Ceasable {
  ceased_at?: string | null;
}

/** Active companies first, ceased ones last; otherwise the order is kept. */
export function activeFirst<T extends Ceasable>(companies: T[]): T[] {
  return [...companies.filter(c => !c.ceased_at), ...companies.filter(c => c.ceased_at)];
}

/** Name for a dropdown; a ceased company is marked with its year. */
export function companyOptionLabel(c: Ceasable & { name: string }): string {
  return c.ceased_at ? `${c.name} († ${c.ceased_at.slice(0, 4)})` : c.name;
}

/** YYYY-MM-DD shown as DD/MM/YYYY, without any timezone shift. */
export function formatCeasedDate(date: string): string {
  return date.split('-').reverse().join('/');
}

/** Today in the user's own timezone, as YYYY-MM-DD. */
export function todayIso(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/**
 * The tax page has no combined view: it shows personal taxes or one company.
 * `picked` is the choice made on that page; it wins over the global scope while it is valid.
 */
export function fiscalScope(
  scope: 'all' | 'personal' | 'pro' | number,
  companies: (Ceasable & { id: number })[],
  picked: string | null = null,
): 'personal' | number {
  if (companies.length === 0) return 'personal';
  if (picked === 'personal') return 'personal';
  const company = companies.find(c => String(c.id) === picked);
  if (company) return company.id;
  if (typeof scope === 'number') return scope;
  return scope === 'pro' ? activeFirst(companies)[0].id : 'personal';
}
