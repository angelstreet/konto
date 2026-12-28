import { ReactNode, useEffect } from 'react';
import BottomNav from './BottomNav';
import Sidebar from './Sidebar';
import { isSandbox, disableSandbox } from '../sandbox';

interface Props {
  children: ReactNode;
  onLogout: () => void;
}

export default function Layout({ children, onLogout }: Props) {
  useEffect(() => {
    const theme = localStorage.getItem('konto_theme') || 'gold';
    document.documentElement.setAttribute('data-theme', theme);
  }, []);

  const sandbox = isSandbox();

  const handleLogout = () => {
    if (sandbox) disableSandbox();
    onLogout();
  };

  return (
    // Menu and page sit together in a centred frame; wide screens show dark bands on both sides.
    <div className="app-frame md:flex min-h-screen max-w-[90rem] mx-auto">
      <div className="hidden md:block flex-shrink-0">
        <Sidebar onLogout={handleLogout} />
      </div>

      <main className="flex-1 min-w-0 overflow-x-clip pb-24 md:pb-0 px-4 md:px-8 pt-3">{children}</main>

      <div className="md:hidden">
        <BottomNav />
      </div>
    </div>
  );
}
