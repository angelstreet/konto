import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Download, Github, Menu } from 'lucide-react';
import { useState, useEffect } from 'react';
import { bottomBarItems, isMorePath } from '../lib/nav';
import { checkForUpdate, useUpdateStatus } from '../lib/appVersion';
import { APK_URL, REPO_URL } from './GitHubLink';
import VersionRow from './VersionRow';
import MobileMenu from './MobileMenu';

// Mobile: 4 items max with hamburger for more
const mobileItems = [
  ...bottomBarItems,
  { path: 'more', icon: Menu, labelKey: 'more', isHamburger: true },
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

  const handleItemClick = (path: string) => {
    if (path === 'more') {
      setShowDrawer(true);
      void checkForUpdate();
    } else {
      navigate(path);
    }
  };

  const isActive = (path: string) => (path === 'more' ? isMorePath(pathname) : pathname === path);

  return (
    <>
      <nav className="fixed bottom-0 left-0 right-0 bg-surface border-t border-border pb-[env(safe-area-inset-bottom)] z-50">
        <div className="flex justify-around max-w-lg mx-auto">
          {mobileItems.map(({ path, icon: Icon, labelKey }) => {
            const isHamburger = path === 'more';
            const active = isActive(path);
            return (
              <button
                key={path}
                onClick={() => handleItemClick(path)}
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
                <span className="mt-1">{t(labelKey)}</span>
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
          {/* Top and bottom are both fixed, so opening a section only moves what is below it. */}
          <div
            role="dialog"
            aria-label={t('more')}
            className="absolute left-2 right-2 top-[calc(env(safe-area-inset-top)+min(4rem,8dvh))] bottom-[calc(4.5rem+env(safe-area-inset-bottom))] flex flex-col bg-surface border border-border rounded-lg shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain [overflow-anchor:none] p-2">
              {/* Closing a section shortens the list: keeping the height seen at the tap stops the browser from scrolling back up. */}
              <div
                onClickCapture={(e) => {
                  const list = e.currentTarget;
                  const scroller = list.parentElement!;
                  list.style.minHeight = `${scroller.scrollTop + scroller.clientHeight - 16}px`;
                }}
              >
                <MobileMenu onNavigate={() => setShowDrawer(false)} />
              </div>
            </div>
            <div className="grid shrink-0 grid-cols-1 border-t border-border px-2 py-1 [@media(max-height:480px)]:grid-cols-2">
              <a
                href={REPO_URL}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => setShowDrawer(false)}
                className="flex items-center gap-2 min-h-[44px] px-4 text-sm rounded hover:bg-white/10 text-muted"
              >
                <Github size={16} aria-hidden />
                {t('github')}
              </a>
              {/* A plain anchor, left in place on tap: closing the menu would remove it before the download starts. */}
              <a
                href={APK_URL}
                download="konto.apk"
                className="flex items-center gap-2 min-h-[44px] px-4 text-sm rounded hover:bg-white/10 text-muted"
              >
                <Download size={16} aria-hidden />
                {t('android_app')}
              </a>
              <VersionRow className="col-span-full min-h-[44px] rounded px-4 py-1" />
            </div>
          </div>
        </div>
      )}
    </>
  );
}
