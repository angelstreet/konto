import { createContext, useContext, useState, type ReactNode } from 'react';
import { ChevronDown, type LucideIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import IconTile from '../IconTile';
import { useAmountVisibility } from '../../AmountVisibilityContext';
import { formatAmount, formatCurrencyAmount } from '../../lib/money';

/** Blurs a figure or a personal detail while amounts are hidden. */
export function Private({ children }: { children: ReactNode }) {
  const { hideAmounts } = useAmountVisibility();
  return hideAmounts ? <span className="amount-masked" aria-hidden="true">{children}</span> : <>{children}</>;
}

export function useFormats() {
  const { i18n } = useTranslation();
  const locale = i18n.language?.startsWith('fr') ? 'fr-FR' : 'en-GB';
  const cents = (n: number) => ({ minimumFractionDigits: Number.isInteger(n) ? 0 : 2 });
  const utc = (iso: string) => new Date(`${iso}T00:00:00Z`);
  return {
    chf: (n: number) => <Private>{formatCurrencyAmount(n, 'CHF', cents(n), locale)}</Private>,
    number: (n: number) => <Private>{formatAmount(n, cents(n), locale)}</Private>,
    plain: (n: number) => formatAmount(n, {}, locale),
    percent: (n: number) => new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 3 }).format(n / 100),
    date: (iso: string) => new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(utc(iso)),
    month: (iso: string) => new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(utc(iso)),
  };
}

export function Card({ icon, title, aside, children }: { icon: LucideIcon; title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="bg-surface rounded-xl border border-border p-4 sm:p-5 min-w-0">
      <div className="flex items-center justify-between gap-2 mb-3">
        <h2 className="text-base font-semibold flex items-center gap-2 min-w-0"><IconTile icon={icon} small />{title}</h2>
        {aside && <span className="text-[13px] text-muted whitespace-nowrap">{aside}</span>}
      </div>
      {children}
    </section>
  );
}

/** A label and its value. Renders nothing when the document does not give the value. */
export function Line({ label, value }: { label: string; value: ReactNode }) {
  if (value === null || value === undefined) return null;
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5 text-sm">
      <span className="text-muted">{label}</span>
      <strong className="font-semibold tabular-nums text-right break-words">{value}</strong>
    </div>
  );
}

const Group = createContext<{ open: string | null; toggle: (id: string) => void }>({ open: null, toggle: () => {} });

/** Sections that open one at a time. */
export function Sections({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState<string | null>(null);
  return <Group.Provider value={{ open, toggle: id => setOpen(open === id ? null : id) }}>{children}</Group.Provider>;
}

export function Section({ id, icon, title, value, children }: { id: string; icon: LucideIcon; title: string; value?: ReactNode; children: ReactNode }) {
  const group = useContext(Group);
  const open = group.open === id;
  return (
    <div className="border-t border-border">
      <h3>
        <button
          type="button" id={`retirement-${id}`} aria-expanded={open} aria-controls={`retirement-${id}-body`} onClick={() => group.toggle(id)}
          className="w-full min-h-[52px] px-4 sm:px-5 flex items-center gap-3 text-left hover:bg-surface-hover transition-colors"
        >
          <IconTile icon={icon} small />
          <span className="text-sm font-semibold whitespace-nowrap">{title}</span>
          <span className="ml-auto text-sm tabular-nums text-muted truncate">{value}</span>
          <ChevronDown size={18} className={`text-muted flex-shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />
        </button>
      </h3>
      {open && <div id={`retirement-${id}-body`} role="region" aria-labelledby={`retirement-${id}`} className="px-4 sm:px-5 pb-4 pt-1">{children}</div>}
    </div>
  );
}

export interface GridRow { group?: string; cells?: ReactNode[]; strong?: boolean }

export function Grid({ label, head, rows }: { label: string; head: string[]; rows: GridRow[] }) {
  const side = (i: number) => (i ? 'text-right' : 'text-left');
  return (
    <table aria-label={label} className="w-full text-xs sm:text-sm tabular-nums">
      <thead>
        <tr className="border-b border-border text-muted">
          {head.map((h, i) => h
            ? <th key={i} scope="col" className={`py-2 px-1 font-semibold ${side(i)}`}>{h}</th>
            : <td key={i} />)}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, r) => row.group
          ? <tr key={r}><th scope="colgroup" colSpan={head.length} className="pt-3 pb-1 px-1 text-left font-semibold text-accent-400">{row.group}</th></tr>
          : (
            <tr key={r} className={`border-b border-border/60 ${row.strong ? 'font-semibold' : ''}`}>
              {row.cells!.map((cell, i) => <td key={i} className={`py-2 px-1 ${side(i)}`}>{cell}</td>)}
            </tr>
          ))}
      </tbody>
    </table>
  );
}

export function Notes({ items }: { items: ReactNode[] }) {
  return <ul className="mt-3 space-y-1 text-[13px] text-muted">{items.filter(Boolean).map((item, i) => <li key={i}>{item}</li>)}</ul>;
}
