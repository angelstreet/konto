/**
 * The one list of the app's pages, read by the desktop sidebar, the mobile bottom bar and "Plus" menu, and the
 * More page. Add a page here once and it shows up everywhere.
 */
import { ArrowLeftRight, BarChart3, Calculator, FileText, Shield, Wallet, type LucideIcon } from 'lucide-react';
import { PAGE_ICONS, SCOPE_ICONS } from './icons';

export interface NavLeaf {
  kind: 'leaf';
  path: string;
  icon: LucideIcon;
  labelKey: string;
  disabled?: boolean;
  /** Shown in the mobile menu only: the desktop sidebar has no entry for it. */
  mobileOnly?: boolean;
}

export interface NavSubGroup {
  kind: 'subgroup';
  labelKey: string;
  icon: LucideIcon;
  children: NavLeaf[];
}

export type NavChild = NavLeaf | NavSubGroup;

export interface NavGroup {
  labelKey: string;
  icon?: LucideIcon;
  children: NavChild[];
}

const navGroups: NavGroup[] = [
  {
    labelKey: '',
    children: [
      { kind: 'leaf', path: '/', icon: PAGE_ICONS['/'], labelKey: 'nav_dashboard' },
    ],
  },
  {
    labelKey: 'nav_group_patrimoine',
    icon: Wallet,
    children: [
      { kind: 'leaf', path: '/accounts', icon: PAGE_ICONS['/accounts'], labelKey: 'nav_accounts' },
      { kind: 'leaf', path: '/companies', icon: PAGE_ICONS['/companies'], labelKey: 'nav_companies' },
      { kind: 'leaf', path: '/assets', icon: PAGE_ICONS['/assets'], labelKey: 'nav_assets' },
      { kind: 'leaf', path: '/loans', icon: PAGE_ICONS['/loans'], labelKey: 'nav_loans' },
      { kind: 'leaf', path: '/crypto', icon: PAGE_ICONS['/crypto'], labelKey: 'nav_crypto' },
      { kind: 'leaf', path: '/actions-fonds', icon: PAGE_ICONS['/actions-fonds'], labelKey: 'nav_actions_funds' },
      { kind: 'leaf', path: '/property-roi', icon: PAGE_ICONS['/property-roi'], labelKey: 'nav_property_roi' },
    ],
  },
  {
    labelKey: 'nav_group_transactions',
    icon: ArrowLeftRight,
    children: [
      { kind: 'leaf', path: '/transactions', icon: PAGE_ICONS['/transactions'], labelKey: 'nav_transactions' },
      { kind: 'leaf', path: '/calendar', icon: PAGE_ICONS['/calendar'], labelKey: 'nav_calendar' },
      { kind: 'leaf', path: '/subscriptions', icon: PAGE_ICONS['/subscriptions'], labelKey: 'nav_subscriptions', mobileOnly: true },
    ],
  },
  {
    labelKey: 'nav_group_fiscal',
    icon: FileText,
    children: [
      { kind: 'leaf', path: '/fiscal', icon: PAGE_ICONS['/fiscal'], labelKey: 'nav_fiscal' },
    ],
  },
  {
    labelKey: 'nav_group_analyse',
    icon: BarChart3,
    children: [
      { kind: 'leaf', path: '/analyses-ia', icon: PAGE_ICONS['/analyses-ia'], labelKey: 'nav_insights' },
      {
        kind: 'subgroup',
        labelKey: 'nav_scope_perso',
        icon: SCOPE_ICONS.personal,
        children: [
          { kind: 'leaf', path: '/analyse/perso', icon: PAGE_ICONS['/analyse'], labelKey: 'nav_synthesis' },
          { kind: 'leaf', path: '/income', icon: PAGE_ICONS['/income'], labelKey: 'nav_income' },
          { kind: 'leaf', path: '/retirement', icon: PAGE_ICONS['/retirement'], labelKey: 'nav_retirement' },
          { kind: 'leaf', path: '/budget', icon: PAGE_ICONS['/budget'], labelKey: 'nav_budget' },
          { kind: 'leaf', path: '/bilan', icon: PAGE_ICONS['/bilan'], labelKey: 'nav_bilan' },
          { kind: 'leaf', path: '/trends', icon: PAGE_ICONS['/trends'], labelKey: 'nav_trends' },
          { kind: 'leaf', path: '/ranking', icon: PAGE_ICONS['/ranking'], labelKey: 'nav_ranking' },
        ],
      },
      {
        kind: 'subgroup',
        labelKey: 'nav_scope_pro',
        icon: SCOPE_ICONS.pro,
        children: [
          { kind: 'leaf', path: '/analyse/pro', icon: PAGE_ICONS['/analyse'], labelKey: 'nav_synthesis' },
          { kind: 'leaf', path: '/analysis', icon: PAGE_ICONS['/budget'], labelKey: 'nav_budget' },
          { kind: 'leaf', path: '/bilan-pro', icon: PAGE_ICONS['/bilan'], labelKey: 'nav_bilan_pro' },
          { kind: 'leaf', path: '/trends-pro', icon: PAGE_ICONS['/trends'], labelKey: 'nav_trends' },
          { kind: 'leaf', path: '/ledger', icon: PAGE_ICONS['/ledger'], labelKey: 'nav_ledger', disabled: true },
          { kind: 'leaf', path: '/vat', icon: PAGE_ICONS['/vat'], labelKey: 'nav_vat', disabled: true },
        ],
      },
    ],
  },
  {
    labelKey: 'nav_group_outils',
    icon: Calculator,
    children: [
      { kind: 'leaf', path: '/rapport-patrimoine', icon: PAGE_ICONS['/rapport-patrimoine'], labelKey: 'nav_rapport_patrimoine' },
      { kind: 'leaf', path: '/reconciliation', icon: PAGE_ICONS['/reconciliation'], labelKey: 'nav_reconciliation' },
      { kind: 'leaf', path: '/simulators', icon: PAGE_ICONS['/simulators'], labelKey: 'nav_simulators' },
      { kind: 'leaf', path: '/simulateur-immo', icon: PAGE_ICONS['/simulateur-immo'], labelKey: 'nav_simulateur_immo' },
      { kind: 'leaf', path: '/property-arbitrage', icon: PAGE_ICONS['/property-arbitrage'], labelKey: 'nav_property_arbitrage' },
      { kind: 'leaf', path: '/banking-score', icon: PAGE_ICONS['/banking-score'], labelKey: 'nav_banking_score' },
    ],
  },
];

