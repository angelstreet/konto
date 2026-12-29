import { createContext, useContext, useState, useEffect, useMemo, ReactNode } from 'react';
import { API } from './config';
import { useApi } from './useApi';
import { activeFirst } from './lib/company';

type Scope = 'all' | 'personal' | 'pro' | number;

interface Company {
  id: number;
  name: string;
  ceased_at: string | null;
}

interface FilterContextValue {
  scope: Scope;
  setScope: (s: Scope) => void;
  appendScope: (url: string) => string;
  companies: Company[];
  refetchCompanies: () => Promise<void>;
}

const FilterContext = createContext<FilterContextValue>({
  scope: 'all',
  setScope: () => {},
  appendScope: (url) => url,
  companies: [],
  refetchCompanies: async () => {},
});

export function useFilter() {
  return useContext(FilterContext);
}

function readScope(): Scope {
  const stored = localStorage.getItem('konto_scope');
  if (!stored || stored === 'all') return 'all';
  if (stored === 'personal') return 'personal';
  if (stored === 'pro') return 'pro';
  const num = parseInt(stored, 10);
  return isNaN(num) ? 'all' : num;
}

export function FilterProvider({ children }: { children: ReactNode }) {
  const [scope, setScopeState] = useState<Scope>(readScope);
  const { data: rawCompanies, refetch: refetchCompanies } = useApi<any[]>(API + "/companies");

  const companies = useMemo(() => {
    if (!rawCompanies || !Array.isArray(rawCompanies)) return [];
    return activeFirst(rawCompanies.map((c: any) => ({ id: c.id, name: c.name, ceased_at: c.ceased_at ?? null })));
  }, [rawCompanies]);

  // Validate stored scope — if company_id doesn't exist, fallback
  useEffect(() => {
    if (companies.length > 0) {
      const current = readScope();
      if (typeof current === 'number' && !companies.some(c => c.id === current)) {
        setScopeState('all');
        localStorage.setItem('konto_scope', 'all');
      }
    }
  }, [companies]);

  const setScope = (s: Scope) => {
    localStorage.setItem('konto_scope', String(s));
    setScopeState(s);
  };

  const appendScope = (url: string): string => {
    if (scope === 'all') return url;
    const sep = url.includes('?') ? '&' : '?';
    if (scope === 'personal') return `${url}${sep}usage=personal`;
    if (scope === 'pro') return `${url}${sep}usage=professional`;
    return `${url}${sep}company_id=${scope}`;
  };

  return (
    <FilterContext.Provider value={{ scope, setScope, appendScope, companies, refetchCompanies }}>
      {children}
    </FilterContext.Provider>
  );
}
