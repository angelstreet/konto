import { createContext, useContext, useState, useEffect, ReactNode, useCallback, useRef } from 'react';
import { useAuth } from '@clerk/clerk-react';
import { API } from './config';
import { formatCurrencyAmount } from './lib/money';
import { readDeviceCache, writeDeviceCache } from './lib/deviceCache';
import { isSandbox } from './sandbox';

export interface UserPreferences {
  onboarded: number;
  display_currency: string;
  crypto_display: string;
  kozy_enabled: number;
  hide_crypto: number;
}

interface PreferencesContextType {
  prefs: UserPreferences | null;
  loading: boolean;
  refresh: () => void;
  update: (partial: Partial<UserPreferences>) => Promise<void>;
  formatCurrency: (amount: number, fromCurrency?: string) => string;
  /** Same as formatCurrency but without cents — for tables and charts. */
  formatCurrencyRounded: (amount: number, fromCurrency?: string) => string;
  convertToDisplay: (amount: number, fromCurrency?: string) => number;
  /** Units per EUR, including crypto when the API provides them. */
  rates: Record<string, number>;
}

const PreferencesContext = createContext<PreferencesContextType>({
  prefs: null,
  loading: true,
  refresh: () => {},
  update: async () => {},
  formatCurrency: (n) => formatCurrencyAmount(n, 'EUR'),
  formatCurrencyRounded: (n) => formatCurrencyAmount(n, 'EUR', { maximumFractionDigits: 0 }),
  convertToDisplay: (n) => n,
  rates: { EUR: 1, USD: 1.08, GBP: 0.86, CHF: 0.94, CAD: 1.47, JPY: 162, XOF: 655.957 },
});

export function usePreferences() {
  return useContext(PreferencesContext);
}

const DEFAULT_PREFERENCES: UserPreferences = {
  onboarded: 1,
  display_currency: 'EUR',
  crypto_display: 'native',
  kozy_enabled: 0,
  hide_crypto: 0,
};

function normalizePreferences(input: any): UserPreferences {
  return {
    ...DEFAULT_PREFERENCES,
    ...(input || {}),
  };
}

// Exchange rates cache (EUR-based: 1 EUR = X units)
/**
 * Units of each currency per 1 EUR. Only a fallback — live ECB rates are
 * fetched from /api/fx-rates on mount, since a hardcoded table drifts.
 */
const FALLBACK_RATES: Record<string, number> = { EUR: 1, USD: 1.08, GBP: 0.86, CHF: 0.94, CAD: 1.47, JPY: 162, XOF: 655.957 };

const RATES_CACHE_KEY = 'konto_fx_rates_v2';
const RATES_MAX_AGE = 12 * 60 * 60 * 1000; // the ECB publishes once per working day

const clerkEnabled = !!import.meta.env.VITE_CLERK_PUBLISHABLE_KEY;

async function getHeaders(getToken?: () => Promise<string | null>): Promise<Record<string, string>> {
  const headers: Record<string, string> = {};
  if (clerkEnabled && getToken) {
    const token = await getToken();
    if (token) headers['Authorization'] = `Bearer ${token}`;
  }
  return headers;
}

