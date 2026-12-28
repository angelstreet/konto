import { BASE_PATH } from '../config';
import { useState, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { UserButton } from '@clerk/clerk-react';
import { isSandbox } from '../sandbox';
import { usePreferences } from '../PreferencesContext';

const clerkEnabled = !!import.meta.env.VITE_CLERK_PUBLISHABLE_KEY;
import {
  LayoutDashboard,
  Landmark,
  Building2,
  Home,
  ArrowLeftRight,
  BookOpen,
  Receipt,
  Calculator,
  BarChart3,
  Banknote,
  FileSpreadsheet,
  FileBarChart,
  GitCompareArrows,
  Settings,
  LogOut,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  LucideIcon,
  Lock,
  Shield,
  User,
  Briefcase,
  TrendingUp,
  Trophy,
  Bitcoin,
  FileText,
  Scale,
  Wallet,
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
      { kind: 'leaf', path: '/', icon: LayoutDashboard, labelKey: 'nav_dashboard' },
    ],
  },
  {
    labelKey: 'nav_group_patrimoine',
    icon: Wallet,
    children: [
      { kind: 'leaf', path: '/accounts', icon: Landmark, labelKey: 'nav_accounts' },
      { kind: 'leaf', path: '/companies', icon: Building2, labelKey: 'nav_companies' },
      { kind: 'leaf', path: '/assets', icon: Home, labelKey: 'nav_assets' },
      { kind: 'leaf', path: '/loans', icon: Banknote, labelKey: 'nav_loans' },
      { kind: 'leaf', path: '/crypto', icon: Bitcoin, labelKey: 'nav_crypto' },
      { kind: 'leaf', path: '/actions-fonds', icon: TrendingUp, labelKey: 'nav_actions_funds' },
      { kind: 'leaf', path: '/property-roi', icon: TrendingUp, labelKey: 'nav_property_roi' },
    ],
  },
  {
    labelKey: 'nav_group_transactions',
    icon: ArrowLeftRight,
    children: [
      { kind: 'leaf', path: '/transactions', icon: ArrowLeftRight, labelKey: 'nav_transactions' },
    ],
  },
  {
    labelKey: 'nav_group_fiscal',
    icon: FileText,
    children: [
      { kind: 'leaf', path: '/fiscal', icon: FileText, labelKey: 'nav_fiscal' },
    ],
  },
  {
    labelKey: 'nav_group_analyse',
    icon: BarChart3,
    children: [
      {
        kind: 'subgroup',
        labelKey: 'nav_scope_perso',
        icon: User,
        children: [
          { kind: 'leaf', path: '/analyse/perso', icon: LayoutDashboard, labelKey: 'nav_synthesis' },
          { kind: 'leaf', path: '/income', icon: Banknote, labelKey: 'nav_income' },
          { kind: 'leaf', path: '/budget', icon: BarChart3, labelKey: 'nav_budget' },
          { kind: 'leaf', path: '/bilan', icon: FileBarChart, labelKey: 'nav_bilan' },
          { kind: 'leaf', path: '/trends', icon: TrendingUp, labelKey: 'nav_trends' },
          { kind: 'leaf', path: '/ranking', icon: Trophy, labelKey: 'nav_ranking' },
        ],
      },
      {
        kind: 'subgroup',
        labelKey: 'nav_scope_pro',
        icon: Briefcase,
        children: [
          { kind: 'leaf', path: '/analyse/pro', icon: LayoutDashboard, labelKey: 'nav_synthesis' },
          { kind: 'leaf', path: '/analysis', icon: BarChart3, labelKey: 'nav_budget' },
          { kind: 'leaf', path: '/bilan-pro', icon: FileBarChart, labelKey: 'nav_bilan_pro' },
          { kind: 'leaf', path: '/trends-pro', icon: TrendingUp, labelKey: 'nav_trends' },
          { kind: 'leaf', path: '/ledger', icon: BookOpen, labelKey: 'nav_ledger', disabled: true },
          { kind: 'leaf', path: '/vat', icon: Receipt, labelKey: 'nav_vat', disabled: true },
        ],
      },
    ],
  },
  {
    labelKey: 'nav_group_outils',
    icon: Calculator,
    children: [
      { kind: 'leaf', path: '/rapport-patrimoine', icon: FileSpreadsheet, labelKey: 'nav_rapport_patrimoine' },
      { kind: 'leaf', path: '/reconciliation', icon: GitCompareArrows, labelKey: 'nav_reconciliation' },
      { kind: 'leaf', path: '/simulators', icon: Calculator, labelKey: 'nav_simulators' },
      { kind: 'leaf', path: '/simulateur-immo', icon: Building2, labelKey: 'nav_simulateur_immo' },
      { kind: 'leaf', path: '/property-arbitrage', icon: Scale, labelKey: 'nav_property_arbitrage' },
      { kind: 'leaf', path: '/banking-score', icon: Landmark, labelKey: 'nav_banking_score' },
    ],
  },
];

