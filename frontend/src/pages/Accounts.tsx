import { API } from '../config';
import { openBankPage } from '../bankReturn';
import { useTranslation } from 'react-i18next';
import {
  Landmark, Plus, RefreshCw, Pencil, Trash2, Eye, EyeOff, Check, X, Wallet, Bitcoin, Building2, CircleDollarSign,
  MoreVertical, Search, AlertTriangle, Upload, FileText, ChevronDown, ChevronRight, Blocks, type LucideIcon,
} from 'lucide-react';
import { useState, useRef, useMemo, useEffect } from 'react';
import { useApi } from '../useApi';
import { useFilter } from '../FilterContext';
import ScopeSelect from '../components/ScopeSelect';
import ConfirmDialog from '../components/ConfirmDialog';
import { usePreferences } from '../PreferencesContext';
import { formatAmount, formatCurrencyAmount, formatQuantity } from '../lib/money';
import { useAmountVisibility } from '../AmountVisibilityContext';
import EyeToggle from '../components/EyeToggle';
import { useAuth } from '@clerk/clerk-react';

const clerkEnabledAcc = !!import.meta.env.VITE_CLERK_PUBLISHABLE_KEY;

interface BankAccount {
  id: number;
  name: string;
  custom_name: string | null;
  bank_name: string | null;
  account_number: string | null;
  iban: string | null;
  balance: number;
  hidden: number;
  provider: string;
  last_sync: string | null;
  type: string;
  usage: string;
  currency: string | null;
  blockchain_address: string | null;
  blockchain_network: string | null;
  subtype: string | null;
  connection_expired: number;
  sca_required: number;
  /** Server-derived: the bank wants a re-authentication, whatever last_sync says. */
  auth_required?: number;
  /** The connection's state as Powens reports it, e.g. 'webauthRequired'. */
  connection_state?: string | null;
  /** The bank's own explanation of that state, when it sends one. */
  connection_message?: string | null;
  /** When the bank last delivered this account, as Powens gives it (no time zone). */
  data_as_of?: string | null;
  provider_connection_id?: string | null;
  balance_native: number | null;
}

/** The bank waits for something on its own site (new terms, a message to read). */
const needsBankSite = (acc: { connection_state?: string | null }) =>
  acc.connection_state?.toLowerCase() === 'actionneeded';

const BANK_SITES: [RegExp, string][] = [
  [/cr[ée]dit agricole/i, 'https://www.credit-agricole.fr'],
  [/\bcic\b/i, 'https://www.cic.fr'],
];
const bankActionId = (acc: { id: number; provider_connection_id?: string | null }) =>
  `bank-action-${acc.provider_connection_id ?? acc.id}`;
const bankSiteUrl = (bank: string | null) => BANK_SITES.find(([name]) => bank && name.test(bank))?.[1] ?? null;

function getRelativeTime(isoDate: string | null, t: (key: string, opts?: Record<string, unknown>) => string): { text: string; isStale: boolean } {
  if (!isoDate) return { text: t('sync_never'), isStale: true };
  const diffMs = Date.now() - new Date(isoDate).getTime();
  const diffMin = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMs / 3600000);
  const diffDays = Math.floor(diffMs / 86400000);
  const isStale = diffMs > 24 * 3600000;
  if (diffMin < 1) return { text: t('sync_just_now'), isStale };
  if (diffMin < 60) return { text: t('sync_minutes_ago', { count: diffMin }), isStale };
  if (diffHours < 24) return { text: t('sync_hours_ago', { count: diffHours }), isStale };
  return { text: t('sync_days_ago', { count: diffDays }), isStale };
}

function typeBadgeColor(type: string): string {
  if (type === 'savings') return 'bg-blue-500/20 text-blue-400';
  if (type === 'loan') return 'bg-orange-500/20 text-orange-400';
  if (type === 'investment') return 'bg-purple-500/20 text-purple-400';
  return 'bg-white/5 text-muted';
}

function typeFilterActiveColor(type: string): string {
  if (type === 'savings') return 'bg-blue-500/20 text-blue-400';
  if (type === 'loan') return 'bg-orange-500/20 text-orange-400';
  if (type === 'investment') return 'bg-purple-500/20 text-purple-400';
  return 'bg-white/15 text-white'; // checking — make it visible
}

function subtypeBadgeColor(subtype: string): string {
  if (subtype === 'crypto') return 'bg-amber-500/20 text-amber-400';
  if (subtype === 'stocks') return 'bg-indigo-500/20 text-indigo-400';
  if (subtype === 'gold') return 'bg-yellow-500/20 text-yellow-400';
  return 'bg-white/5 text-muted';
}

function cleanCryptoName(name: string): string {
  return name.replace(/\s*Wallet$/i, '').replace(/^Portefeuille en\s*/i, '').replace(/\s*staké$/i, '').replace(/\s*Staked\s*/i, '').trim();
}

function providerBadge(provider: string): { color: string; icon: LucideIcon } {
  if (provider === 'blockchain') return { color: 'bg-amber-500/20 text-amber-400', icon: Blocks };
  if (provider === 'manual') return { color: 'bg-gray-500/20 text-gray-400', icon: Pencil };
  if (provider === 'coinbase') return { color: 'bg-blue-600/20 text-blue-400', icon: CircleDollarSign };
  return { color: 'bg-green-500/20 text-green-400', icon: Landmark };
}

interface BankConnection {
  id: number;
  status: string;
  provider_name: string | null;
  created_at: string;
}

type AddMode = null | 'choose' | 'manual' | 'blockchain' | 'metamask-scanning' | 'binance' | 'coinbase-apikey';

