import { ReactNode, useState, useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import BottomNav from './BottomNav';
import Sidebar from './Sidebar';
import { isSandbox, disableSandbox } from '../sandbox';

interface Props {
  children: ReactNode;
  onLogout: () => void;
}

export default function Layout({ children, onLogout }: Props) {
  const { pathname } = useLocation();
  const [collapsed, setCollapsed] = useState(
    () => {
      const stored = localStorage.getItem('konto_sidebar_collapsed');
      return stored === null ? false : stored === 'true';
    }
  );

  useEffect(() => {
    const theme = localStorage.getItem('konto_theme') || 'gold';
    document.documentElement.setAttribute('data-theme', theme);
  }, []);

  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      setCollapsed(detail.collapsed);
    };
    window.addEventListener('sidebar-toggle', handler);
    return () => window.removeEventListener('sidebar-toggle', handler);
  }, []);

  const sandbox = isSandbox();

  const handleLogout = () => {
    if (sandbox) disableSandbox();
    onLogout();
  };

  return (
    <div className="min-h-screen">
      <div className="hidden md:block">
        <Sidebar onLogout={handleLogout} />
      </div>

      <main
        className={`min-w-0 overflow-x-clip pb-24 md:pb-0 px-4 md:px-8 pt-3 transition-all duration-200 ${
          collapsed ? 'md:ml-16' : 'md:ml-60'
        }`}
      >
        {/* Centered beside the sidebar; Synthèse uses the full width for its chart */}
        <div className={`mx-auto ${pathname === '/' ? 'max-w-[100rem]' : 'max-w-[68rem]'}`}>{children}</div>
      </main>

      <div className="md:hidden">
        <BottomNav />
      </div>
    </div>
  );
}
