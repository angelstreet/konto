import { useSyncExternalStore } from 'react';
import { BASE_PATH } from '../config';

/** A build of the app. `id` changes with the code, `label` is what people read. */
export interface AppVersion { id: string; label: string }
export type UpdateStatus = 'idle' | 'checking' | 'current' | 'available' | 'updating' | 'failed';

declare const __APP_VERSION__: AppVersion;
export const APP_VERSION: AppVersion = typeof __APP_VERSION__ === 'undefined' ? { id: 'dev', label: 'dev' } : __APP_VERSION__;

const RECHECK_AFTER_MS = 15 * 60_000;
const INSTALL_TIMEOUT_MS = 60_000;

let status: UpdateStatus = 'idle';
let lastCheck = 0;
const listeners = new Set<() => void>();

function setStatus(next: UpdateStatus) {
  status = next;
  listeners.forEach(notify => notify());
}

export const getUpdateStatus = () => status;

/** Compares this build with the one on the server (`version.json`, written by the build and never cached). */
export async function checkForUpdate(): Promise<void> {
  if (status === 'checking' || status === 'updating') return;
  const known = status === 'available';
  if (!known) setStatus('checking');
  lastCheck = Date.now();
  try {
    const res = await fetch(`${BASE_PATH}/version.json`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`version.json: ${res.status}`);
    const latest = await res.json() as Partial<AppVersion>;
    if (typeof latest.id !== 'string') throw new Error('version.json: no id');
    // The user may have started the update while this check was running.
    if (getUpdateStatus() !== 'updating') setStatus(latest.id === APP_VERSION.id ? 'current' : 'available');
  } catch {
    // Offline, or a dev server, which has no version.json. An update already found stays offered.
    if (!known) setStatus('failed');
  }
}

function waitUntilActive(worker: ServiceWorker): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('install timeout')), INSTALL_TIMEOUT_MS);
    const look = () => {
      if (worker.state !== 'activated' && worker.state !== 'redundant') return;
      clearTimeout(timer);
      worker.removeEventListener('statechange', look);
      if (worker.state === 'activated') resolve();
      else reject(new Error('install failed'));
    };
    worker.addEventListener('statechange', look);
    look();
  });
}

/** Reloads on the new version. The service worker serves the old files until its new copy is active: wait for it. */
export async function applyUpdate(): Promise<void> {
  if (status === 'updating') return;
  setStatus('updating');
  try {
    const registration = await navigator.serviceWorker?.getRegistration();
    if (registration) {
      await registration.update();
      const worker = registration.installing ?? registration.waiting;
      if (worker) await waitUntilActive(worker);
    }
    window.location.reload();
  } catch {
    setStatus('failed');
  }
}

/** Checks at startup, then when the user comes back to the app (an installed app can stay open for days). */
export function startUpdateChecks() {
  void checkForUpdate();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - lastCheck > RECHECK_AFTER_MS) void checkForUpdate();
  });
}

export function useUpdateStatus(): UpdateStatus {
  return useSyncExternalStore(
    notify => { listeners.add(notify); return () => { listeners.delete(notify); }; },
    getUpdateStatus,
  );
}
