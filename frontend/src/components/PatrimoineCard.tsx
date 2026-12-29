import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Car, CircleDashed, CreditCard, Gem, Bitcoin, Home, Landmark, PiggyBank, Search, TrendingUp, type LucideIcon } from 'lucide-react';
import {
  buildPatrimoineRows, sectionRows, DEFAULT_COLOR, TYPE_COLORS,
  type Side, type BuildOptions,
} from '../lib/patrimoineRows';

const TYPE_ICONS: Record<string, LucideIcon> = {
  checking: Landmark, savings: PiggyBank, investment: TrendingUp, crypto: Bitcoin, loan: CreditCard,
  real_estate: Home, vehicle: Car, valuable: Gem,
};

const SECTION_LABELS = { asset: 'patrimoine_section_assets', account: 'nav_accounts' } as const;

const NATIVE_FORMAT = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 4 });

interface Props extends BuildOptions {
  formatCurrency: (n: number, from?: string) => string;
  hideAmounts: boolean;
  /** Leave net mode: loans are only listed on their own in gross mode. */
  onShowGross: () => void;
}

/** Every holding on one line, assets and accounts in separate sections, with Actifs / Passifs tabs. */
export default function PatrimoineCard({
  accountsByType, assets, showNet, hideCrypto, formatCurrency, hideAmounts, onShowGross,
}: Props) {
  const { t } = useTranslation();
  const [selectedSide, setSelectedSide] = useState<Side>('actif');
  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState('');
  const searchButton = useRef<HTMLButtonElement>(null);

  // Passifs are always gross, so the tab shows the same amount before and after the click.
  const rowsBySide = useMemo(() => {
    const build = (side: Side, net: boolean) =>
      buildPatrimoineRows({ accountsByType, assets, showNet: net, hideCrypto }).filter(r => r.side === side && r.value > 0);
    return { actif: build('actif', showNet), passif: build('passif', false) };
  }, [accountsByType, assets, showNet, hideCrypto]);
  const hasPassif = rowsBySide.passif.length > 0;
  const side: Side = hasPassif && !showNet ? selectedSide : 'actif';
  const sections = useMemo(() => sectionRows(rowsBySide[side], search), [rowsBySide, side, search]);

  const fc = (n: number) =>
    hideAmounts ? <span className="amount-masked">{formatCurrency(n)}</span> : formatCurrency(n);

  const closeSearch = () => { setSearchOpen(false); setSearch(''); };

  const selectSide = (s: Side) => {
    setSelectedSide(s);
    closeSearch();
    if (s === 'passif' && showNet) onShowGross();
  };

  return (
    <div className="card px-4 pb-1.5 sm:px-7">
      <div className="flex items-center gap-3.5 sm:gap-6 h-11 border-b border-border">
        {(['actif', 'passif'] as Side[]).map(s => {
          const active = side === s;
          const disabled = s === 'passif' && !hasPassif;
          return (
            <button
              key={s}
              onClick={() => selectSide(s)}
              disabled={disabled}
              aria-pressed={active}
              className={`${searchOpen && !active ? 'max-sm:hidden' : ''} relative h-11 w-[104px] sm:w-52 flex-shrink-0 flex max-sm:flex-col max-sm:justify-center sm:items-center sm:gap-2 text-left text-xs sm:text-base max-sm:leading-tight font-medium whitespace-nowrap transition-colors ${
                active ? 'text-accent-400' : disabled ? 'text-muted/40 cursor-not-allowed' : 'text-muted hover:text-white'
              }`}
            >
              {t(s === 'actif' ? 'patrimoine_assets' : 'patrimoine_liabilities')}
              <span className={`num max-sm:text-[13px] ${active ? 'text-white' : ''}`}>{fc(rowsBySide[s].reduce((sum, r) => sum + r.value, 0))}</span>
              {active && <span className="absolute left-0 right-0 -bottom-px h-0.5 bg-accent-400 rounded-full" />}
            </button>
          );
        })}

        <div
          className="ml-auto flex items-center gap-1 min-w-0"
          onKeyDown={e => { if (e.key === 'Escape') { closeSearch(); searchButton.current?.focus(); } }}
        >
          {searchOpen && (
            <input
              autoFocus
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder={t('patrimoine_search')}
              aria-label={t('patrimoine_search')}
              className="w-52 min-w-0 h-8 px-3.5 text-sm bg-background border border-border rounded-full text-white placeholder:text-muted focus:outline-none focus:border-accent-500"
            />
          )}
          <button
            ref={searchButton}
            onClick={() => (searchOpen ? closeSearch() : setSearchOpen(true))}
            aria-expanded={searchOpen}
            aria-label={t('patrimoine_search')}
            title={t('patrimoine_search')}
            className="icon-btn"
          >
            <Search size={16} aria-hidden />
          </button>
        </div>
      </div>

      {sections.length === 0 && (
        <p className="text-sm text-muted text-center py-8">{t('patrimoine_empty')}</p>
      )}

      {sections.map(({ kind, rows: list, total: subtotal }) => (
        <section key={kind} className="border-b border-border last:border-0 pb-1 last:pb-0">
          {/* Loans are the whole Passifs tab, so they need no heading. */}
          {kind !== 'loan' && (
            <h3 className="flex justify-between pt-2.5 pb-0.5 text-[13px] font-semibold text-muted">
              {t(SECTION_LABELS[kind])}
              {list.length > 1 && <span className="num font-medium">{fc(subtotal)}</span>}
            </h3>
          )}
          {list.map(r => {
            const Icon = TYPE_ICONS[r.typeKey] || CircleDashed;
            const showGain = kind !== 'loan' && !!r.gain;
            return (
              <div key={r.id} className="flex items-center gap-2.5 sm:gap-3.5 h-8 text-sm border-b border-white/5 last:border-0">
                <span className="icon-tile w-[22px] h-[22px]" style={{ color: TYPE_COLORS[r.typeKey] || DEFAULT_COLOR }}>
                  <Icon size={12} strokeWidth={1.6} aria-hidden />
                </span>
                <span className="truncate font-medium flex-1 min-w-0" title={r.name}>
                  {r.name}
                  {r.subtitle && <span className="max-sm:hidden ml-2 text-[13px] font-normal text-muted">{r.subtitle}</span>}
                  {r.nativeValue != null && (
                    <span className="num max-sm:hidden ml-2 text-[13px] font-normal text-muted">
                      {hideAmounts ? '••••' : NATIVE_FORMAT.format(r.nativeValue)} {r.nativeCurrency}
                    </span>
                  )}
                </span>
                {showGain && (
                  <span className={`max-sm:hidden text-[13px] whitespace-nowrap ${r.gain! > 0 ? 'text-green-400' : 'text-red-400'}`}>
                    <span className="num">{r.gain! > 0 && '+'}{fc(r.gain!)}</span> {t('patrimoine_since_purchase')}
                  </span>
                )}
                <span className="num text-right font-medium text-[15px] sm:min-w-[104px]">{fc(r.value)}</span>
              </div>
            );
          })}
        </section>
      ))}
    </div>
  );
}
