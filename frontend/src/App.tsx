import { PlayCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { useUser, useClerk as useClerkHook, SignIn } from '@clerk/clerk-react';
import { dark } from '@clerk/themes';
import { enableSandbox, isSandbox, disableSandbox } from './sandbox';
import Layout from './components/Layout';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import Accounts from './pages/Accounts';
import Transactions from './pages/Transactions';
import Company from './pages/Company';
import Settings from './pages/Settings';
import Assets from './pages/Assets';
import ComingSoon from './pages/ComingSoon';
import CreditSimulator from './pages/CreditSimulator';
import PatrimoineSimulator from './pages/PatrimoineSimulator';
import Report from './pages/Report';
import Income from './pages/Income';
import Retirement from './pages/Retirement';
import Analytics from './pages/Analytics';
import Invoices from './pages/Invoices';
import Bilan from './pages/Bilan';
import BilanPro from './pages/BilanPro';
import More from './pages/More';
import Outils from './pages/Outils';
import Onboarding from './pages/Onboarding';
import Trends from './pages/Trends';
import PropertyROI from './pages/PropertyROI';
import PropertyArbitrage from './pages/PropertyArbitrage';
import Profile from './pages/Profile';
import Import from './pages/Import';
import { FilterProvider } from './FilterContext';
import { PreferencesProvider, usePreferences } from './PreferencesContext';
import { AmountVisibilityProvider } from './AmountVisibilityContext';
import { LogoutProvider } from './LogoutContext';
import { HomeIntro, HomeInfo } from './components/HomeInfo';
import KontoMark from './components/KontoMark';
import { AssistantProvider } from './AssistantContext';
import AssistantChat, { OpenAssistant } from './components/assistant/AssistantChat';
import Insights from './pages/Insights';
import CookieConsent from './components/CookieConsent';
import Privacy from './pages/Privacy';
import Ranking from './pages/Ranking';
import BankingScore from './pages/BankingScore';
import Crypto from './pages/Crypto';
import ActionsFunds from './pages/ActionsFunds';
import Subscriptions from './pages/Subscriptions';
import AnalysisSynthesis from './pages/AnalysisSynthesis';
import LoansDashboard from './pages/LoansDashboard';
import LoanDetail from './pages/LoanDetail';
import Fiscal from './pages/Fiscal';
import FinancialCalendar from './pages/FinancialCalendar';
import SimulateurImmo from './pages/SimulateurImmo';

const clerkEnabled = !!import.meta.env.VITE_CLERK_PUBLISHABLE_KEY;

function AppRoutes() {
  const location = useLocation();
  const { prefs } = usePreferences();
  const hideCrypto = !!prefs?.hide_crypto;
  const [keepAlive, setKeepAlive] = useState(() => ({
    crypto: location.pathname === '/crypto',
    actionsFunds: location.pathname === '/actions-fonds',
  }));

  useEffect(() => {
    if (location.pathname === '/crypto' && !keepAlive.crypto) {
      setKeepAlive(prev => ({ ...prev, crypto: true }));
    }
    if (location.pathname === '/actions-fonds' && !keepAlive.actionsFunds) {
      setKeepAlive(prev => ({ ...prev, actionsFunds: true }));
    }
  }, [location.pathname, keepAlive.actionsFunds, keepAlive.crypto]);

  return (
    <>
      {keepAlive.crypto && !hideCrypto && (
        <div className={location.pathname === '/crypto' ? 'block' : 'hidden'}>
          <Crypto />
        </div>
      )}
      {keepAlive.actionsFunds && (
        <div className={location.pathname === '/actions-fonds' ? 'block' : 'hidden'}>
          <ActionsFunds />
        </div>
      )}

      <Routes>
        <Route path="/" element={<Dashboard />} />
        <Route path="/assistant" element={<OpenAssistant />} />
        <Route path="/analyses-ia" element={<Insights />} />
        <Route path="/accounts" element={<Accounts />} />
        <Route path="/transactions" element={<Transactions />} />
        <Route path="/calendar" element={<FinancialCalendar />} />
        <Route path="/fiscal" element={<Fiscal />} />
        <Route path="/companies" element={<Company />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="/profile" element={<Profile />} />
        <Route path="/assets" element={<Assets />} />
        <Route path="/loans" element={<LoansDashboard />} />
        <Route path="/loans/:loanId" element={<LoanDetail />} />
        <Route path="/analysis" element={<Analytics />} />
        <Route path="/cashflow" element={<ComingSoon titleKey="nav_cashflow" />} />
        <Route path="/ledger" element={<ComingSoon titleKey="nav_ledger" />} />
        <Route path="/rapport-patrimoine" element={<Report />} />
        <Route path="/reports" element={<Navigate to="/rapport-patrimoine" replace />} />
        <Route path="/vat" element={<ComingSoon titleKey="nav_vat" />} />
        <Route path="/fec-export" element={<ComingSoon titleKey="nav_fec_export" />} />
        <Route path="/budget" element={<Analytics />} />
        <Route path="/income" element={<Income />} />
        <Route path="/retirement" element={<Retirement />} />
        <Route path="/import" element={<Import />} />
        <Route path="/reconciliation" element={<Invoices />} />
        <Route path="/invoices" element={<Invoices />} />
        <Route path="/bilan" element={<Bilan />} />
        <Route path="/bilan-pro" element={<BilanPro />} />
        <Route path="/trends" element={<Trends />} />
        <Route path="/trends-pro" element={<Trends />} />
        <Route path="/property-roi" element={<PropertyROI />} />
        <Route path="/property-arbitrage" element={<PropertyArbitrage />} />
        <Route path="/simulators" element={<CreditSimulator />} />
        <Route path="/simulators/patrimoine" element={<PatrimoineSimulator />} />
        <Route path="/simulateur-immo" element={<SimulateurImmo />} />
        <Route path="/outils" element={<Outils />} />
        <Route path="/more" element={<More />} />
        <Route path="/privacy" element={<Privacy />} />
        <Route path="/ranking" element={<Ranking />} />
        <Route path="/banking-score" element={<BankingScore />} />
        <Route path="/crypto" element={null} />
        <Route path="/actions-fonds" element={null} />
        <Route path="/analyse/perso" element={<AnalysisSynthesis />} />
        <Route path="/analyse/pro" element={<AnalysisSynthesis />} />
        <Route path="/subscriptions" element={<Subscriptions />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </>
  );
}

function ClerkApp() {
  const { isLoaded, isSignedIn } = useUser();
  const { signOut } = useClerkHook();
  const sandboxMode = isSandbox();

  if (!isLoaded) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="text-muted">Loading...</div>
      </div>
    );
  }

  if (!isSignedIn) {
    if (sandboxMode) {
      return (
        <PreferencesProvider>
          <ClerkAppInner onLogout={() => { disableSandbox(); window.location.reload(); }} />
        </PreferencesProvider>
      );
    }

    return (
      <div className="min-h-dvh bg-background flex items-center justify-center px-4 py-10">
        <div className="w-full max-w-sm text-center">
          <KontoMark className="w-14 h-14 mx-auto mb-3" />
          <h1 className="wordmark text-3xl mb-2">Konto</h1>
          <HomeIntro />
          <SignIn
            routing="hash"
            appearance={{
              baseTheme: dark,
              variables: {
                colorBackground: '#1a1a1a',
                colorText: '#e5e5e5',
                colorTextSecondary: '#888',
                colorPrimary: 'var(--accent-500, #d4a812)',
                colorInputBackground: '#111',
                colorInputText: '#e5e5e5',
                borderRadius: '0.5rem',
              },
              elements: {
                rootBox: 'w-full',
                card: 'bg-[#1a1a1a] border border-[#333] shadow-none py-4',
                cardBox: 'gap-2',
                headerTitle: 'text-white',
                headerSubtitle: 'hidden',
                formButtonPrimary: 'bg-[var(--accent-500,#d4a812)] hover:bg-[var(--accent-600,#b8920f)] text-black',
                formFieldInput: 'bg-[#111] border-[#333] text-white',
                formFieldLabel: 'text-[#888]',
                footerActionLink: 'text-[var(--accent-400,#e0b830)]',
                socialButtonsBlockButton: 'bg-[#222] border-[#333] text-white hover:bg-[#2a2a2a]',
                socialButtonsBlockButtonText: 'text-white',
                dividerLine: 'bg-[#333]',
                dividerText: 'text-[#666]',
                footer: 'bg-[#1a1a1a]',
                footerAction: 'bg-[#1a1a1a]',
              },
            }}
          />
          <div className="mt-4 text-center">
            <div className="flex items-center gap-3 mb-3">
              <div className="flex-1 h-px bg-border" />
              <span className="text-xs text-muted uppercase">ou</span>
              <div className="flex-1 h-px bg-border" />
            </div>
            <button onClick={() => { enableSandbox(); window.location.reload(); }} className="w-full flex items-center justify-center gap-2 border border-accent-500/30 text-accent-400 hover:bg-accent-500/10 font-medium rounded-lg py-3 transition-colors text-sm">
              <PlayCircle size={18} aria-hidden /> Essayer en mode démo
            </button>
          </div>
          <HomeInfo />
        </div>
      </div>
    );
  }

  return (
    <PreferencesProvider>
      <ClerkAppInner onLogout={() => signOut()} />
    </PreferencesProvider>
  );
}

function ClerkAppInner({ onLogout }: { onLogout: () => void }) {
  const { prefs, loading, refresh } = usePreferences();

  if (loading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="text-muted">Loading...</div>
      </div>
    );
  }

  if (prefs && !prefs.onboarded) {
    return <Onboarding onComplete={refresh} />;
  }

  return (
    <LogoutProvider value={onLogout}>
      <AmountVisibilityProvider>
        <FilterProvider>
          <Layout onLogout={onLogout}>
            <AssistantProvider>
              <AppRoutes />
              <AssistantChat />
            </AssistantProvider>
          </Layout>
          {import.meta.env.PROD && <CookieConsent />}
        </FilterProvider>
      </AmountVisibilityProvider>
    </LogoutProvider>
  );
}