export function PreferencesProvider({ children }: { children: ReactNode }) {
  let getToken: (() => Promise<string | null>) | undefined;
  let userId = 'local';
  if (clerkEnabled) {
    try { const auth = useAuth(); getToken = auth.getToken; userId = auth.userId || 'local'; } catch {}
  }
  const prefsKey = `konto_prefs:${isSandbox() ? 'sandbox' : userId}`;

  // The whole app waits for the preferences, so start from the last known ones
  // and refresh them in the background.
  const [cachedPrefs] = useState(() => {
    const cached = readDeviceCache<UserPreferences>(prefsKey);
    return cached?.onboarded ? normalizePreferences(cached) : null;
  });
  const [prefs, setPrefs] = useState<UserPreferences | null>(cachedPrefs || DEFAULT_PREFERENCES);
  const [loading, setLoading] = useState(!cachedPrefs);
  const [rates, setRates] = useState<Record<string, number>>(
    () => ({ ...FALLBACK_RATES, ...readDeviceCache<Record<string, number>>(RATES_CACHE_KEY) }),
  );
  // Counts edits, so a refresh that started before one cannot undo it.
  const editsRef = useRef(0);
  const getTokenRef = useRef(getToken);
  getTokenRef.current = getToken;

  const fetchPrefs = useCallback(() => {
    const edits = editsRef.current;
    getHeaders(getTokenRef.current).then(headers =>
      fetch(`${API}/preferences`, { headers })
        .then(async r => {
          const data = await r.json().catch(() => null);
          if (!r.ok) throw new Error('preferences_fetch_failed');
          return data;
        })
        .then(data => {
          if (edits === editsRef.current) {
            const fresh = normalizePreferences(data);
            setPrefs(fresh);
            writeDeviceCache(prefsKey, fresh);
          }
          setLoading(false);
        })
        .catch(() => {
          if (!cachedPrefs) setPrefs(DEFAULT_PREFERENCES);
          setLoading(false);
        })
    );
  }, [prefsKey, cachedPrefs]);

  useEffect(() => { fetchPrefs(); }, [fetchPrefs]);

  // Live EUR reference rates; keeps the fallback for anything the feed omits.
  // Needs the auth header like every other /api call — Clerk guards /api/*.
  useEffect(() => {
    if (readDeviceCache(RATES_CACHE_KEY, RATES_MAX_AGE)) return;
    let cancelled = false;
    getHeaders(getTokenRef.current).then(headers =>
      fetch(`${API}/fx-rates`, { headers })
        .then(r => (r.ok ? r.json() : null))
        .then(data => {
          if (cancelled || !data?.rates || Object.keys(data.rates).length === 0) return;
          setRates({ ...FALLBACK_RATES, ...data.rates });
          if (!isSandbox()) writeDeviceCache(RATES_CACHE_KEY, data.rates);
        })
        .catch(() => {})
    );
    return () => { cancelled = true; };
  }, []);

  const update = async (partial: Partial<UserPreferences>) => {
    editsRef.current++;
    const headers = await getHeaders(getTokenRef.current);
    try {
      const res = await fetch(`${API}/preferences`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(partial),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error('preferences_update_failed');
      const saved = normalizePreferences(data);
      setPrefs(saved);
      writeDeviceCache(prefsKey, saved);
    } catch {
      setPrefs(prev => normalizePreferences({ ...(prev || DEFAULT_PREFERENCES), ...partial }));
    }
  };

  const convertToDisplay = useCallback((amount: number, fromCurrency?: string) => {
    const displayCur = prefs?.display_currency || 'EUR';
    const from = fromCurrency || 'EUR';
    if (from === displayCur) return amount;
    const inEur = from === 'EUR' ? amount : amount / (rates[from] || 1);
    return displayCur === 'EUR' ? inEur : inEur * (rates[displayCur] || 1);
  }, [prefs?.display_currency, rates]);

  const formatCurrency = useCallback((amount: number, fromCurrency?: string) => {
    const displayCur = prefs?.display_currency || 'EUR';
    const converted = convertToDisplay(amount, fromCurrency);
    return formatCurrencyAmount(converted, displayCur);
  }, [prefs?.display_currency, convertToDisplay]);

  const formatCurrencyRounded = useCallback((amount: number, fromCurrency?: string) => {
    const displayCur = prefs?.display_currency || 'EUR';
    const converted = convertToDisplay(amount, fromCurrency);
    return formatCurrencyAmount(converted, displayCur, { maximumFractionDigits: 0 });
  }, [prefs?.display_currency, convertToDisplay]);

  return (
    <PreferencesContext.Provider value={{ prefs, loading, refresh: fetchPrefs, update, formatCurrency, formatCurrencyRounded, convertToDisplay, rates }}>
      {children}
    </PreferencesContext.Provider>
  );
}