export default function Accounts() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language?.slice(0, 2) || 'fr';
  const { prefs, convertToDisplay, formatCurrency, rates } = usePreferences();
  const hideCrypto = !!prefs?.hide_crypto;
  let getTokenAcc: (() => Promise<string | null>) | undefined;
  if (clerkEnabledAcc) { try { const auth = useAuth(); getTokenAcc = auth.getToken; } catch {} }
  const authFetch = async (url: string, opts?: RequestInit) => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json', ...(opts?.headers as Record<string,string> || {}) };
    if (clerkEnabledAcc && getTokenAcc) {
      const token = await getTokenAcc();
      if (token) headers['Authorization'] = `Bearer ${token}`;
    }
    return fetch(url, { ...opts, headers });
  };
  const { appendScope } = useFilter();
  const { data: accounts, loading: loadingAccounts, refetch: refetchAccounts, setData: setAccounts } = useApi<BankAccount[]>(appendScope(`${API}/bank/accounts`));
  const { data: connections, loading: loadingConnections, refetch: refetchConnections } = useApi<BankConnection[]>(`${API}/bank/connections`);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editName, setEditName] = useState('');
  const [editBalance, setEditBalance] = useState('');
  const [editType, setEditType] = useState('');
  const { hideAmounts: allBalancesHidden, toggleHideAmounts: toggleAllBalancesHidden } = useAmountVisibility();
  const [confirmAction, setConfirmAction] = useState<{ message: string; onConfirm: () => void } | null>(null);
  const [filterBank, setFilterBank] = useState('');
  const [filterType, setFilterType] = useState('');
  const [filterCrypto, setFilterCrypto] = useState(false);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [overflowMenuId, setOverflowMenuId] = useState<number | null>(null);
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
  const [syncingGroup, setSyncingGroup] = useState<string | null>(null);

  // Add account state
  const [addMode, setAddMode] = useState<AddMode>(null);
  const [manualForm, setManualForm] = useState({ name: '', provider_name: '', balance: '', type: 'checking', currency: 'EUR' });
  const [blockchainForm, setBlockchainForm] = useState({ address: '', network: 'bitcoin', name: '' });
  const [binanceForm, setBinanceForm] = useState({ apiKey: '', apiSecret: '', accountName: 'Binance' });
  const [binanceLoading, setBinanceLoading] = useState(false);
  const [coinbaseKeyForm, setCoinbaseKeyForm] = useState({ apiKey: '', apiSecret: '' });
  const [coinbaseKeyLoading, setCoinbaseKeyLoading] = useState(false);
  const [addLoading, setAddLoading] = useState(false);

  // Balance update state
  const [updatingBalanceId, setUpdatingBalanceId] = useState<number | null>(null);
  const [newBalance, setNewBalance] = useState('');

  // CSV import state
  const [importAccountId, setImportAccountId] = useState<number | null>(null);
  const [csvRows, setCsvRows] = useState<{ date: string; amount: number; label: string }[]>([]);
  const [csvFileName, setCsvFileName] = useState('');
  const [csvFormat, setCsvFormat] = useState('');
  const [csvError, setCsvError] = useState('');
  const [csvImporting, setCsvImporting] = useState(false);
  const [csvResult, setCsvResult] = useState<{ imported: number; skipped: number; total: number; batch_id?: string } | null>(null);
  const [csvAccountName, setCsvAccountName] = useState('');
  const [csvBatches, setCsvBatches] = useState<{ batch_id: string; from_date: string; to_date: string; count: number }[]>([]);
  const csvFileRef = useRef<HTMLInputElement>(null);
  const [_expandedGroups, _setExpandedGroups] = useState<Record<string, boolean>>({});


  const loading = loadingAccounts || loadingConnections;

  const updateAccount = (id: number, patch: Partial<BankAccount>) => {
    if (!accounts) return;
    setAccounts(accounts.map(a => a.id === id ? { ...a, ...patch } : a));
  };

  const refetchAll = () => {
    refetchAccounts();
    refetchConnections();
  };

  // Listen for bank reconnect/connect success from callback tab via BroadcastChannel
  useEffect(() => {
    try {
      const ch = new BroadcastChannel('konto-bank');
      ch.onmessage = (e) => {
        if (e.data !== 'reconnected') return;
        // Tells the bank tab that Konto is still open here, so it can close.
        ch.postMessage('listening');
        refetchAll();
      };
      return () => ch.close();
    } catch { /* BroadcastChannel not supported */ }
  }, []);

  const connectBank = async () => {
    const res = await authFetch(`${API}/bank/connect-url?lang=${lang}`);
    const { url } = await res.json();
    openBankPage(`${API}/bank/webview?url=${encodeURIComponent(url)}`);
  };

  const reconnectAccount = async (accountId: number) => {
    const res = await authFetch(`${API}/bank/reconnect-url/${accountId}?lang=${lang}`);
    const { url } = await res.json();
    openBankPage(`${API}/bank/webview?url=${encodeURIComponent(url)}`);
  };

  const reconnectConnection = async (connectionId: string, sameTab = false) => {
    const res = await authFetch(`${API}/bank/reconnect-connection-url/${connectionId}?lang=${lang}`);
    if (!res.ok) return;
    const { url } = await res.json();
    if (!url) return;
    const target = `${API}/bank/webview?url=${encodeURIComponent(url)}`;
    // From a notification the user is already in the only tab they want.
    openBankPage(target, sameTab);
  };

  // ?reconnect=<powens connection id> — how a link sent to the phone gets here.
  // The API cannot be opened directly by a tap (a navigation sends no
  // Authorization header, so it 401s); the app is signed in, so it does it.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const target = params.get('reconnect');
    if (!target) return;
    params.delete('reconnect');
    const rest = params.toString();
    window.history.replaceState({}, '', window.location.pathname + (rest ? `?${rest}` : ''));
    reconnectConnection(target, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);



  const [syncingId, setSyncingId] = useState<number | null>(null);

  const syncAccount = async (id: number) => {
    const acc = (accounts || []).find(a => a.id === id);
    setSyncingId(id);
    try {
      if (acc?.provider === 'blockchain') {
        const res = await authFetch(`${API}/accounts/${id}/sync-blockchain`, { method: 'POST' });
        const result = await res.json();
        if (result.balance !== undefined) {
          updateAccount(id, { balance: result.balance, currency: result.currency, last_sync: new Date().toISOString() });
        }
      } else if (acc?.provider === 'coinbase') {
        await authFetch(`${API}/coinbase/sync`, { method: 'POST' });
      } else if (acc?.provider === 'binance') {
        await authFetch(`${API}/binance/sync`, { method: 'POST' });
      } else {
        const res = await authFetch(`${API}/bank/accounts/${id}/sync`, { method: 'POST' });
        const result = await res.json();
        if (result.reconnect_required || result.sca_required) {
          updateAccount(id, { sca_required: 1, auth_required: 1 });
          reconnectAccount(id);
          return;
        }
        // Sync succeeded — update UI immediately
        updateAccount(id, { sca_required: 0, auth_required: 0, last_sync: new Date().toISOString() });
      }
    } finally {
      setSyncingId(null);
    }
    refetchAll();
  };

  const connectBinance = async () => {
    if (!binanceForm.apiKey || !binanceForm.apiSecret) {
      alert('Please enter both API Key and API Secret');
      return;
    }
    setBinanceLoading(true);
    try {
      const res = await authFetch(`${API}/binance/connect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          apiKey: binanceForm.apiKey,
          apiSecret: binanceForm.apiSecret,
          accountName: binanceForm.accountName
        })
      });
      const data = await res.json();
      if (data.error) {
        alert(data.error);
        return;
      }
      alert('Binance connected successfully!');
      setAddMode(null);
      setBinanceForm({ apiKey: '', apiSecret: '', accountName: 'Binance' });
      // Trigger sync
      await authFetch(`${API}/binance/sync`, { method: 'POST' });
      refetchAll();
    } catch (e) {
      alert('Failed to connect Binance. Please check your API keys.');
    } finally {
      setBinanceLoading(false);
    }
  };

  const connectCoinbaseApiKey = async () => {
    if (!coinbaseKeyForm.apiKey || !coinbaseKeyForm.apiSecret) return;
    setCoinbaseKeyLoading(true);
    try {
      const res = await authFetch(`${API}/coinbase/connect-apikey`, {
        method: 'POST',
        body: JSON.stringify({ apiKey: coinbaseKeyForm.apiKey, apiSecret: coinbaseKeyForm.apiSecret }),
      });
      const data = await res.json();
      if (data.error) { alert(data.error); return; }
      // Merge synced accounts into local state without full page refetch
      if (data.accounts?.length && accounts) {
        const existingIds = new Set(accounts.map(a => a.id));
        const newAccs = data.accounts.filter((a: any) => !existingIds.has(a.id));
        const updatedAccs = data.accounts.filter((a: any) => existingIds.has(a.id));
        setAccounts([
          ...accounts.map(a => {
            const upd = updatedAccs.find((u: any) => u.id === a.id);
            return upd ? { ...a, ...upd } : a;
          }),
          ...newAccs,
        ]);
      }
      setAddMode(null);
      setCoinbaseKeyForm({ apiKey: '', apiSecret: '' });
    } catch { alert('Failed to connect Coinbase.'); }
    finally { setCoinbaseKeyLoading(false); }
  };

  const toggleHidden = async (acc: BankAccount) => {
    const newHidden = acc.hidden ? 0 : 1;
    updateAccount(acc.id, { hidden: newHidden });
    await authFetch(`${API}/bank/accounts/${acc.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ hidden: newHidden }),
    });
    refetchAll();
  };

  const startEdit = (acc: BankAccount) => {
    setEditingId(acc.id);
    setEditName(acc.custom_name || acc.name);
    setEditBalance(String(acc.balance || 0));
    setEditType(acc.type || 'checking');
  };

  const saveEdit = async (id: number) => {
    const acc = (accounts || []).find(a => a.id === id);
    if (!acc) { setEditingId(null); return; }
    const isManual = acc.provider === 'manual';
    const previous: Partial<BankAccount> = {
      custom_name: acc.custom_name,
      type: acc.type,
      ...(isManual ? { balance: acc.balance } : {}),
    };
    const patch: Partial<BankAccount> = { custom_name: editName, type: editType };
    const body: Record<string, unknown> = { custom_name: editName, type: editType };
    if (isManual) {
      const bal = parseFloat(editBalance) || 0;
      patch.balance = bal;
      body.balance = bal;
    }
    updateAccount(id, patch);
    setEditingId(null);
    let saved: Partial<BankAccount> | null = null;
    try {
      const res = await authFetch(`${API}/bank/accounts/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (res.ok) saved = await res.json().catch(() => null);
    } catch { saved = null; }
    if (!saved) {
      // Put the account back and say so, rather than letting the refetch quietly
      // swap the old name back in as if the edit had never been made.
      updateAccount(id, previous);
      alert(t('account_save_failed'));
    } else {
      updateAccount(id, {
        custom_name: saved.custom_name ?? editName,
        type: saved.type ?? editType,
        ...(isManual && saved.balance != null ? { balance: saved.balance } : {}),
      });
    }
    refetchAll();
  };

  const deleteAccount = (id: number) => {
    setConfirmAction({
      message: t('confirm_delete_account'),
      onConfirm: async () => {
        setConfirmAction(null);
        // The row was removed from the list before the request was sent and the
        // result was never checked, so a failed delete looked like a successful
        // one until refetchAll brought the account straight back — which is what
        // happened for accounts holding positions, where the server answered 500.
        if (accounts) setAccounts(accounts.filter(a => a.id !== id));
        let ok = false;
        try {
          const res = await authFetch(`${API}/bank/accounts/${id}`, { method: 'DELETE' });
          ok = res.ok;
        } catch { ok = false; }
        refetchAll();
        if (!ok) alert(t('delete_account_failed'));
      },
    });
  };

  const submitManual = async () => {
    if (!manualForm.name.trim()) return;
    setAddLoading(true);
    await authFetch(`${API}/accounts/manual`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: manualForm.name,
        provider_name: manualForm.provider_name || null,
        balance: parseFloat(manualForm.balance) || 0,
        type: manualForm.type,
        currency: manualForm.currency,
      }),
    });
    setAddLoading(false);
    setAddMode(null);
    setManualForm({ name: '', provider_name: '', balance: '', type: 'checking', currency: 'EUR' });
    refetchAll();
  };

  const submitBlockchain = async () => {
    if (!blockchainForm.address.trim()) return;
    setAddLoading(true);
    await authFetch(`${API}/accounts/blockchain`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        address: blockchainForm.address,
        network: blockchainForm.network,
        name: blockchainForm.name || undefined,
      }),
    });
    setAddLoading(false);
    setAddMode(null);
    setBlockchainForm({ address: '', network: 'bitcoin', name: '' });
    refetchAll();
  };

  const [metamaskStatus, setMetamaskStatus] = useState('');
  const evmChains = ['ethereum', 'base', 'polygon', 'bnb', 'avalanche', 'arbitrum', 'optimism'];

  const [metamaskError, setMetamaskError] = useState('');

  const detectedWallet = (() => {
    const eth = (window as any).ethereum;
    if (!eth) return null;
    if (eth.isMetaMask) return 'MetaMask';
    if (eth.isBraveWallet) return 'Brave Wallet';
    if (eth.isRabby) return 'Rabby';
    if (eth.isCoinbaseWallet) return 'Coinbase Wallet';
    return 'Wallet';
  })();

  const isMobile = /iPhone|iPad|Android/i.test(navigator.userAgent);

  const connectMetaMask = async () => {
    const eth = (window as any).ethereum;
    if (!eth) {
      if (isMobile) {
        // Deep link: opens MetaMask app which loads our page in its built-in browser
        const currentUrl = window.location.href.replace(/^https?:\/\//, '');
        window.location.href = `https://metamask.app.link/dapp/${currentUrl}`;
        return;
      }
      setMetamaskError('Aucun wallet détecté. Installez l\'extension MetaMask depuis metamask.io/download puis rechargez la page.');
      return;
    }
    setMetamaskError('');
    try {
      const accounts = await eth.request({ method: 'eth_requestAccounts' });
      const address = accounts[0];
      if (!address) return;
      setAddMode('metamask-scanning');
      setMetamaskStatus(`Connected: ${address.slice(0, 6)}...${address.slice(-4)}. Scanning chains...`);

      let added = 0;
      for (const chain of evmChains) {
        setMetamaskStatus(`Scanning ${chain}...`);
        try {
          const res = await authFetch(`${API}/accounts/blockchain`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ address, network: chain, name: `MetaMask (${chain})` }),
          });
          const data = await res.json();
          if (data.id) added++;
        } catch {}
      }
      setMetamaskStatus(`Done! Added ${added} chain accounts.`);
      setTimeout(() => { setAddMode(null); setMetamaskStatus(''); refetchAll(); }, 1500);
    } catch (e: any) {
      setMetamaskError(e.message || 'Connection rejected');
    }
  };

  const submitBalanceUpdate = async (id: number) => {
    await authFetch(`${API}/accounts/${id}/update-balance`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ balance: parseFloat(newBalance) || 0 }),
    });
    setUpdatingBalanceId(null);
    setNewBalance('');
    refetchAll();
  };

  const formatBalance = (n: number, currency?: string | null) => {
    const cur = currency || 'EUR';
    try {
      return formatCurrencyAmount(n, cur);
    } catch {
      // Non-ISO currency (crypto tokens like ARKM, POL, etc.)
      return `${formatAmount(n)} ${cur}`;
    }
  };

  const isCryptoAccount = (acc: BankAccount) =>
    acc.subtype === 'crypto' || acc.provider === 'blockchain' || acc.provider === 'coinbase' || acc.provider === 'binance';

  /** EUR value of an account, using the same rates as the dashboard. */
  const accountEurValue = (acc: BankAccount) => {
    const bal = Number(acc.balance || 0);
    const cur = (acc.currency || 'EUR').toUpperCase();
    if (cur === 'EUR') return bal;
    const rate = rates?.[cur];
    if (rate) return bal / rate;
    if (acc.balance_native != null && Number.isFinite(Number(acc.balance_native))) return Number(acc.balance_native);
    return convertToDisplay(bal, cur);
  };

  const maskNumber = (num: string) => {
    if (num.length <= 4) return num;
    return '••••' + num.slice(-4);
  };

  const ACCOUNT_TYPES = ['checking', 'savings', 'loan', 'investment'] as const;
  const ACCOUNT_USAGES = ['personal', 'professional'] as const;
  const INVESTMENT_SUBTYPES = ['crypto', 'stocks', 'gold', 'other'] as const;

  const cycleType = async (acc: BankAccount) => {
    const idx = ACCOUNT_TYPES.indexOf(acc.type as typeof ACCOUNT_TYPES[number]);
    const next = ACCOUNT_TYPES[(idx + 1) % ACCOUNT_TYPES.length];
    updateAccount(acc.id, { type: next });
    await authFetch(`${API}/bank/accounts/${acc.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: next }),
    });
    refetchAll();
  };

  const cycleUsage = async (acc: BankAccount) => {
    const idx = ACCOUNT_USAGES.indexOf(acc.usage as typeof ACCOUNT_USAGES[number]);
    const next = ACCOUNT_USAGES[(idx + 1) % ACCOUNT_USAGES.length];
    updateAccount(acc.id, { usage: next });
    await authFetch(`${API}/bank/accounts/${acc.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ usage: next }),
    });
    refetchAll();
  };

  const cycleSubtype = async (acc: BankAccount) => {
    if (acc.type !== 'investment') return;
    const idx = INVESTMENT_SUBTYPES.indexOf((acc.subtype || 'other') as typeof INVESTMENT_SUBTYPES[number]);
    const next = INVESTMENT_SUBTYPES[(idx + 1) % INVESTMENT_SUBTYPES.length];
    updateAccount(acc.id, { subtype: next });
    await authFetch(`${API}/bank/accounts/${acc.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subtype: next }),
    });
    refetchAll();
  };

  // CSV import functions
  const openCsvImport = (accountId: number) => {
    setImportAccountId(accountId);
    setCsvRows([]);
    setCsvFileName('');
    setCsvFormat('');
    setCsvError('');
    setCsvResult(null);
    setCsvAccountName('');
    setCsvBatches([]);
    setOverflowMenuId(null);
    // Load existing import batches for this account
    authFetch(`${API}/import/csv/batches/${accountId}`).then(r => r.json()).then(setCsvBatches).catch(() => {});
    setTimeout(() => csvFileRef.current?.click(), 100);
  };

  const handleCsvFile = async (file: File) => {
    setCsvError('');
    setCsvResult(null);
    setCsvFileName(file.name);

    let text: string;
    try {
      text = await file.text();
      if (text.includes('\ufffd')) {
        const buf = await file.arrayBuffer();
        text = new TextDecoder('iso-8859-1').decode(buf);
      }
    } catch { text = await file.text(); }

    const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n').filter(l => l.trim());
    if (lines.length < 2) { setCsvError('File too short'); return; }

    const header = lines[0];
    const sep = header.includes(';') ? ';' : header.includes('\t') ? '\t' : ',';
    const cols = header.split(sep).map(c => c.trim().toLowerCase().replace(/[éèê]/g, 'e').replace(/[àâä]/g, 'a'));

    const dateCol = cols.findIndex(c => c.includes('date'));
    const labelCol = cols.findIndex(c => c.includes('libelle') || c.includes('label') || c.includes('description') || c.includes('wording'));
    let amountCol = cols.findIndex(c => c.includes('montant') || c.includes('amount'));
    const debitCol = cols.findIndex(c => c.includes('debit'));
    const creditCol = cols.findIndex(c => c.includes('credit'));

    if (dateCol === -1) { setCsvError(`No date column found. Headers: ${cols.join(', ')}`); return; }
    if (amountCol === -1 && debitCol === -1 && creditCol === -1) { setCsvError(`No amount column found. Headers: ${cols.join(', ')}`); return; }

    const parseAmt = (s: string): number => {
      let c = s.trim().replace(/[€$\s]/g, '');
      if (c.includes(',') && c.includes('.')) {
        c = c.lastIndexOf(',') > c.lastIndexOf('.') ? c.replace(/\./g, '').replace(',', '.') : c.replace(/,/g, '');
      } else if (c.includes(',')) { c = c.replace(',', '.'); }
      return parseFloat(c) || 0;
    };

    const parseDt = (s: string): string | null => {
      const dmy = s.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})$/);
      if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
      const ymd = s.match(/^(\d{4})[/\-](\d{2})[/\-](\d{2})/);
      if (ymd) return `${ymd[1]}-${ymd[2]}-${ymd[3]}`;
      return null;
    };

    const useDebitCredit = amountCol === -1;
    const fmt = cols.join(sep).includes('banque') ? 'CIC' : useDebitCredit ? 'Debit/Credit' : 'CSV';
    setCsvFormat(fmt);

    // Extract account name from CSV (CIC: 2nd column "Libellé Compte")
    const accountNameCol = cols.findIndex(c => c.includes('libelle compte') || c.includes('libelle_compte') || c.includes('account name'));
    if (accountNameCol >= 0 && lines.length > 1) {
      const firstDataFields = lines[1].split(sep);
      setCsvAccountName(firstDataFields[accountNameCol]?.trim() || '');
    } else { setCsvAccountName(''); }

    const rows: { date: string; amount: number; label: string }[] = [];
    for (let i = 1; i < lines.length; i++) {
      const fields = lines[i].split(sep);
      const date = parseDt(fields[dateCol]?.trim() || '');
      if (!date) continue;

      let amount: number;
      if (useDebitCredit) {
        const d = debitCol >= 0 ? parseAmt(fields[debitCol] || '') : 0;
        const cr = creditCol >= 0 ? parseAmt(fields[creditCol] || '') : 0;
        amount = cr - Math.abs(d);
      } else {
        amount = parseAmt(fields[amountCol] || '');
      }

      rows.push({ date, amount: Math.round(amount * 100) / 100, label: labelCol >= 0 ? fields[labelCol]?.trim() || '' : '' });
    }
    setCsvRows(rows);
  };

  const handleCsvImport = async () => {
    if (!importAccountId || csvRows.length === 0) return;
    setCsvImporting(true);
    setCsvError('');
    try {
      const res = await authFetch(`${API}/import/csv`, {
        method: 'POST',
        body: JSON.stringify({ account_id: importAccountId, rows: csvRows }),
      });
      const data = await res.json();
      if (data.error) { setCsvError(data.error); }
      else {
        setCsvResult(data);
        refetchAccounts();
        // Reload batches
        authFetch(`${API}/import/csv/batches/${importAccountId}`).then(r => r.json()).then(setCsvBatches).catch(() => {});
      }
    } catch (e: any) { setCsvError(e.message); }
    setCsvImporting(false);
  };

  const undoCsvBatch = async (batchId: string) => {
    try {
      const res = await authFetch(`${API}/import/csv/${encodeURIComponent(batchId)}`, { method: 'DELETE' });
      const data = await res.json();
      if (data.deleted > 0) {
        setCsvBatches(prev => prev.filter(b => b.batch_id !== batchId));
        refetchAccounts();
      }
    } catch {}
  };

  const csvSummary = useMemo(() => {
    if (csvRows.length === 0) return null;
    const income = csvRows.filter(r => r.amount > 0).reduce((s, r) => s + r.amount, 0);
    const expenses = csvRows.filter(r => r.amount < 0).reduce((s, r) => s + r.amount, 0);
    const dates = csvRows.map(r => r.date).sort();
    return { count: csvRows.length, income: Math.round(income * 100) / 100, expenses: Math.round(expenses * 100) / 100, from: dates[0], to: dates[dates.length - 1] };
  }, [csvRows]);

  const fmtCsv = (n: number) => formatCurrencyAmount(n, 'EUR');

  const allAccounts = accounts || [];
  const uniqueBanks = [...new Set(allAccounts.map(a => a.bank_name).filter(Boolean))] as string[];
  const uniqueTypes = [...new Set(allAccounts.map(a => a.type).filter(Boolean))];
  const uniqueSubtypes = [...new Set(allAccounts.filter(a => a.type === 'investment' && a.subtype).map(a => a.subtype!))];
  const hasCrypto = allAccounts.some(a => a.provider === 'blockchain' || a.provider === 'coinbase');
  const filteredAccounts = allAccounts.filter(acc => {
    if (hideCrypto && acc.subtype === 'crypto') return false;
    if (filterBank && acc.bank_name !== filterBank) return false;
    if (filterType === 'crypto') {
      if (acc.provider !== 'blockchain' && acc.provider !== 'coinbase') return false;
    } else if (filterType && filterType.startsWith('investment-')) {
      const sub = filterType.replace('investment-', '');
      if (acc.type !== 'investment' || acc.subtype !== sub) return false;
    } else if (filterType && acc.type !== filterType) return false;
    if (filterCrypto && acc.provider !== 'blockchain' && acc.provider !== 'coinbase') return false;
    return true;
  });

  const activeFilterCount = (filterBank ? 1 : 0) + (filterType ? 1 : 0) + (filterCrypto ? 1 : 0);

  return (
    <div>
      {/* Header — single line on mobile */}
      <div className="flex items-center justify-between gap-2 mb-2 h-10">
        <div className="flex items-center gap-2 min-w-0">
          <h1 className="text-xl font-semibold whitespace-nowrap">{t('accounts')}</h1>
          {allAccounts.length > 0 && (
            <EyeToggle hidden={allBalancesHidden} onToggle={toggleAllBalancesHidden} />
          )}
          {!loading && filteredAccounts.length > 0 && (
            <span className="text-sm font-semibold text-accent-400 truncate">
              {(() => {
                const totalEur = filteredAccounts.filter(a => !a.hidden).reduce((sum, a) => sum + accountEurValue(a), 0);
                return allBalancesHidden ? <span className="amount-masked">{formatCurrency(totalEur)}</span> : formatCurrency(totalEur);
              })()}
              <span className="text-muted font-normal text-xs ml-1">· {filteredAccounts.filter(a => !a.hidden).length}</span>
            </span>
          )}
        </div>
        <div className="flex items-center gap-2 flex-shrink-0">
          <span className="hidden md:block"><ScopeSelect /></span>
          <button
            onClick={() => setAddMode('choose')}
            className="flex items-center justify-center w-8 h-8 rounded-lg text-sm font-medium transition-colors bg-accent-500 text-black"
          >
            <Plus size={16} />
          </button>
        </div>
      </div>

      {/* === ADD ACCOUNT MODAL === */}
      {addMode && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4" onClick={() => setAddMode(null)}>
          <div className="bg-surface border border-border rounded-2xl w-full max-w-md p-6" onClick={e => e.stopPropagation()}>

            {/* Choose mode */}
            {addMode === 'choose' && (
              <>
                <h2 className="text-lg font-semibold mb-2">{t('add_account')}</h2>
                <div className="space-y-3">
                  <button onClick={connectBank} className="w-full flex items-center gap-4 p-4 rounded-xl bg-white/5 hover:bg-white/10 transition-colors text-left">
                    <div className="w-10 h-10 rounded-full bg-green-500/20 flex items-center justify-center"><Building2 size={20} className="text-green-400" /></div>
                    <div>
                      <p className="font-medium">{t('add_bank_powens')}</p>
                      <p className="text-xs text-muted">{t('add_bank_powens_desc')}</p>
                    </div>
                  </button>
                  <button onClick={() => setAddMode('manual')} className="w-full flex items-center gap-4 p-4 rounded-xl bg-white/5 hover:bg-white/10 transition-colors text-left">
                    <div className="w-10 h-10 rounded-full bg-gray-500/20 flex items-center justify-center"><Wallet size={20} className="text-gray-400" /></div>
                    <div>
                      <p className="font-medium">{t('add_manual')}</p>
                      <p className="text-xs text-muted">{t('add_manual_desc')}</p>
                    </div>
                  </button>
                  {/* Crypto section */}
                  <div className="mt-2 pt-2 border-t border-border">
                    <p className="text-xs text-muted mb-2 uppercase tracking-wider">Crypto</p>
                    <div className="space-y-2">
                      <button onClick={connectMetaMask} className="w-full flex items-center gap-4 p-4 rounded-xl bg-white/5 hover:bg-white/10 transition-colors text-left">
                        <div className="w-10 h-10 rounded-full bg-orange-500/20 flex items-center justify-center"><Wallet size={20} className="text-orange-400" /></div>
                        <div>
                          <p className="font-medium">{detectedWallet || 'MetaMask / Wallet'}</p>
                          <p className="text-xs text-muted">{detectedWallet ? `Connect ${detectedWallet} — auto-scan all EVM chains` : 'Auto-scan all EVM chains (ETH, Base, Polygon, BNB...)'}</p>
                        </div>
                      </button>
                      {metamaskError && (
                        <div className="mx-1 p-3 rounded-lg bg-red-500/10 border border-red-500/20 text-sm text-red-400">
                          {metamaskError}
                        </div>
                      )}
                      <button onClick={() => setAddMode('blockchain')} className="w-full flex items-center gap-4 p-4 rounded-xl bg-white/5 hover:bg-white/10 transition-colors text-left">
                        <div className="w-10 h-10 rounded-full bg-amber-500/20 flex items-center justify-center"><Bitcoin size={20} className="text-amber-400" /></div>
                        <div>
                          <p className="font-medium">{t('add_blockchain')}</p>
                          <p className="text-xs text-muted">{t('add_blockchain_desc')}</p>
                        </div>
                      </button>
                      <button onClick={() => setAddMode('coinbase-apikey')} className="w-full flex items-center gap-4 p-4 rounded-xl bg-white/5 hover:bg-white/10 transition-colors text-left">
                        <div className="w-10 h-10 rounded-full bg-blue-600/20 flex items-center justify-center"><CircleDollarSign size={20} className="text-blue-400" /></div>
                        <div>
                          <p className="font-medium">{t('add_coinbase')}</p>
                          <p className="text-xs text-muted">Read-only API key</p>
                        </div>
                      </button>
                      <button onClick={() => setAddMode('binance')} className="w-full flex items-center gap-4 p-4 rounded-xl bg-white/5 hover:bg-white/10 transition-colors text-left">
                        <div className="w-10 h-10 rounded-full bg-yellow-500/20 flex items-center justify-center"><CircleDollarSign size={20} className="text-yellow-400" /></div>
                        <div>
                          <p className="font-medium">{t('add_binance') || 'Connect Binance'}</p>
                          <p className="text-xs text-muted">Read-only API — {t('add_blockchain_desc')}</p>
                        </div>
                      </button>
                    </div>
                  </div>
                </div>
                <button onClick={() => setAddMode(null)} className="mt-4 w-full text-center text-sm text-muted hover:text-white">{t('cancel')}</button>
              </>
            )}

            {/* Manual account form */}
            {addMode === 'manual' && (
              <>
                <h2 className="text-lg font-semibold mb-2">{t('add_manual')}</h2>
                <div className="space-y-3">
                  <div>
                    <label className="text-xs text-muted mb-1 block">{t('account_name')} *</label>
                    <input
                      value={manualForm.name}
                      onChange={e => setManualForm(f => ({ ...f, name: e.target.value }))}
                      className="w-full bg-black/30 border border-border rounded-lg px-3 py-2 text-sm"
                      placeholder="ex: Revolut, Yuh, eToro..."
                      autoFocus
                    />
                  </div>
                  <div>
                    <label className="text-xs text-muted mb-1 block">{t('provider_name')}</label>
                    <input
                      value={manualForm.provider_name}
                      onChange={e => setManualForm(f => ({ ...f, provider_name: e.target.value }))}
                      className="w-full bg-black/30 border border-border rounded-lg px-3 py-2 text-sm"
                      placeholder="ex: Revolut, Yuh..."
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs text-muted mb-1 block">{t('initial_balance')}</label>
                      <input
                        type="number"
                        step="0.01"
                        value={manualForm.balance}
                        onChange={e => setManualForm(f => ({ ...f, balance: e.target.value }))}
                        className="w-full bg-black/30 border border-border rounded-lg px-3 py-2 text-sm"
                        placeholder="0.00"
                      />
                    </div>
                    <div>
                      <label className="text-xs text-muted mb-1 block">{t('currency')}</label>
                      <select
                        value={manualForm.currency}
                        onChange={e => setManualForm(f => ({ ...f, currency: e.target.value }))}
                        className="w-full bg-black/30 border border-border rounded-lg px-3 py-2 text-sm"
                      >
                        <option value="EUR">EUR (€)</option>
                        <option value="USD">USD ($)</option>
                        <option value="GBP">GBP (£)</option>
                        <option value="CHF">CHF</option>
                        <option value="CAD">CAD (C$)</option>
                        <option value="JPY">JPY (¥)</option>
                        <option value="XOF">XOF (CFA)</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="text-xs text-muted mb-1 block">{t('add_account_type')}</label>
                    <select
                      value={manualForm.type}
                      onChange={e => setManualForm(f => ({ ...f, type: e.target.value }))}
                      className="w-full bg-black/30 border border-border rounded-lg px-3 py-2 text-sm"
                    >
                      <option value="checking">{t('account_type_checking')}</option>
                      <option value="savings">{t('account_type_savings')}</option>
                      <option value="investment">{t('account_type_investment')}</option>
                      <option value="loan">{t('account_type_loan')}</option>
                    </select>
                  </div>
                </div>
                <div className="flex gap-3 mt-5">
                  <button onClick={() => setAddMode('choose')} className="flex-1 py-2 rounded-lg text-sm border border-border text-muted hover:text-white">{t('cancel')}</button>
                  <button
                    onClick={submitManual}
                    disabled={!manualForm.name.trim() || addLoading}
                    className="flex-1 py-2 rounded-lg text-sm font-medium bg-accent-500 text-black disabled:opacity-50"
                  >
                    {addLoading ? '...' : t('create')}
                  </button>
                </div>
              </>
            )}

            {/* MetaMask scanning */}
            {addMode === 'metamask-scanning' && (
              <div className="text-center py-8">
                <Wallet size={40} className="mx-auto mb-3 text-orange-400" aria-hidden />
                <div className="animate-pulse text-sm text-muted">{metamaskStatus}</div>
              </div>
            )}

            {/* Blockchain wallet form */}
            {addMode === 'blockchain' && (
              <>
                <h2 className="text-lg font-semibold mb-2">{t('add_blockchain')}</h2>
                <div className="space-y-3">
                  <div>
                    <label className="text-xs text-muted mb-1 block">{t('select_network')}</label>
                    <select
                      value={blockchainForm.network}
                      onChange={e => setBlockchainForm(f => ({ ...f, network: e.target.value }))}
                      className="w-full bg-black/30 border border-border rounded-lg px-3 py-2 text-sm"
                    >
                      <option value="bitcoin">{t('network_bitcoin')}</option>
                      <option value="ethereum">{t('network_ethereum')}</option>
                      <option value="base">Base (ETH)</option>
                      <option value="polygon">Polygon (POL)</option>
                      <option value="bnb">BNB Chain</option>
                      <option value="avalanche">Avalanche (AVAX)</option>
                      <option value="arbitrum">Arbitrum (ETH)</option>
                      <option value="optimism">Optimism (ETH)</option>
                      <option value="xrp">XRP (Ripple)</option>
                      <option value="solana">{t('network_solana')}</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-xs text-muted mb-1 block">{t('wallet_address')} *</label>
                    <input
                      value={blockchainForm.address}
                      onChange={e => setBlockchainForm(f => ({ ...f, address: e.target.value }))}
                      className="w-full bg-black/30 border border-border rounded-lg px-3 py-2 text-sm font-mono text-xs"
                      placeholder={blockchainForm.network === 'bitcoin' ? 'xpub... / bc1q...' : blockchainForm.network === 'solana' ? 'So1...' : '0x...'}
                      autoFocus
                    />
                    {blockchainForm.network === 'bitcoin' && (
                      <p className="text-[10px] text-muted mt-1">{t('btc_xpub_hint')}</p>
                    )}
                  </div>
                  <div>
                    <label className="text-xs text-muted mb-1 block">{t('wallet_name')}</label>
                    <input
                      value={blockchainForm.name}
                      onChange={e => setBlockchainForm(f => ({ ...f, name: e.target.value }))}
                      className="w-full bg-black/30 border border-border rounded-lg px-3 py-2 text-sm"
                      placeholder="ex: Mon Ledger, MetaMask..."
                    />
                  </div>
                </div>
                <div className="flex gap-3 mt-5">
                  <button onClick={() => setAddMode('choose')} className="flex-1 py-2 rounded-lg text-sm border border-border text-muted hover:text-white">{t('cancel')}</button>
                  <button
                    onClick={submitBlockchain}
                    disabled={!blockchainForm.address.trim() || addLoading}
                    className="flex-1 py-2 rounded-lg text-sm font-medium bg-accent-500 text-black disabled:opacity-50"
                  >
                    {addLoading ? '...' : t('create')}
                  </button>
                </div>
              </>
            )}

            {/* Binance connection form */}
            {addMode === 'binance' && (
              <>
                <h2 className="text-lg font-semibold mb-2">{t('add_binance') || 'Connect Binance'}</h2>
                <div className="space-y-3">
                  <div className="p-3 bg-yellow-500/10 border border-yellow-500/20 rounded-lg">
                    <p className="text-xs text-yellow-400">
                      Use read-only API keys for security. Create keys at: <a href="https://www.binance.com/en/my/settings/api-management" target="_blank" rel="noopener" className="underline">Binance API Management</a>
                    </p>
                  </div>
                  <div>
                    <label className="text-xs text-muted mb-1 block">{t('account_name')}</label>
                    <input
                      value={binanceForm.accountName}
                      onChange={e => setBinanceForm(f => ({ ...f, accountName: e.target.value }))}
                      className="w-full bg-black/30 border border-border rounded-lg px-3 py-2 text-sm"
                      placeholder="ex: My Binance Account"
                    />
                  </div>
                  <div>
                    <label className="text-xs text-muted mb-1 block">API Key *</label>
                    <input
                      value={binanceForm.apiKey}
                      onChange={e => setBinanceForm(f => ({ ...f, apiKey: e.target.value }))}
                      className="w-full bg-black/30 border border-border rounded-lg px-3 py-2 text-sm font-mono text-xs"
                      placeholder="Enter your Binance API Key"
                      autoFocus
                    />
                  </div>
                  <div>
                    <label className="text-xs text-muted mb-1 block">API Secret *</label>
                    <input
                      type="password"
                      value={binanceForm.apiSecret}
                      onChange={e => setBinanceForm(f => ({ ...f, apiSecret: e.target.value }))}
                      className="w-full bg-black/30 border border-border rounded-lg px-3 py-2 text-sm font-mono text-xs"
                      placeholder="Enter your Binance API Secret"
                    />
                  </div>
                </div>
                <div className="flex gap-3 mt-5">
                  <button onClick={() => setAddMode('choose')} className="flex-1 py-2 rounded-lg text-sm border border-border text-muted hover:text-white">{t('cancel')}</button>
                  <button
                    onClick={connectBinance}
                    disabled={!binanceForm.apiKey.trim() || !binanceForm.apiSecret.trim() || binanceLoading}
                    className="flex-1 py-2 rounded-lg text-sm font-medium bg-accent-500 text-black disabled:opacity-50"
                  >
                    {binanceLoading ? '...' : t('create')}
                  </button>
                </div>
              </>
            )}

            {addMode === 'coinbase-apikey' && (
              <>
                <h2 className="text-lg font-semibold mb-2">Connect Coinbase</h2>
                <div className="space-y-3">
                  <div className="p-3 bg-blue-500/10 border border-blue-500/20 rounded-lg">
                    <p className="text-xs text-blue-400">
                      Use read-only API keys. Create keys at: <a href="https://www.coinbase.com/settings/api" target="_blank" rel="noopener" className="underline">Coinbase API Settings</a>
                    </p>
                  </div>
                  <div>
                    <label className="text-xs text-muted mb-1 block">API Key *</label>
                    <input
                      value={coinbaseKeyForm.apiKey}
                      onChange={e => setCoinbaseKeyForm(f => ({ ...f, apiKey: e.target.value }))}
                      className="w-full bg-black/30 border border-border rounded-lg px-3 py-2 text-sm font-mono text-xs"
                      placeholder="Enter your Coinbase API Key"
                      autoFocus
                    />
                  </div>
                  <div>
                    <label className="text-xs text-muted mb-1 block">API Secret *</label>
                    <input
                      type="password"
                      value={coinbaseKeyForm.apiSecret}
                      onChange={e => setCoinbaseKeyForm(f => ({ ...f, apiSecret: e.target.value }))}
                      className="w-full bg-black/30 border border-border rounded-lg px-3 py-2 text-sm font-mono text-xs"
                      placeholder="Enter your Coinbase API Secret"
                    />
                  </div>
                </div>
                <div className="flex gap-3 mt-5">
                  <button onClick={() => setAddMode('choose')} className="flex-1 py-2 rounded-lg text-sm border border-border text-muted hover:text-white">{t('cancel')}</button>
                  <button
                    onClick={connectCoinbaseApiKey}
                    disabled={!coinbaseKeyForm.apiKey.trim() || !coinbaseKeyForm.apiSecret.trim() || coinbaseKeyLoading}
                    className="flex-1 py-2 rounded-lg text-sm font-medium bg-accent-500 text-black disabled:opacity-50"
                  >
                    {coinbaseKeyLoading ? '...' : t('create')}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* === BALANCE UPDATE MODAL === */}
      {updatingBalanceId !== null && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4" onClick={() => setUpdatingBalanceId(null)}>
          <div className="bg-surface border border-border rounded-2xl w-full max-w-sm p-6" onClick={e => e.stopPropagation()}>
            <h2 className="text-lg font-semibold mb-2">{t('update_balance')}</h2>
            <div>
              <label className="text-xs text-muted mb-1 block">{t('new_balance')}</label>
              <input
                type="number"
                step="0.01"
                value={newBalance}
                onChange={e => setNewBalance(e.target.value)}
                className="w-full bg-black/30 border border-border rounded-lg px-3 py-2 text-sm"
                autoFocus
                onKeyDown={e => e.key === 'Enter' && submitBalanceUpdate(updatingBalanceId)}
              />
            </div>
            <div className="flex gap-3 mt-4">
              <button onClick={() => setUpdatingBalanceId(null)} className="flex-1 py-2 rounded-lg text-sm border border-border text-muted hover:text-white">{t('cancel')}</button>
              <button onClick={() => submitBalanceUpdate(updatingBalanceId)} className="flex-1 py-2 rounded-lg text-sm font-medium bg-accent-500 text-black">{t('save')}</button>
            </div>
          </div>
        </div>
      )}

      {/* Filters — unified dropdown on mobile, pills on desktop */}
      {allAccounts.length > 0 && (uniqueBanks.length > 1 || uniqueTypes.length > 1 || hasCrypto) && (
        <>
          {/* Mobile: unified filter button + dropdown */}
          <div className="md:hidden mb-3 relative">
            <button
              onClick={() => setMobileFiltersOpen(o => !o)}
              className={`flex items-center gap-2 px-3 py-2 rounded-lg text-xs transition-colors ${activeFilterCount > 0 ? 'bg-accent-500/20 text-accent-400 border border-accent-500/30' : 'bg-surface border border-border text-muted'}`}
            >
              <Search size={14} />
              <span>{t('filter') || 'Filtrer'}</span>
              {activeFilterCount > 0 && (
                <span className="bg-accent-500 text-black rounded-full w-4 h-4 text-[10px] flex items-center justify-center font-bold">{activeFilterCount}</span>
              )}
              <ChevronDown size={14} aria-hidden />
            </button>
            {mobileFiltersOpen && (
              <div className="absolute top-full left-0 right-0 mt-1 bg-surface border border-border rounded-xl p-3 z-30 space-y-2 shadow-lg">
                <div>
                  <label className="text-[10px] text-muted uppercase tracking-wider mb-1 block">{t('scope_all')}</label>
                  <ScopeSelect />
                </div>
                {uniqueBanks.length > 1 && (
                  <div>
                    <label className="text-[10px] text-muted uppercase tracking-wider mb-1 block">{t('filter_bank')}</label>
                    <select
                      value={filterBank}
                      onChange={e => setFilterBank(e.target.value)}
                      className="w-full bg-black/30 border border-border rounded-lg px-3 py-2 text-xs text-white"
                    >
                      <option value="">{t('all')}</option>
                      {uniqueBanks.map(bank => (
                        <option key={bank} value={bank}>{bank}</option>
                      ))}
                    </select>
                  </div>
                )}
                {uniqueTypes.length > 1 && (
                  <div>
                    <label className="text-[10px] text-muted uppercase tracking-wider mb-1 block">{t('filter_type')}</label>
                    <select
                      value={filterType}
                      onChange={e => setFilterType(e.target.value)}
                      className="w-full bg-black/30 border border-border rounded-lg px-3 py-2 text-xs text-white"
                    >
                      <option value="">{t('all')}</option>
                      {uniqueTypes.map(type => (
                        <option key={type} value={type}>{t(`account_type_${type}`)}</option>
                      ))}
                      {uniqueSubtypes.length > 0 && <option disabled>── Invest. subtypes ──</option>}
                      {uniqueSubtypes.map(sub => (
                        <option key={`inv-${sub}`} value={`investment-${sub}`}>{t(`account_subtype_${sub}`, sub)}</option>
                      ))}
                      {hasCrypto && <option value="crypto">Crypto</option>}
                    </select>
                  </div>
                )}
                {activeFilterCount > 0 && (
                  <button
                    onClick={() => { setFilterBank(''); setFilterType(''); setFilterCrypto(false); }}
                    className="w-full text-center text-xs text-red-400 hover:text-red-300 pt-1"
                  >
                    {t('clear_filters')}
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Desktop: pills */}
          <div className="hidden md:flex flex-wrap gap-2 mb-2">
            {uniqueBanks.length > 1 && (
              <>
                <button
                  onClick={() => setFilterBank('')}
                  className={`text-xs px-3 py-1 rounded-full transition-colors ${!filterBank ? 'bg-accent-500/20 text-accent-400' : 'bg-white/5 text-muted hover:text-white'}`}
                >
                  {t('all')}
                </button>
                {uniqueBanks.map(bank => (
                  <button
                    key={bank}
                    onClick={() => setFilterBank(filterBank === bank ? '' : bank)}
                    className={`text-xs px-3 py-1 rounded-full transition-colors ${filterBank === bank ? 'bg-accent-500/20 text-accent-400' : 'bg-white/5 text-muted hover:text-white'}`}
                  >
                    {bank}
                  </button>
                ))}
                {uniqueTypes.length > 1 && <span className="w-px h-5 bg-border self-center" />}
              </>
            )}
            {uniqueTypes.length > 1 && (
              <>
                <button
                  onClick={() => setFilterType('')}
                  className={`text-xs px-3 py-1 rounded-full transition-colors ${!filterType ? 'bg-accent-500/20 text-accent-400' : 'bg-white/5 text-muted hover:text-white'}`}
                >
                  {t('all')}
                </button>
                {uniqueTypes.map(type => (
                  <button
                    key={type}
                    onClick={() => setFilterType(filterType === type ? '' : type)}
                    className={`text-xs px-3 py-1 rounded-full transition-colors ${filterType === type ? typeFilterActiveColor(type) : 'bg-white/5 text-muted hover:text-white'}`}
                  >
                    {t(`account_type_${type}`)}
                  </button>
                ))}
              </>
            )}
            {uniqueSubtypes.filter(s => s !== 'crypto').length > 0 && (
              <>
                <span className="w-px h-5 bg-border self-center" />
                {uniqueSubtypes.filter(s => s !== 'crypto').map(sub => (
                  <button
                    key={`sub-${sub}`}
                    onClick={() => setFilterType(filterType === `investment-${sub}` ? '' : `investment-${sub}`)}
                    className={`text-xs px-3 py-1 rounded-full transition-colors ${filterType === `investment-${sub}` ? subtypeBadgeColor(sub) : 'bg-white/5 text-muted hover:text-white'}`}
                  >
                    {t(`account_subtype_${sub}`, sub)}
                  </button>
                ))}
              </>
            )}
            {hasCrypto && (
              <>
                {(uniqueBanks.length > 1 || uniqueTypes.length > 1) && <span className="w-px h-5 bg-border self-center" />}
                <button
                  onClick={() => setFilterCrypto(c => !c)}
                  className={`text-xs px-3 py-1 rounded-full transition-colors ${filterCrypto ? 'bg-amber-500/20 text-amber-400' : 'bg-white/5 text-muted hover:text-white'}`}
                >
                  {t('filter_crypto')}
                </button>
              </>
            )}
          </div>
        </>
      )}

      {/* Banks asking for re-approval. Distinct from the expired banner: these
          connections are still 'active' and still serving cached balances, so
          nothing else on the page looks wrong. */}
      {!loading && (() => {
        const needing = (accounts || []).filter(a => a.auth_required && !a.connection_expired);
        if (needing.length === 0) return null;
        // One entry per connection. Approving again does not clear a connection
        // the bank blocks on its own site, so those get their own steps.
        // Those go last in the map, so they win when a connection has both.
        const ordered = [...needing.filter(a => !needsBankSite(a)), ...needing.filter(needsBankSite)];
        const byConnection = new Map(ordered.map(a => [String(a.provider_connection_id ?? a.id), a]));
        const blocked = [...byConnection.values()].filter(needsBankSite);
        const toApprove = [...byConnection.values()].filter(a => !needsBankSite(a));
        return (
          <>
            {blocked.map(acc => {
              const bank = acc.bank_name || t('bank_action_default_bank');
              const site = bankSiteUrl(acc.bank_name);
              return (
                <div key={acc.id} id={bankActionId(acc)} data-testid="bank-action-banner" className="mb-3 flex items-start gap-3 p-3 rounded-xl bg-orange-500/10 border border-orange-500/20">
                  <AlertTriangle size={18} className="text-orange-400 flex-shrink-0 mt-0.5" />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-orange-400 font-medium">{t('bank_action_title', { bank })}</p>
                    {acc.connection_message && (
                      <p className="text-xs text-orange-400 mt-1 break-words">{t('bank_action_message', { message: acc.connection_message })}</p>
                    )}
                    <ol className="mt-1 list-decimal list-inside text-xs text-orange-400/80 space-y-0.5">
                      <li>{t('bank_action_step_login', { bank })}</li>
                      <li>{t('bank_action_step_accept')}</li>
                      <li>{t('bank_action_step_return')}</li>
                    </ol>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {site && (
                        <a href={site} target="_blank" rel="noopener noreferrer" className="text-xs font-medium px-3 py-1.5 rounded-lg bg-orange-500/20 text-orange-400 hover:bg-orange-500/30 transition-colors">
                          {t('bank_action_open', { bank })}
                        </a>
                      )}
                      <button onClick={() => reconnectAccount(acc.id)} className="text-xs font-medium px-3 py-1.5 rounded-lg border border-orange-500/30 text-orange-400 hover:bg-orange-500/10 transition-colors">
                        {t('bank_action_done')}
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
            {toApprove.length > 0 && (
              <div className="mb-3 flex items-center gap-3 p-3 rounded-xl bg-orange-500/10 border border-orange-500/20">
                <AlertTriangle size={18} className="text-orange-400 flex-shrink-0" />
                <div className="flex-1 min-w-0">
                  <p className="text-sm text-orange-400 font-medium">{t('auth_required_title')}</p>
                  <p className="text-xs text-orange-400/70">{t('auth_required_desc', { count: toApprove.length })}</p>
                </div>
                <button
                  onClick={() => reconnectAccount(toApprove[0].id)}
                  className="flex-shrink-0 text-xs font-medium px-3 py-1.5 rounded-lg bg-orange-500/20 text-orange-400 hover:bg-orange-500/30 transition-colors"
                >
                  {t('reconnect')}
                </button>
              </div>
            )}
          </>
        );
      })()}

      {/* Expired connections banner */}
      {!loading && (connections || []).some(c => c.status === 'expired') && (
        <div className="mb-3 flex items-center gap-3 p-3 rounded-xl bg-red-500/10 border border-red-500/20">
          <AlertTriangle size={18} className="text-red-400 flex-shrink-0" />
          <div className="flex-1 min-w-0">
            <p className="text-sm text-red-400 font-medium">{t('connection_expired_title')}</p>
            <p className="text-xs text-red-400/70">{t('connection_expired_desc')}</p>
          </div>
          <button
            onClick={connectBank}
            className="flex-shrink-0 text-xs font-medium px-3 py-1.5 rounded-lg bg-red-500/20 text-red-400 hover:bg-red-500/30 transition-colors"
          >
            {t('reconnect')}
          </button>
        </div>
      )}


      {loading ? (
        <div className="text-center text-muted py-8">Loading...</div>
      ) : allAccounts.length === 0 && (connections || []).length === 0 ? (
        <div className="bg-surface rounded-xl border border-border p-8 text-center">
          <Landmark className="mx-auto text-muted mb-3" size={32} />
          <p className="text-muted text-sm mb-2">{t('no_accounts')}</p>
          <button
            onClick={() => setAddMode('choose')}
            className="inline-flex items-center gap-2 text-sm font-medium px-4 py-2 rounded-lg transition-colors bg-accent-500 text-black"
          >
            <Plus size={14} />
            {t('add_account')}
          </button>
        </div>
      ) : (
        <div className="space-y-2 sm:space-y-3">
          {(() => {
            // Group coinbase/binance accounts under collapsible providers
            const GROUPED_PROVIDERS = new Set(['coinbase', 'binance']);
            const grouped: Record<string, typeof filteredAccounts> = {};
            const ungrouped: typeof filteredAccounts = [];
            for (const acc of filteredAccounts) {
              if (GROUPED_PROVIDERS.has(acc.provider)) {
                (grouped[acc.provider] ||= []).push(acc);
              } else {
                ungrouped.push(acc);
              }
            }

            const toggleGroup = (key: string) => setExpandedGroups(prev => {
              const next = new Set(prev);
              next.has(key) ? next.delete(key) : next.add(key);
              return next;
            });

            const providerLabel: Record<string, string> = { coinbase: 'Coinbase', binance: 'Binance' };
            const syncProviderEndpoint: Record<string, string> = { coinbase: `${API}/coinbase/sync`, binance: `${API}/binance/sync` };

            const syncProviderGroup = async (provider: string, e: React.MouseEvent) => {
              e.stopPropagation();
              setSyncingGroup(provider);
              try {
                const res = await authFetch(syncProviderEndpoint[provider], { method: 'POST' });
                const data = await res.json();
                if (data.accounts?.length && accounts) {
                  const existingIds = new Set(accounts.map(a => a.id));
                  const newAccs = data.accounts.filter((a: any) => !existingIds.has(a.id));
                  const updatedAccs = data.accounts.filter((a: any) => existingIds.has(a.id));
                  setAccounts([
                    ...accounts.map(a => {
                      const upd = updatedAccs.find((u: any) => u.id === a.id);
                      return upd ? { ...a, ...upd } : a;
                    }),
                    ...newAccs,
                  ]);
                } else {
                  refetchAll();
                }
              } catch { /* ignore */ }
              finally { setSyncingGroup(null); }
            };

            const groupCards = Object.entries(grouped).map(([provider, rawAccs]) => {
              // Filter near-zero wallets, sort by EUR fiat value descending
              const accs = rawAccs
                .filter(a => Math.abs(a.balance || 0) >= 0.01)
                .sort((a, b) => (b.balance_native || 0) - (a.balance_native || 0));
              if (accs.length === 0) return null;
              const expanded = expandedGroups.has(provider);
              const totalEur = accs.reduce((s, a) => s + accountEurValue(a), 0);
              return (
                <div key={`group-${provider}`} className="bg-surface rounded-xl border border-border overflow-hidden">
                  <button
                    onClick={() => toggleGroup(provider)}
                    className="w-full flex items-center justify-between p-2.5 sm:px-4 sm:py-2.5 hover:bg-surface-hover transition-colors"
                  >
                    <div className="flex items-center gap-2">
                      {expanded ? <ChevronDown size={16} className="text-muted" /> : <ChevronRight size={16} className="text-muted" />}
                      <span className="font-medium text-sm sm:text-base">{providerLabel[provider] || provider}</span>
                      <span className="text-xs text-muted">{accs.length} token{accs.length > 1 ? 's' : ''}</span>
                    </div>
                    <div className="flex items-center gap-2 sm:mr-[88px]">
                      {totalEur > 0 && (
                        <span className="text-sm sm:text-base font-semibold text-accent-400">
                          {allBalancesHidden ? <span className="amount-masked">{formatCurrency(totalEur)}</span> : formatCurrency(totalEur)}
                        </span>
                      )}
                      <button
                        onClick={(e) => syncProviderGroup(provider, e)}
                        disabled={syncingGroup === provider}
                        className="text-muted hover:text-white transition-colors p-1 disabled:opacity-50"
                        title="Sync"
                      >
                        <RefreshCw size={14} className={syncingGroup === provider ? 'animate-spin' : ''} />
                      </button>
                    </div>
                  </button>
                  {expanded && (
                    <div className="border-t border-border divide-y divide-border">
                      {accs.map(acc => {
                        return (
                          <div key={acc.id} className="px-2.5 sm:px-4 py-2 sm:py-2 flex items-center justify-between gap-2 hover:bg-surface-hover/50">
                            <div className="flex items-center gap-2 min-w-0 flex-1">
                              {acc.currency && acc.currency !== 'EUR' && (
                                <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-amber-500/10 text-amber-400 flex-shrink-0">{acc.currency}</span>
                              )}
                              <span className="text-sm truncate">{cleanCryptoName(acc.custom_name || acc.name)}</span>
                            </div>
                            <div className="flex items-center gap-1 flex-shrink-0">
                              <div className="text-right">
                                {(acc.balance_native ?? 0) > 0 && (
                                  <span className="text-sm font-medium text-accent-400 whitespace-nowrap">
                                    {acc.hidden || allBalancesHidden ? <span className="amount-masked">{formatCurrency(acc.balance_native!)}</span> : formatCurrency(acc.balance_native!)}
                                  </span>
                                )}
                                <span className="text-[10px] text-muted whitespace-nowrap ml-1">
                                  {acc.hidden || allBalancesHidden ? <span className="amount-masked">{formatQuantity(Number(acc.balance || 0))} {acc.currency}</span> : `${formatQuantity(Number(acc.balance || 0))} ${acc.currency || ''}`.trim()}
                                </span>
                              </div>
                              <div className="hidden sm:flex items-center gap-0">
                                <button onClick={() => toggleHidden(acc)} className="text-muted hover:text-white transition-colors p-1" title={acc.hidden ? t('show') : t('hide')}>
                                  {acc.hidden ? <EyeOff size={12} /> : <Eye size={12} />}
                                </button>
                                <button onClick={() => deleteAccount(acc.id)} className="text-muted hover:text-red-400 transition-colors p-1" title={t('delete')}>
                                  <Trash2 size={12} />
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            });

            const accountCards = ungrouped.map(acc => {
            const prov = providerBadge(acc.provider);
            const { text: syncText, isStale } = getRelativeTime(acc.last_sync, t);
            return (
              <div key={acc.id} className="bg-surface rounded-xl border border-border p-2.5 sm:px-4 sm:py-2.5 relative">
                {/* Row 1: Icon + Name + metadata badges + balance + actions (all one line on desktop) */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex-1 min-w-0">
                    {editingId === acc.id ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          value={editName}
                          onChange={e => setEditName(e.target.value)}
                          className="bg-black/30 border border-border rounded px-2 py-1 text-sm w-24 sm:w-36 min-w-0"
                          autoFocus
                          enterKeyHint="done"
                          onKeyDown={e => e.key === 'Enter' && saveEdit(acc.id)}
                          placeholder={t('account_name')}
                        />
                        <select
                          value={editType}
                          onChange={e => setEditType(e.target.value)}
                          className="bg-black/30 border border-border rounded px-2 py-1 text-sm w-24 sm:w-28 min-w-0"
                        >
                          <option value="checking">{t('account_type_checking')}</option>
                          <option value="savings">{t('account_type_savings')}</option>
                          <option value="investment">{t('account_type_investment')}</option>
                          <option value="loan">{t('account_type_loan')}</option>
                        </select>
                        {acc.provider === 'manual' && (
                          <input
                            type="number"
                            step="0.01"
                            value={editBalance}
                            onChange={e => setEditBalance(e.target.value)}
                            className="bg-black/30 border border-border rounded px-2 py-1 text-sm w-24 sm:w-28 text-right min-w-0"
                            onKeyDown={e => e.key === 'Enter' && saveEdit(acc.id)}
                            placeholder="0.00"
                          />
                        )}
                        <button onClick={() => saveEdit(acc.id)} aria-label={t('save')} className="text-green-400 hover:text-green-300 inline-flex items-center justify-center w-8 h-8 flex-shrink-0">
                          <Check size={18} />
                        </button>
                        <button onClick={() => setEditingId(null)} aria-label={t('cancel')} className="text-red-400 hover:text-red-300 inline-flex items-center justify-center w-8 h-8 flex-shrink-0">
                          <X size={18} />
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-1.5 sm:gap-2">
                        <prov.icon size={16} className="text-muted flex-shrink-0" aria-hidden />
                        <p className="font-medium truncate text-sm sm:text-base">{acc.custom_name || acc.name}</p>
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-1 flex-shrink-0">
                    {editingId !== acc.id && (
                      <span
                        className={`text-sm sm:text-base font-semibold text-accent-400 whitespace-nowrap ${acc.provider === 'manual' ? 'cursor-pointer hover:underline' : ''}`}
                        onClick={() => acc.provider === 'manual' && startEdit(acc)}
                        title={acc.provider === 'manual' ? t('update_balance') : undefined}
                      >
                        {isCryptoAccount(acc) ? (
                          <>
                            <span className="block">
                              {acc.hidden || allBalancesHidden ? <span className="amount-masked">{formatCurrency(accountEurValue(acc))}</span> : formatCurrency(accountEurValue(acc))}
                            </span>
                            <span className="block text-[10px] text-muted font-normal">
                              {acc.hidden || allBalancesHidden ? <span className="amount-masked">{formatQuantity(Number(acc.balance || 0))} {acc.currency}</span> : `${formatQuantity(Number(acc.balance || 0))} ${acc.currency || ''}`.trim()}
                            </span>
                          </>
                        ) : (
                          acc.hidden || allBalancesHidden ? <span className="amount-masked">{formatBalance(acc.balance, acc.currency)}</span> : formatBalance(acc.balance, acc.currency)
                        )}
                      </span>
                    )}
                    {/* Desktop: inline action icons */}
                    <div className="hidden sm:flex items-center gap-0 ml-1">
                      <button onClick={() => startEdit(acc)} className="text-muted hover:text-white transition-colors p-1.5" title={t('edit')}>
                        <Pencil size={14} />
                      </button>
                      <button onClick={() => toggleHidden(acc)} className="text-muted hover:text-white transition-colors p-1.5" title={acc.hidden ? t('show') : t('hide')}>
                        {acc.hidden ? <EyeOff size={14} /> : <Eye size={14} />}
                      </button>
                      {acc.provider !== 'manual' && (
                        <button
                          onClick={() => syncAccount(acc.id)}
                          disabled={syncingId === acc.id}
                          className={`transition-colors p-1.5 ${isStale ? 'text-orange-400 hover:text-orange-300' : 'text-muted hover:text-white'} disabled:opacity-50`}
                          title={t('sync')}
                        >
                          <RefreshCw size={14} className={syncingId === acc.id ? 'animate-spin' : ''} />
                        </button>
                      )}
                      {acc.type === 'checking' && (
                        <button onClick={() => openCsvImport(acc.id)} className="text-muted hover:text-accent-400 transition-colors p-1.5" title={t('nav_import')}>
                          <Upload size={14} />
                        </button>
                      )}
                      <button onClick={() => deleteAccount(acc.id)} className="text-muted hover:text-red-400 transition-colors p-1.5" title={t('delete')}>
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                </div>

                {/* Row 2: Tags + sync status + overflow menu (mobile) */}
                <div className="flex items-center justify-between mt-0.5">
                  <div className="flex items-center gap-1 sm:gap-1.5 flex-wrap min-w-0">
                    {acc.bank_name && (
                      <span className="hidden sm:inline-flex text-[10px] px-1.5 py-0.5 rounded-full bg-white/5 text-muted">{acc.bank_name}</span>
                    )}
                    <button
                      onClick={() => cycleType(acc)}
                      className={`text-[10px] px-1.5 py-0.5 rounded-full cursor-pointer hover:ring-1 hover:ring-white/20 transition-all ${typeBadgeColor(acc.type)}`}
                    >
                      {t(`account_type_${acc.type || 'checking'}`)}
                    </button>
                    {acc.type === 'investment' && acc.subtype && (
                      <button
                        onClick={() => cycleSubtype(acc)}
                        className={`text-[10px] px-1.5 py-0.5 rounded-full cursor-pointer hover:ring-1 hover:ring-white/20 transition-all ${subtypeBadgeColor(acc.subtype)}`}
                      >
                        {t(`account_subtype_${acc.subtype}`, acc.subtype)}
                      </button>
                    )}
                    <button
                      onClick={() => cycleUsage(acc)}
                      className={`text-[10px] px-1.5 py-0.5 rounded-full cursor-pointer hover:ring-1 hover:ring-white/20 transition-all ${acc.usage === 'professional' ? 'bg-green-500/20 text-green-400' : 'bg-white/5 text-muted'}`}
                    >
                      {t(`account_usage_${acc.usage || 'personal'}`)}
                    </button>
                    {acc.currency && acc.currency !== 'EUR' && (
                      <span className="hidden sm:inline-flex text-[10px] px-1.5 py-0.5 rounded-full bg-amber-500/10 text-amber-400">{acc.currency}</span>
                    )}
                    {acc.blockchain_address && (
                      <span className="hidden sm:inline text-[10px] text-muted font-mono">{acc.blockchain_address.slice(0, 6)}...{acc.blockchain_address.slice(-4)}</span>
                    )}
                    {!acc.blockchain_address && acc.account_number && (
                      <span className="hidden sm:inline text-[10px] text-muted font-mono">
                        {acc.hidden || allBalancesHidden ? <span className="amount-masked">{maskNumber(acc.account_number)}</span> : maskNumber(acc.account_number)}
                      </span>
                    )}
                    {!acc.blockchain_address && !acc.account_number && acc.iban && (
                      <span className="hidden sm:inline text-[10px] text-muted font-mono">
                        {acc.hidden || allBalancesHidden ? <span className="amount-masked">{maskNumber(acc.iban)}</span> : maskNumber(acc.iban)}
                      </span>
                    )}
                    {acc.connection_expired ? (
                      <button
                        onClick={() => connectBank()}
                        className="text-[10px] px-1.5 py-0.5 rounded-full bg-red-500/20 text-red-400 hover:bg-red-500/30 transition-colors flex items-center gap-1"
                      >
                        <AlertTriangle size={10} />
                        {t('sync_expired')}
                      </button>
                    ) : (acc.sca_required || acc.auth_required) ? (
                      <>
                      <button
                        onClick={() => {
                          const steps = needsBankSite(acc) ? document.getElementById(bankActionId(acc)) : null;
                          if (steps) steps.scrollIntoView({ behavior: 'smooth', block: 'center' });
                          else reconnectAccount(acc.id);
                        }}
                        className="text-[10px] px-1.5 py-0.5 rounded-full bg-orange-500/20 text-orange-400 hover:bg-orange-500/30 transition-colors flex items-center gap-1"
                      >
                        <AlertTriangle size={10} />
                        {t(needsBankSite(acc) ? 'bank_action_badge' : 'sca_required')}
                      </button>
                      {acc.data_as_of && (
                        <span className="text-[10px] text-muted whitespace-nowrap">
                          {t('bank_data_as_of', { date: new Date(acc.data_as_of.replace(' ', 'T')).toLocaleDateString(lang) })}
                        </span>
                      )}
                      </>
                    ) : acc.provider !== 'manual' ? (
                      <>
                        <span className={`inline-block w-1.5 h-1.5 rounded-full flex-shrink-0 ${isStale ? 'bg-red-500' : 'bg-green-500'}`} />
                        <span className="text-[10px] text-muted whitespace-nowrap">{syncText}</span>
                      </>
                    ) : null}
                  </div>

                  {/* Mobile: ⋮ overflow menu */}
                  <div className="sm:hidden relative flex-shrink-0">
                    <button
                      onClick={() => setOverflowMenuId(overflowMenuId === acc.id ? null : acc.id)}
                      className="text-muted hover:text-white transition-colors p-1.5"
                    >
                      <MoreVertical size={16} />
                    </button>
                    {overflowMenuId === acc.id && (
                      <>
                        <div className="fixed inset-0 z-40" onClick={() => setOverflowMenuId(null)} />
                        <div className="absolute right-0 top-full mt-1 bg-surface border border-border rounded-xl shadow-lg z-50 py-1 min-w-[160px]">
                          <button onClick={() => { startEdit(acc); setOverflowMenuId(null); }} className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-white hover:bg-white/5">
                            <Pencil size={14} className="text-muted" /> {t('edit')}
                          </button>
                          <button onClick={() => { toggleHidden(acc); setOverflowMenuId(null); }} className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-white hover:bg-white/5">
                            {acc.hidden ? <Eye size={14} className="text-muted" /> : <EyeOff size={14} className="text-muted" />}
                            {acc.hidden ? t('show') : t('hide')}
                          </button>
                          {acc.provider !== 'manual' && (
                            <button
                              onClick={() => { syncAccount(acc.id); setOverflowMenuId(null); }}
                              disabled={syncingId === acc.id}
                              className={`w-full flex items-center gap-3 px-4 py-2.5 text-sm hover:bg-white/5 ${isStale ? 'text-orange-400' : 'text-white'}`}
                            >
                              <RefreshCw size={14} className={`${isStale ? 'text-orange-400' : 'text-muted'} ${syncingId === acc.id ? 'animate-spin' : ''}`} /> {t('sync')}
                            </button>
                          )}
                          {acc.type === 'checking' && (
                            <button onClick={() => openCsvImport(acc.id)} className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-white hover:bg-white/5">
                              <Upload size={14} className="text-muted" /> {t('nav_import')}
                            </button>
                          )}
                          <button onClick={() => { deleteAccount(acc.id); setOverflowMenuId(null); }} className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-red-400 hover:bg-white/5">
                            <Trash2 size={14} /> {t('delete')}
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                </div>

              </div>
            );
            });

            return [...groupCards.filter(Boolean), ...accountCards];
          })()}
        </div>
      )}
      <ConfirmDialog
        open={!!confirmAction}
        title={t('delete')}
        message={confirmAction?.message || ''}
        variant="danger"
        onConfirm={() => confirmAction?.onConfirm()}
        onCancel={() => setConfirmAction(null)}
      />

      {/* Hidden CSV file input */}
      <input
        ref={csvFileRef}
        type="file"
        accept=".csv,.txt,.tsv"
        className="hidden"
        onChange={e => {
          const f = e.target.files?.[0];
          if (f) handleCsvFile(f);
          e.target.value = '';
        }}
      />

      {/* CSV Import Modal */}
      {importAccountId && (csvRows.length > 0 || csvError || csvResult || csvBatches.length > 0) && (
        <>
          <div className="fixed inset-0 bg-black/60 z-50" onClick={() => setImportAccountId(null)} />
          <div className="fixed inset-x-4 top-[10%] max-w-lg mx-auto bg-surface border border-border rounded-2xl z-50 overflow-hidden max-h-[80vh] flex flex-col">
            {/* Header */}
            <div className="flex items-center gap-3 px-4 py-3 border-b border-border/50">
              <FileText size={18} className="text-accent-400" />
              <div className="flex-1 min-w-0">
                <div className="text-sm font-medium">{t('nav_import')}</div>
                <div className="text-[11px] text-muted truncate">
                  {(accounts || []).find(a => a.id === importAccountId)?.name} — {csvFileName}
                  {csvFormat && <span className="ml-1 text-accent-400/60">({csvFormat})</span>}
                </div>
              </div>
              <button onClick={() => setImportAccountId(null)} className="text-muted hover:text-white p-1">
                <X size={16} />
              </button>
            </div>

            {/* Account mismatch warning */}
            {csvAccountName && (() => {
              const targetAcc = (accounts || []).find(a => a.id === importAccountId);
              const targetName = (targetAcc?.name || '').toUpperCase();
              const csvName = csvAccountName.toUpperCase();
              const matches = targetName.includes(csvName) || csvName.includes(targetName) ||
                targetName.split(' ').some(w => w.length > 3 && csvName.includes(w));
              return !matches ? (
                <div className="flex items-center gap-2 px-4 py-2 bg-orange-500/10 text-xs text-orange-400">
                  <AlertTriangle size={14} className="flex-shrink-0" />
                  <span>CSV: <strong>{csvAccountName}</strong> — account: <strong>{targetAcc?.name}</strong></span>
                </div>
              ) : null;
            })()}

            {/* Error */}
            {csvError && (
              <div className="flex items-center gap-2 px-4 py-2 bg-red-500/10 text-sm text-red-400">
                <AlertTriangle size={14} /> {csvError}
              </div>
            )}

            {/* Result */}
            {csvResult ? (
              <div className="p-6 text-center">
                <Check size={32} className="mx-auto text-green-400 mb-2" />
                <div className="text-sm font-medium mb-1">
                  {csvResult.imported} imported, {csvResult.skipped} skipped
                </div>
                <div className="text-xs text-muted mb-3">{csvResult.total} rows processed</div>
                <div className="flex items-center justify-center gap-4">
                  <button onClick={() => setImportAccountId(null)} className="text-xs text-accent-400 hover:text-accent-300">
                    {t('confirm')}
                  </button>
                  {csvResult.batch_id && csvResult.imported > 0 && (
                    <button
                      onClick={() => { undoCsvBatch(csvResult.batch_id!); setCsvResult(null); setCsvRows([]); }}
                      className="text-xs text-red-400 hover:text-red-300"
                    >
                      Undo import
                    </button>
                  )}
                </div>
              </div>
            ) : csvRows.length > 0 && csvSummary ? (
              <>
                {/* Summary stats */}
                <div className="grid grid-cols-4 gap-2 px-4 py-3 border-b border-border/50 bg-surface-hover/30">
                  <div className="text-center">
                    <div className="text-[10px] text-muted">{t('transactions')}</div>
                    <div className="text-sm font-bold">{csvSummary.count}</div>
                  </div>
                  <div className="text-center">
                    <div className="text-[10px] text-muted">{t('period')}</div>
                    <div className="text-xs font-bold">{csvSummary.from} → {csvSummary.to}</div>
                  </div>
                  <div className="text-center">
                    <div className="text-[10px] text-green-400">{t('revenue')}</div>
                    <div className="text-xs font-bold font-mono text-green-400">{fmtCsv(csvSummary.income)}</div>
                  </div>
                  <div className="text-center">
                    <div className="text-[10px] text-red-400">{t('expenses')}</div>
                    <div className="text-xs font-bold font-mono text-red-400">{fmtCsv(csvSummary.expenses)}</div>
                  </div>
                </div>

                {/* Rows preview */}
                <div className="flex-1 overflow-y-auto min-h-0">
                  {csvRows.slice(0, 100).map((row, i) => (
                    <div key={i} className="flex items-center gap-2 px-4 py-1.5 text-xs border-b border-border/10 hover:bg-surface-hover/30">
                      <span className="text-muted w-[70px] flex-shrink-0">{row.date}</span>
                      <span className="truncate flex-1 min-w-0">{row.label}</span>
                      <span className={`font-mono flex-shrink-0 ${row.amount >= 0 ? 'text-green-400' : 'text-red-400'}`}>
                        {fmtCsv(row.amount)}
                      </span>
                    </div>
                  ))}
                  {csvRows.length > 100 && (
                    <div className="text-center text-xs text-muted py-2">+{csvRows.length - 100} more...</div>
                  )}
                </div>

                {/* Import button */}
                <div className="p-3 border-t border-border/50">
                  <button
                    onClick={handleCsvImport}
                    disabled={csvImporting}
                    className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-accent-500 text-white rounded-lg text-sm font-medium hover:bg-accent-600 transition-colors disabled:opacity-50"
                  >
                    {csvImporting ? (
                      <span className="animate-pulse">{t('loading')}</span>
                    ) : (
                      <><Check size={16} /> {t('confirm')} — {csvSummary.count} transactions</>
                    )}
                  </button>
                </div>
              </>
            ) : null}

            {/* Past import batches + upload button */}
            {!csvResult && csvRows.length === 0 && (
              <div className="p-4 space-y-2">
                <button
                  onClick={() => csvFileRef.current?.click()}
                  className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-accent-500/15 text-accent-400 rounded-lg text-sm font-medium hover:bg-accent-500/25 transition-colors"
                >
                  <Upload size={16} /> {t('upload')} CSV
                </button>
                {csvBatches.length > 0 && (
                  <>
                    <div className="text-xs text-muted mt-3 mb-1">Past imports</div>
                    {csvBatches.map(b => (
                      <div key={b.batch_id} className="flex items-center gap-2 px-3 py-2 rounded-lg bg-surface-hover/50 text-xs">
                        <span className="text-muted">{b.from_date} → {b.to_date}</span>
                        <span className="font-medium">{b.count} tx</span>
                        <button
                          onClick={() => undoCsvBatch(b.batch_id)}
                          className="ml-auto text-red-400 hover:text-red-300"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    ))}
                  </>
                )}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
