import { useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { usePreferences } from '../PreferencesContext';
import { LucideIcon, ChevronDown, Lock } from 'lucide-react';
import { PAGE_ICONS, SCOPE_ICONS } from '../lib/icons';

interface MenuItem {
  path: string;
  icon: LucideIcon;
  labelKey: string;
  disabled?: boolean;
}

interface MenuSubGroup {
  labelKey: string;
  icon: LucideIcon;
  items: MenuItem[];
}

interface MenuGroup {
  labelKey: string;
  items?: MenuItem[];
  subGroups?: MenuSubGroup[];
}

const menuGroups: MenuGroup[] = [
  {
    labelKey: 'nav_group_analyse',
    items: [
      { path: '/analyses-ia', icon: PAGE_ICONS['/analyses-ia'], labelKey: 'nav_insights' },
    ],
    subGroups: [
      {
        labelKey: 'nav_scope_perso',
        icon: SCOPE_ICONS.personal,
        items: [
          { path: '/income', icon: PAGE_ICONS['/income'], labelKey: 'nav_income' },
          { path: '/retirement', icon: PAGE_ICONS['/retirement'], labelKey: 'nav_retirement' },
          { path: '/budget', icon: PAGE_ICONS['/budget'], labelKey: 'nav_budget' },
          { path: '/trends', icon: PAGE_ICONS['/trends'], labelKey: 'nav_trends' },
          { path: '/ranking', icon: PAGE_ICONS['/ranking'], labelKey: 'nav_ranking' },
          { path: '/bilan', icon: PAGE_ICONS['/bilan'], labelKey: 'nav_bilan' },
        ],
      },
      {
        labelKey: 'nav_scope_pro',
        icon: SCOPE_ICONS.pro,
        items: [
          { path: '/reports', icon: PAGE_ICONS['/rapport-patrimoine'], labelKey: 'nav_reports' },
          { path: '/analysis', icon: PAGE_ICONS['/budget'], labelKey: 'nav_budget' },
          { path: '/bilan-pro', icon: PAGE_ICONS['/bilan'], labelKey: 'nav_bilan_pro' },
          { path: '/trends-pro', icon: PAGE_ICONS['/trends'], labelKey: 'nav_trends' },
          { path: '/ledger', icon: PAGE_ICONS['/ledger'], labelKey: 'nav_ledger', disabled: true },
          { path: '/vat', icon: PAGE_ICONS['/vat'], labelKey: 'nav_vat', disabled: true },
        ],
      },
    ],
  },
  {
    labelKey: 'nav_group_patrimoine',
    items: [
      { path: '/assets', icon: PAGE_ICONS['/assets'], labelKey: 'nav_assets' },
      { path: '/loans', icon: PAGE_ICONS['/loans'], labelKey: 'nav_loans' },
      { path: '/crypto', icon: PAGE_ICONS['/crypto'], labelKey: 'nav_crypto' },
      { path: '/actions-fonds', icon: PAGE_ICONS['/actions-fonds'], labelKey: 'nav_actions_funds' },
      { path: '/property-roi', icon: PAGE_ICONS['/property-roi'], labelKey: 'nav_property_roi' },
    ],
  },
  {
    labelKey: 'nav_group_transactions',
    items: [
      { path: '/calendar', icon: PAGE_ICONS['/calendar'], labelKey: 'nav_calendar' },
    ],
  },
  {
    labelKey: 'nav_group_outils',
    items: [
      { path: '/import', icon: PAGE_ICONS['/import'], labelKey: 'nav_import', disabled: true },
      { path: '/reconciliation', icon: PAGE_ICONS['/reconciliation'], labelKey: 'nav_reconciliation' },
      { path: '/simulators', icon: PAGE_ICONS['/simulators'], labelKey: 'nav_simulators' },
      { path: '/simulateur-immo', icon: PAGE_ICONS['/simulateur-immo'], labelKey: 'nav_simulateur_immo' },
      { path: '/property-arbitrage', icon: PAGE_ICONS['/property-arbitrage'], labelKey: 'nav_property_arbitrage' },
      { path: '/banking-score', icon: PAGE_ICONS['/banking-score'], labelKey: 'nav_banking_score' },
    ],
  },
  {
    labelKey: '',
    items: [
      { path: '/settings', icon: PAGE_ICONS['/settings'], labelKey: 'settings' },
    ],
  },
];

export default function More() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { t } = useTranslation();
  const { prefs } = usePreferences();
  const hideCrypto = !!prefs?.hide_crypto;
  const [openSubs, setOpenSubs] = useState<Set<string>>(() => {
    // Auto-open subgroups containing active path
    const active = new Set<string>();
    menuGroups.forEach((g, gi) => {
      g.subGroups?.forEach((sg, si) => {
        if (sg.items.some(i => pathname === i.path)) {
          active.add(`${gi}-${si}`);
        }
      });
    });
    return active;
  });

  const toggleSub = (key: string) => {
    setOpenSubs(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const renderItem = ({ path, icon: Icon, labelKey, disabled }: MenuItem) => {
    const active = pathname === path;
    return (
      <button
        key={path}
        onClick={() => !disabled && navigate(path)}
        disabled={disabled}
        className={`w-full flex items-center gap-3 px-4 py-3.5 text-left transition-colors ${
          disabled
            ? 'text-muted/30 cursor-not-allowed'
            : active
            ? 'text-accent-400 hover:bg-surface-hover'
            : 'text-white hover:bg-surface-hover'
        }`}
      >
        <Icon size={20} className={disabled ? 'text-muted/30' : active ? 'text-accent-400' : 'text-muted'} />
        <span className="text-sm font-medium flex-1">{t(labelKey)}</span>
        {disabled && <Lock size={12} className="text-muted/30" />}
      </button>
    );
  };

  return (
    <div>
      <div className="flex items-center justify-between gap-2 mb-2 h-10">
        <h1 className="text-xl font-semibold whitespace-nowrap">{t('more') || 'Plus'}</h1>
      </div>
      <div className="space-y-4">
        {menuGroups.map((group, gi) => (
          <div key={gi}>
            {group.labelKey && (
              <h2 className="text-[10px] font-semibold uppercase tracking-wider text-muted/50 px-1 mb-1.5">
                {t(group.labelKey)}
              </h2>
            )}

            {/* Flat items */}
            {group.items && (
              <div className="bg-surface rounded-xl border border-border divide-y divide-border">
                {group.items.filter((item: any) => !hideCrypto || item.path !== '/crypto').map(renderItem)}
              </div>
            )}

            {/* Nested subgroups */}
            {group.subGroups && (
              <div className={group.items ? 'space-y-2 mt-2' : 'space-y-2'}>
                {group.subGroups.map((sg, si) => {
                  const key = `${gi}-${si}`;
                  const isOpen = openSubs.has(key);
                  const hasActive = sg.items.some(i => pathname === i.path);
                  return (
                    <div key={key} className="bg-surface rounded-xl border border-border overflow-hidden">
                      <button
                        onClick={() => toggleSub(key)}
                        className={`w-full flex items-center gap-3 px-4 py-3.5 text-left transition-colors ${
                          hasActive ? 'text-accent-400' : 'text-white hover:bg-surface-hover'
                        }`}
                      >
                        <sg.icon size={20} className={hasActive ? 'text-accent-400' : 'text-muted'} />
                        <span className="text-sm font-medium flex-1">{t(sg.labelKey)}</span>
                        <ChevronDown
                          size={14}
                          className={`text-muted transition-transform duration-200 ${isOpen ? '' : '-rotate-90'}`}
                        />
                      </button>
                      {isOpen && (
                        <div className="divide-y divide-border border-t border-border">
                          {sg.items.map(item => (
                            <button
                              key={item.path}
                              onClick={() => !item.disabled && navigate(item.path)}
                              disabled={item.disabled}
                              className={`w-full flex items-center gap-3 pl-8 pr-4 py-3 text-left transition-colors ${
                                item.disabled
                                  ? 'text-muted/30 cursor-not-allowed'
                                  : pathname === item.path
                                  ? 'text-accent-400 hover:bg-surface-hover'
                                  : 'text-white hover:bg-surface-hover'
                              }`}
                            >
                              <item.icon size={18} className={item.disabled ? 'text-muted/30' : pathname === item.path ? 'text-accent-400' : 'text-muted'} />
                              <span className="text-sm font-medium flex-1">{t(item.labelKey)}</span>
                              {item.disabled && <Lock size={12} className="text-muted/30" />}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
