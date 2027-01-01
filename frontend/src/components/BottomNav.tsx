import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Download, Github, Menu } from 'lucide-react';
import { useState, useEffect } from 'react';
import { PAGE_ICONS } from '../lib/icons';
import { checkForUpdate, useUpdateStatus } from '../lib/appVersion';
import { APK_URL, REPO_URL } from './GitHubLink';
import VersionRow from './VersionRow';

// Mobile: 4 items max with hamburger for more
const mobileItems = [
  { path: '/', icon: PAGE_ICONS['/'], labelKey: 'nav_dashboard' },
  { path: '/accounts', icon: PAGE_ICONS['/accounts'], labelKey: 'nav_accounts' },
  { path: '/transactions', icon: PAGE_ICONS['/transactions'], labelKey: 'nav_transactions' },
  { path: 'more', icon: Menu, labelKey: 'more', isHamburger: true },
];

const morePaths = ['/more', '/calendar', '/analyses-ia', '/income', '/retirement', '/assets', '/loans', '/budget', '/analysis', '/cashflow', '/bilan', '/bilan-pro', '/reports', '/ledger', '/vat', '/fec-export', '/reconciliation', '/simulators', '/simulateur-immo', '/import', '/outils', '/settings', '/ranking', '/fiscal', '/crypto', '/actions-fonds', '/property-roi', '/property-arbitrage', '/banking-score', '/subscriptions', '/trends', '/rapport-patrimoine', '/privacy'];

const moreLinks = [
  { path: '/analyses-ia', labelKey: 'nav_insights' },
  { path: '/accounts', labelKey: 'accounts' },
  { path: '/transactions', labelKey: 'transactions' },
  { path: '/loans', labelKey: 'nav_loans' },
  { path: '/assets', labelKey: 'nav_assets' },
  { path: '/actions-fonds', labelKey: 'nav_actions_funds' },
  { path: '/crypto', labelKey: 'nav_crypto' },
  { path: '/settings', labelKey: 'settings' },
  { path: '/fiscal', labelKey: 'nav_fiscal' },
  { path: '/banking-score', labelKey: 'nav_banking_score' },
  { path: '/subscriptions', labelKey: 'nav_subscriptions' },
  { path: '/privacy', labelKey: 'privacy_policy' },
];

export default function BottomNav() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const [showDrawer, setShowDrawer] = useState(false);
  const updateAvailable = useUpdateStatus() === 'available';

  // Lock body scroll when drawer is open
  useEffect(() => {
    if (showDrawer) {
      document.body.style.overflow = 'hidden';
      document.body.style.position = 'fixed';
      document.body.style.inset = '0';
    } else {
      document.body.style.overflow = '';
      document.body.style.position = '';
      document.body.style.inset = '';
    }
    return () => {
      document.body.style.overflow = '';
      document.body.style.position = '';
      document.body.style.inset = '';
    };
  }, [showDrawer]);

  const items = mobileItems;

  const handleItemClick = (item: typeof items[0]) => {
    if (item.isHamburger) {
      setShowDrawer(true);
      void checkForUpdate();
    } else {
      navigate(item.path);
    }
  };

  const isActive = (path: string) => {
    if (path === '/more' || path === 'more') {
      return morePaths.includes(pathname) || pathname.startsWith('/loans/');
    }
    return pathname === path;
  };

  return (
    <>
      <nav className="fixed bottom-0 left-0 right-0 bg-surface border-t border-border pb-[env(safe-area-inset-bottom)] z-50">
        <div className="flex justify-around max-w-lg mx-auto">
          {items.map(({ path, icon: Icon, labelKey, isHamburger }) => {
            const active = isActive(path);
            return (
              <button
                key={path}
                onClick={() => handleItemClick({ path, icon: Icon, labelKey, isHamburger })}
                className={`flex flex-col items-center py-3 px-2 text-xs transition-colors min-h-[56px] justify-center flex-1 ${
                  active ? 'text-accent-400' : 'text-muted hover:text-white'
                }`}
              >
                <span className="relative">
                  <Icon size={20} />
                  {isHamburger && updateAvailable && (
                    <span role="status" aria-label={t('app_update_available')} className="absolute -right-1.5 -top-1 h-2 w-2 rounded-full bg-accent-400" />
                  )}
                </span>
                <span className="mt-1">{isHamburger ? t('more') : t(labelKey)}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Drawer overlay */}
      {showDrawer && (
        <div 
          className="fixed inset-0 bg-black/50 z-50"
          onClick={() => setShowDrawer(false)}
        >
          <div 
            className="absolute bottom-[calc(4.25rem+env(safe-area-inset-bottom))] left-2 right-2 bg-surface border border-border rounded-lg shadow-xl p-1 max-h-[calc(100dvh-5rem-env(safe-area-inset-bottom))] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            {moreLinks.map(({ path, labelKey }) => (
              <button
                key={path}
                onClick={() => {
                  navigate(path);
                  setShowDrawer(false);
                }}
                className={`w-full text-left px-3 py-2 text-sm rounded hover:bg-white/10 ${
                  pathname === path ? 'text-accent-400' : 'text-muted'
                }`}
              >
                {t(labelKey)}
              </button>
            ))}
            <a
              href={REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => setShowDrawer(false)}
              className="flex items-center gap-2 w-full px-3 py-2 text-sm rounded hover:bg-white/10 text-muted border-t border-border"
            >
              <Github size={16} aria-hidden />
              {t('github')}
            </a>
            {/* A plain anchor, left in place on tap: closing the menu would remove it before the download starts. */}
            <a
              href={APK_URL}
              download="konto.apk"
              className="flex items-center gap-2 w-full px-3 py-2 text-sm rounded hover:bg-white/10 text-muted"
            >
              <Download size={16} aria-hidden />
              {t('android_app')}
            </a>
            <VersionRow className="rounded px-3 py-2" />
          </div>
        </div>
      )}
    </>
  );
}
