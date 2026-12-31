import { useState, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import AccountButton from './AccountButton';
import KontoMark from './KontoMark';
import VersionRow from './VersionRow';
import { PAGE_ICONS, SCOPE_ICONS } from '../lib/icons';
import { isSandbox } from '../sandbox';
import { usePreferences } from '../PreferencesContext';

const clerkEnabled = !!import.meta.env.VITE_CLERK_PUBLISHABLE_KEY;
import {
  ArrowLeftRight, Calculator, BarChart3, Settings, LogOut, ChevronLeft, ChevronRight, ChevronDown, LucideIcon,
  Lock, Shield, FileText, Wallet,
} from 'lucide-react';

/* ── Navigation data structure ──────────────────────────────────────── */

interface NavLeaf {
  kind: 'leaf';
  path: string;
  icon: LucideIcon;
  labelKey: string;
  disabled?: boolean;
}

interface NavSubGroup {
  kind: 'subgroup';
  labelKey: string;
  icon: LucideIcon;
  children: NavLeaf[];
}

type NavChild = NavLeaf | NavSubGroup;

interface NavGroup {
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

/* ── Helpers ─────────────────────────────────────────────────────────── */

function allPaths(children: NavChild[]): string[] {
  const paths: string[] = [];
  for (const c of children) {
    if (c.kind === 'leaf') paths.push(c.path);
    else paths.push(...c.children.map(l => l.path));
  }
  return paths;
}

function isActive(path: string, pathname: string) {
  if (pathname === path) return true;
  if (path === '/') return false;
  if (!pathname.startsWith(path)) return false;
  const rest = pathname.slice(path.length);
  return rest.startsWith('/') || rest.startsWith('?');
}

function childContainsActive(children: NavChild[], pathname: string): boolean {
  return allPaths(children).some(p => isActive(p, pathname));
}

/* ── Component ───────────────────────────────────────────────────────── */

interface Props {
  onLogout: () => void;
}

export default function Sidebar({ onLogout }: Props) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const { prefs } = usePreferences();
  const hideCrypto = !!prefs?.hide_crypto;
  const sandbox = isSandbox();
  const [collapsed, setCollapsed] = useState(() => {
    const stored = localStorage.getItem('konto_sidebar_collapsed');
    return stored === null ? false : stored === 'true';
  });

  // Track open group (lvl1) — accordion: only one at a time
  const [openGroup, setOpenGroup] = useState<number | null>(() => {
    let active: number | null = null;
    navGroups.forEach((g, gi) => {
      if (!g.labelKey) return;
      if (childContainsActive(g.children, pathname)) active = gi;
    });
    return active;
  });

  const [openSubGroups, setOpenSubGroups] = useState<Set<string>>(() => {
    const active = new Set<string>();
    navGroups.forEach((g, gi) => {
      g.children.forEach((c, ci) => {
        if (c.kind === 'subgroup' && childContainsActive(c.children, pathname)) {
          active.add(`${gi}-${ci}`);
        }
      });
    });
    return active;
  });

  // Auto-open group/subgroups when navigating — only the active one
  useEffect(() => {
    let nextOpen: number | null = null;
    const activeSubGroups = new Set<string>();
    navGroups.forEach((g, gi) => {
      if (g.labelKey && childContainsActive(g.children, pathname)) {
        nextOpen = gi;
      }
      g.children.forEach((c, ci) => {
        if (c.kind === 'subgroup' && childContainsActive(c.children, pathname)) {
          activeSubGroups.add(`${gi}-${ci}`);
        }
      });
    });

    setOpenSubGroups(activeSubGroups);

    setOpenGroup(nextOpen);
  }, [pathname]);

  const toggleGroup = (gi: number) => {
    setOpenGroup(prev => prev === gi ? null : gi);
    // Only one subgroup is open at a time, so the menu fits without scrolling.
    const firstSubGroup = navGroups[gi].children.findIndex(c => c.kind === 'subgroup');
    if (firstSubGroup >= 0) {
      setOpenSubGroups(prev => [...prev].some(k => k.startsWith(`${gi}-`)) ? prev : new Set([`${gi}-${firstSubGroup}`]));
    }
  };

  const toggleSubGroup = (key: string) => {
    setOpenSubGroups(prev => {
      const next = new Set<string>();
      if (!prev.has(key)) next.add(key);
      return next;
    });
  };

  useEffect(() => {
    localStorage.setItem('konto_sidebar_collapsed', String(collapsed));
    window.dispatchEvent(new CustomEvent('sidebar-toggle', { detail: { collapsed } }));
  }, [collapsed]);

  /* ── Render a leaf nav item ──────────────────────────────────────── */
  const renderLeaf = (item: NavLeaf, indent: number = 0) => {
    const active = isActive(item.path, pathname);
    const pl = collapsed ? 'px-0 justify-center' : indent === 2 ? 'pl-5 pr-3' : 'px-3';
    return (
      <button
        key={item.path}
        onClick={() => !item.disabled && navigate(item.path)}
        disabled={item.disabled}
        title={collapsed ? t(item.labelKey) : undefined}
        className={`w-full flex items-center gap-3.5 rounded-xl text-sm transition-colors ${indent === 0 && !collapsed ? 'h-11 short:h-9 font-medium' : 'h-9 short:h-8'} ${pl} ${
          item.disabled
            ? 'text-muted/30 cursor-not-allowed'
            : active
            ? 'bg-gradient-to-r from-white/[0.12] to-white/[0.04] text-accent-400'
            : `${indent === 0 ? 'text-white/80' : 'text-muted'} hover:text-white hover:bg-white/5`
        }`}
      >
        {(indent === 0 || collapsed) && <item.icon size={20} className="flex-shrink-0" />}
        {!collapsed && (
          <span className="flex-1 text-left truncate">{t(item.labelKey)}</span>
        )}
        {!collapsed && item.disabled && <Lock size={12} className="text-muted/30" />}
      </button>
    );
  };

  /* ── Render a subgroup (lvl2) ────────────────────────────────────── */
  const renderSubGroup = (sg: NavSubGroup, gi: number, ci: number) => {
    const key = `${gi}-${ci}`;
    const hasActive = childContainsActive(sg.children, pathname);
    const isOpen = openSubGroups.has(key);

    if (collapsed) {
      // In collapsed mode, show only subgroup entry (no deep items).
      // Clicking it expands sidebar and opens this subgroup.
      return (
        <button
          key={key}
          onClick={() => {
            setCollapsed(false);
            setOpenGroup(gi);
            setOpenSubGroups(new Set([key]));
          }}
          title={t(sg.labelKey)}
          className={`w-full flex items-center justify-center min-h-[40px] rounded-lg transition-colors ${
            hasActive ? 'bg-accent-500/10 text-accent-400' : 'text-muted hover:text-white hover:bg-surface-hover'
          }`}
        >
          <sg.icon size={18} />
        </button>
      );
    }

    return (
      <div key={key}>
        <button
          onClick={() => toggleSubGroup(key)}
          aria-expanded={isOpen}
          className={`w-full flex items-center gap-2.5 rounded-xl text-sm font-medium transition-colors h-9 short:h-8 px-3 ${
            hasActive ? 'text-accent-400/80' : 'text-muted hover:text-white hover:bg-surface-hover'
          }`}
        >
          <sg.icon size={16} />
          <span className="flex-1 text-left truncate">{t(sg.labelKey)}</span>
          <ChevronDown
            size={14}
            className={`transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`}
          />
        </button>
        {isOpen && (
          <div className="space-y-0.5">
            {sg.children.map(leaf => renderLeaf(leaf, 2))}
          </div>
        )}
      </div>
    );
  };

  return (
    <aside
      className={`fixed left-0 top-0 bottom-0 flex flex-col transition-all duration-200 z-50 ${
        collapsed ? 'w-16' : 'w-60'
      }`}
    >
      {/* Logo + collapse toggle */}
      <div className="pl-5 pr-3 pt-4 pb-3 flex items-center justify-between min-h-[56px]">
        {!collapsed && (
          <div className="flex items-center gap-2 min-w-0">
            <KontoMark className="w-[22px] h-[22px] flex-shrink-0" />
            <h1 className="wordmark text-lg truncate">Konto</h1>
            {sandbox && (
              <span className="ml-1 rounded-full border border-amber-400/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-300 whitespace-nowrap">
                Demo
              </span>
            )}
          </div>
        )}
        <button
          onClick={() => setCollapsed(!collapsed)}
          className="p-1.5 rounded-md text-muted hover:text-white hover:bg-surface-hover transition-colors"
          title={collapsed ? 'Expand' : 'Collapse'}
        >
          {collapsed ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}
        </button>
      </div>

      {/* Navigation */}
      <nav className={`flex-1 px-2 py-3 short:py-2 space-y-1 short:space-y-0 scrollbar-none menu-fade ${collapsed ? 'overflow-hidden' : 'overflow-y-auto'}`}>
        {navGroups.map(g => hideCrypto ? { ...g, children: g.children.filter(c => c.kind !== 'leaf' || c.path !== '/crypto') } : g).map((group, gi) => {
          const isOpen = openGroup === gi;
          const hasActiveItem = childContainsActive(group.children, pathname);

          // A group with a single page is a direct link: opening it first would cost a useless click.
          const [only] = group.children;
          if (group.labelKey && group.children.length === 1 && only.kind === 'leaf') {
            return (
              <div key={gi}>
                {collapsed && <div className="border-t border-border/50 mx-2 my-1" />}
                {renderLeaf({ ...only, icon: group.icon ?? only.icon, labelKey: group.labelKey }, 0)}
              </div>
            );
          }

          return (
            <div key={gi}>
              {/* Group header */}
              {group.labelKey && !collapsed && (
                <button
                  onClick={() => toggleGroup(gi)}
                  aria-expanded={isOpen}
                  className={`w-full flex items-center gap-3.5 px-3 h-11 short:h-9 rounded-xl text-sm font-medium transition-colors hover:bg-white/5 ${
                    hasActiveItem ? 'text-accent-400' : 'text-white/80 hover:text-white'
                  }`}
                >
                  {group.icon && <group.icon size={20} className="flex-shrink-0" />}
                  <span className="flex-1 text-left truncate">{t(group.labelKey)}</span>
                  <ChevronDown
                    size={16}
                    className={`text-muted transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`}
                  />
                </button>
              )}
              {group.labelKey && collapsed && (
                <div className="border-t border-border/50 mx-2 my-1" />
              )}

              {/* Group children */}
              {(!group.labelKey || isOpen || collapsed) && (
                <div className={group.labelKey && !collapsed ? 'ml-[21px] pl-3 mb-1 border-l border-border' : 'space-y-0.5'}>
                  {group.children.map((child, ci) =>
                    child.kind === 'leaf'
                      ? renderLeaf(child, group.labelKey ? 1 : 0)
                      : renderSubGroup(child, gi, ci)
                  )}
                </div>
              )}
            </div>
          );
        })}
      </nav>

      {/* Settings + Logout / Clerk UserButton */}
      <div className="px-2 py-3 short:py-1 space-y-0.5 short:space-y-0">
        {clerkEnabled && <AccountButton collapsed={collapsed} />}
        <button
          onClick={() => navigate('/settings')}
          title={collapsed ? t('settings') : undefined}
          className={`w-full flex items-center gap-3.5 rounded-xl text-sm font-medium transition-colors ${
            collapsed ? 'justify-center px-0 py-2.5' : 'px-3 py-2.5 short:py-1.5'
          } ${
            pathname === '/settings'
              ? 'bg-accent-500/10 text-accent-400'
              : 'text-muted hover:text-white hover:bg-surface-hover'
          }`}
        >
          <Settings size={20} />
          {!collapsed && <span>{t('settings')}</span>}
        </button>
        {!clerkEnabled && (
          <button
            onClick={onLogout}
            title={collapsed ? t('logout') : undefined}
            className={`w-full flex items-center gap-3.5 rounded-xl text-sm font-medium text-muted hover:text-red-400 hover:bg-surface-hover transition-colors ${
              collapsed ? 'justify-center px-0 py-2.5' : 'px-3 py-2.5 short:py-1.5'
            }`}
          >
            <LogOut size={20} />
            {!collapsed && <span>{t('logout')}</span>}
          </button>
        )}
        <button
          onClick={() => navigate('/privacy')}
          title={collapsed ? t('privacy_policy') : undefined}
          className={`w-full flex items-center gap-3.5 rounded-xl text-sm font-medium transition-colors ${
            collapsed ? 'justify-center px-0 py-2.5' : 'px-3 py-2.5 short:py-1.5'
          } ${
            pathname === '/privacy'
              ? 'bg-accent-500/10 text-accent-400'
              : 'text-muted/50 hover:text-muted hover:bg-surface-hover'
          }`}
        >
          <Shield size={16} />
          {!collapsed && <span className="text-xs">{t('privacy')}</span>}
        </button>
        <VersionRow collapsed={collapsed} className={`rounded-xl ${collapsed ? 'py-2.5' : 'px-3 py-2.5 short:py-1.5'}`} />
      </div>
    </aside>
  );
}