function LegacyApp() {
  const [isAuthenticated, setIsAuthenticated] = useState(
    () => {
      const stored = localStorage.getItem('konto_auth') === 'true';
      const loggedOut = sessionStorage.getItem('konto_logged_out') === 'true';
      const hostname = window.location.hostname;
      const isLocal = hostname === 'localhost' || hostname === '127.0.0.1';
      if (isLocal && !stored && !loggedOut) {
        localStorage.setItem('konto_auth', 'true');
        return true;
      }
      return stored;
    }
  );

  const login = () => {
    sessionStorage.removeItem('konto_logged_out');
    localStorage.setItem('konto_auth', 'true');
    setIsAuthenticated(true);
  };

  const logout = () => {
    localStorage.removeItem('konto_auth');
    localStorage.removeItem('konto_sidebar_collapsed');
    sessionStorage.setItem('konto_logged_out', 'true');
    setIsAuthenticated(false);
  };

  if (!isAuthenticated) {
    return <Login onLogin={login} />;
  }

  return (
    <PreferencesProvider>
      <LegacyAppInner onLogout={logout} />
    </PreferencesProvider>
  );
}

function LegacyAppInner({ onLogout }: { onLogout: () => void }) {
  const { prefs, loading, refresh } = usePreferences();

  if (loading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="text-muted">Loading...</div>
      </div>
    );
  }

  if (prefs && !prefs.onboarded) {
    return <Onboarding onComplete={refresh} />;
  }

  return (
    <LogoutProvider value={onLogout}>
      <AmountVisibilityProvider>
        <FilterProvider>
          <Layout onLogout={onLogout}>
            <AssistantProvider>
              <AppRoutes />
              <AssistantChat />
            </AssistantProvider>
          </Layout>
          {import.meta.env.PROD && <CookieConsent />}
        </FilterProvider>
      </AmountVisibilityProvider>
    </LogoutProvider>
  );
}

export default function App() {
  if (clerkEnabled) {
    return <ClerkApp />;
  }
  return <LegacyApp />;
}
