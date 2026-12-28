/**
 * Small localStorage cache for non-financial data that should survive closing
 * the tab. Balances and history stay in sessionStorage.
 */
export function readDeviceCache<T>(key: string, maxAgeMs = Infinity): T | null {
  try {
    const entry = JSON.parse(localStorage.getItem(key) || 'null');
    if (!entry || typeof entry.savedAt !== 'number') return null;
    const age = Date.now() - entry.savedAt;
    return age >= 0 && age < maxAgeMs ? entry.value ?? null : null;
  } catch {
    return null;
  }
}

export function writeDeviceCache(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify({ value, savedAt: Date.now() }));
  } catch {
    // Storage full or blocked: the next load fetches again.
  }
}