export function allPaths(children: NavChild[]): string[] {
  const paths: string[] = [];
  for (const c of children) {
    if (c.kind === 'leaf') paths.push(c.path);
    else paths.push(...c.children.map(l => l.path));
  }
  return paths;
}

export function isActive(path: string, pathname: string) {
  if (pathname === path) return true;
  if (path === '/') return false;
  if (!pathname.startsWith(path)) return false;
  const rest = pathname.slice(path.length);
  return rest.startsWith('/') || rest.startsWith('?');
}

/** Pages pinned under the menu: the sidebar draws them in its footer, the mobile menu after the groups. */
const footerLinks: NavLeaf[] = [
  { kind: 'leaf', path: '/settings', icon: PAGE_ICONS['/settings'], labelKey: 'settings' },
  { kind: 'leaf', path: '/privacy', icon: Shield, labelKey: 'privacy_policy' },
];

/** The items of the mobile bottom bar, before its "Plus" button. The mobile menu does not repeat them. */
export const bottomBarItems = ['/', '/accounts', '/transactions'].map(path =>
  navGroups.flatMap(g => g.children).find((c): c is NavLeaf => c.kind === 'leaf' && c.path === path)!);

/** Pages outside the menu that still light up "Plus": the More page, and pages reached from inside another one. */
const otherMorePaths = ['/more', '/cashflow', '/fec-export', '/import', '/outils', '/reports'];

const isShown = (hideCrypto: boolean) => (c: NavChild) => !(hideCrypto && c.kind === 'leaf' && c.path === '/crypto');

export function sidebarGroups(hideCrypto = false): NavGroup[] {
  return navGroups.map(g => ({
    ...g,
    children: g.children.filter(isShown(hideCrypto)).filter(c => c.kind !== 'leaf' || !c.mobileOnly),
  }));
}

export type MobileEntry = NavLeaf | (NavGroup & { kind: 'group' });

/** The mobile menu, in the sidebar's order: direct links and collapsible groups. */
export function mobileMenu(hideCrypto = false): MobileEntry[] {
  const inBar = (c: NavChild) => c.kind === 'leaf' && bottomBarItems.some(i => i.path === c.path);
  const entries = navGroups.flatMap((g): MobileEntry[] => {
    const children = g.children.filter(isShown(hideCrypto)).filter(c => !inBar(c));
    if (!g.labelKey) return children.filter((c): c is NavLeaf => c.kind === 'leaf');
    // As in the sidebar, a group with a single page is a direct link.
    const [only] = g.children;
    if (g.children.length === 1 && only.kind === 'leaf') {
      return [{ ...only, icon: g.icon ?? only.icon, labelKey: g.labelKey }];
    }
    return children.length ? [{ ...g, kind: 'group', children }] : [];
  });
  return [...entries, ...footerLinks];
}

/** Whether the current page is one the "Plus" button leads to. */
export function isMorePath(pathname: string): boolean {
  const menu = mobileMenu().flatMap(e => (e.kind === 'leaf' ? [e.path] : allPaths(e.children)));
  return [...menu, ...otherMorePaths].some(p => isActive(p, pathname));
}