const defaultExpandedGroupIndex = navGroups.findIndex(group => group.labelKey === 'nav_group_patrimoine');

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
    if (active !== null) return active;
    return defaultExpandedGroupIndex >= 0 ? defaultExpandedGroupIndex : null;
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

    if (nextOpen !== null) {
      setOpenGroup(nextOpen);
    } else if (pathname === '/' && defaultExpandedGroupIndex >= 0) {
      setOpenGroup(defaultExpandedGroupIndex);
    }
  }, [pathname]);

  const toggleGroup = (gi: number) => {
    setOpenGroup(prev => prev === gi ? null : gi);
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
        className={`w-full flex items-center gap-3.5 rounded-xl text-sm transition-colors ${indent === 0 && !collapsed ? 'h-11 font-medium' : 'h-9'} ${pl} ${
          item.disabled
            ? 'text-muted/30 cursor-not-allowed'
            : active
            ? 'bg-gradient-to-r from-white/[0.12] to-white/[0.04] text-accent-400'
            : `${indent === 0 ? 'text-white/80' : 'text-muted'} hover:text-white hover:bg-white/5`
        }`}
      >
        {(indent === 0 || collapsed) && <item.icon size={20} strokeWidth={1.6} className="flex-shrink-0" />}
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
    // Analyse subgroups (Perso/Pro) are always expanded — no collapse toggle
    const parentGroup = navGroups[gi];
    const alwaysOpen = parentGroup.labelKey === 'nav_group_analyse';
    const isOpen = alwaysOpen || openSubGroups.has(key);

    if (collapsed) {
      // In collapsed mode, show only subgroup entry (no deep items).
      // Clicking it expands sidebar and opens this subgroup.
      return (
        <button
          key={key}
          onClick={() => {
            setCollapsed(false);
            setOpenGroup(gi);
            setOpenSubGroups(prev => {
              const next = new Set(prev);
              next.add(key);
              return next;
            });
          }}
          title={t(sg.labelKey)}
          className={`w-full flex items-center justify-center min-h-[40px] rounded-lg transition-colors ${
            hasActive ? 'bg-accent-500/10 text-accent-400' : 'text-muted hover:text-white hover:bg-surface-hover'
          }`}
        >
          <sg.icon size={18} strokeWidth={hasActive ? 2 : 1.6} />
        </button>
      );
    }

    return (
      <div key={key}>
        <div
          onClick={alwaysOpen ? undefined : () => toggleSubGroup(key)}
          className={`w-full flex items-center gap-2.5 rounded-xl text-sm font-medium transition-colors h-9 px-3 ${
            alwaysOpen ? 'cursor-default' : 'cursor-pointer'
          } ${
            hasActive ? 'text-accent-400/80' : 'text-muted/70 hover:text-white hover:bg-surface-hover'
          }`}
        >
          <sg.icon size={16} strokeWidth={hasActive ? 2 : 1.5} />
          <span className="flex-1 text-left truncate">{t(sg.labelKey)}</span>
          {!alwaysOpen && (
            <ChevronDown
              size={12}
              className={`transition-transform duration-200 ${isOpen ? '' : '-rotate-90'}`}
            />
          )}
        </div>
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
            <img
              src={`${BASE_PATH}/konto-logo.jpg`}
              alt="Konto logo"
              className="w-[26px] h-[26px] rounded-[7px] object-cover flex-shrink-0"
            />
            <h1 className="num text-xl font-semibold text-accent-400 truncate">Konto</h1>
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
      <nav className={`flex-1 px-2 py-3 space-y-1 scrollbar-thin ${collapsed ? 'overflow-hidden' : 'overflow-y-auto'}`}>
        {navGroups.map(g => hideCrypto ? { ...g, children: g.children.filter(c => c.kind !== 'leaf' || c.path !== '/crypto') } : g).map((group, gi) => {
          const isOpen = openGroup === gi;
          const hasActiveItem = childContainsActive(group.children, pathname);

          return (
            <div key={gi}>
              {/* Group header */}
              {group.labelKey && !collapsed && (
                <button
                  onClick={() => toggleGroup(gi)}
                  aria-expanded={isOpen}
                  className={`w-full flex items-center gap-3.5 px-3 h-11 rounded-xl text-sm font-medium transition-colors hover:bg-white/5 ${
                    hasActiveItem ? 'text-accent-400' : 'text-white/80 hover:text-white'
                  }`}
                >
                  {group.icon && <group.icon size={20} strokeWidth={1.6} className="flex-shrink-0" />}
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
      <div className="px-2 py-3 space-y-0.5">
        {clerkEnabled && (
          <div className={`flex items-center ${collapsed ? 'justify-center py-2' : 'px-2.5 py-2 gap-2.5'}`}>
            <UserButton
              afterSignOutUrl="/konto/"
              appearance={{
                elements: {
                  avatarBox: 'w-7 h-7',
                },
              }}
            />
            {!collapsed && <span className="text-sm text-muted">Account</span>}
          </div>
        )}
        <button
          onClick={() => navigate('/settings')}
          title={collapsed ? t('settings') : undefined}
          className={`w-full flex items-center gap-3.5 rounded-xl text-sm font-medium transition-colors ${
            collapsed ? 'justify-center px-0 py-2.5' : 'px-3 py-2.5'
          } ${
            pathname === '/settings'
              ? 'bg-accent-500/10 text-accent-400'
              : 'text-muted hover:text-white hover:bg-surface-hover'
          }`}
        >
          <Settings size={20} strokeWidth={pathname === '/settings' ? 2.5 : 1.5} />
          {!collapsed && <span>{t('settings')}</span>}
        </button>
        {!clerkEnabled && (
          <button
            onClick={onLogout}
            title={collapsed ? t('logout') : undefined}
            className={`w-full flex items-center gap-3.5 rounded-xl text-sm font-medium text-muted hover:text-red-400 hover:bg-surface-hover transition-colors ${
              collapsed ? 'justify-center px-0 py-2.5' : 'px-3 py-2.5'
            }`}
          >
            <LogOut size={20} strokeWidth={1.5} />
            {!collapsed && <span>{t('logout')}</span>}
          </button>
        )}
        <button
          onClick={() => navigate('/privacy')}
          title={collapsed ? 'Privacy Policy' : undefined}
          className={`w-full flex items-center gap-3.5 rounded-xl text-sm font-medium transition-colors ${
            collapsed ? 'justify-center px-0 py-2.5' : 'px-3 py-2.5'
          } ${
            pathname === '/privacy'
              ? 'bg-accent-500/10 text-accent-400'
              : 'text-muted/50 hover:text-muted hover:bg-surface-hover'
          }`}
        >
          <Shield size={16} strokeWidth={1.5} />
          {!collapsed && <span className="text-xs">Privacy</span>}
        </button>
      </div>
    </aside>
  );
}
