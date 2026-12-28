import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readDeviceCache, writeDeviceCache } from '../../frontend/src/lib/deviceCache';

let store: Map<string, string>;
beforeEach(() => {
  store = new Map();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) });
  vi.useFakeTimers();
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('device cache', () => {
  it('returns the value until it is too old', () => {
    writeDeviceCache('k', { CHF: 0.9 });
    vi.advanceTimersByTime(999);
    expect(readDeviceCache('k', 1000)).toEqual({ CHF: 0.9 });
    vi.advanceTimersByTime(1);
    expect(readDeviceCache('k', 1000)).toBeNull();
    expect(readDeviceCache('k')).toEqual({ CHF: 0.9 });
  });

  it('ignores missing, damaged and foreign entries', () => {
    store.set('bad', '{');
    store.set('foreign', '{"CHF":1}');
    for (const k of ['missing', 'bad', 'foreign']) expect(readDeviceCache(k)).toBeNull();
  });

  it('works without storage', () => {
    vi.stubGlobal('localStorage', { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('full'); } });
    expect(() => writeDeviceCache('k', 1)).not.toThrow();
    expect(readDeviceCache('k')).toBeNull();
  });
});
