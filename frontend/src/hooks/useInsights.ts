import { useCallback, useEffect, useRef, useState } from 'react';
import { API } from '../config';
import { resetDemoInsights } from '../demo/insights';
import { useAuthFetch } from '../useApi';
import type { Generation, InsightScope } from '../lib/insights/types';

/** Stored generations for a scope and month. Only `generate` ever asks for a new one. */
export function useInsights(scope: InsightScope, month: string) {
  const authFetch = useAuthFetch();
  const [generations, setGenerations] = useState<Generation[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [generatingKey, setGeneratingKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const key = `${scope}|${month}`;
  const current = useRef(key);
  current.current = key;
  // Set at once, unlike state, so that a double click cannot start a second run.
  const running = useRef(false);

  // Declared before the first load, so that the demo page opens empty. No effect on real accounts.
  useEffect(() => resetDemoInsights(), []);

  const load = useCallback(async () => {
    const res = await authFetch(`${API}/insights?scope=${scope}&month=${month}`);
    if (!res.ok) throw new Error();
    const body = await res.json();
    if (current.current === `${scope}|${month}`) setGenerations(body.generations ?? []);
  }, [authFetch, scope, month]);

  useEffect(() => {
    setGenerations([]);
    setSelectedId(null);
    setError(null);
    load().catch(() => setError('load'));
  }, [load]);

  const generate = async () => {
    if (running.current) return;
    running.current = true;
    setGeneratingKey(key);
    setError(null);
    try {
      const res = await authFetch(`${API}/insights`, { method: 'POST', body: JSON.stringify({ scope, month }) });
      const body = await res.json();
      if (current.current !== key) return;
      if (!res.ok) { setError(body.error || 'generic'); return; }
      setGenerations((list) => [body.generation, ...list]);
      setSelectedId(null);
    } catch {
      if (current.current === key) setError('generic');
    } finally {
      running.current = false;
      setGeneratingKey(null);
    }
  };

  const dismiss = async (transactionId: number) => {
    try {
      const res = await authFetch(`${API}/insights/dismissals`, { method: 'POST', body: JSON.stringify({ transaction_id: transactionId }) });
      if (!res.ok) throw new Error();
      await load();
    } catch {
      setError('generic');
    }
  };

  return {
    generations,
    shown: generations.find((g) => g.id === selectedId) ?? generations[0] ?? null,
    select: setSelectedId,
    generate,
    generating: generatingKey !== null,
    dismiss,
    error,
  };
}
