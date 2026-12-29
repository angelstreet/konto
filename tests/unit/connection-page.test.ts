import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { pathForBase } from '../../frontend/src/bankReturn';
import { connectionErrorText, connectionPage, syncedLabel } from '../../backend/src/connectionPage';

describe('connectionPage', () => {
  it('returns to the asked page by itself on success only', () => {
    const base = { service: 'drive', title: 'T', returnTo: '/konto/settings' } as const;
    const ok = connectionPage({ ...base, status: 'success' });
    const failed = connectionPage({ ...base, status: 'error' });
    expect(ok).toContain('http-equiv="refresh" content="3;url=/konto/settings"');
    expect(failed).not.toContain('http-equiv="refresh"');
    expect(failed).toContain('href="/konto/settings"');
  });

  it('escapes text that comes from the provider', () => {
    const html = connectionPage({ service: 'bank', status: 'error', title: 'T', reason: '<img src=x onerror="a()">' });
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img src=x onerror=&quot;a()&quot;&gt;');
  });

  it('reloads the Accounts tab only when asked', () => {
    expect(connectionPage({ service: 'bank', status: 'success', title: 'T', notifyAccounts: true })).toContain("BroadcastChannel('konto-bank')");
    expect(connectionPage({ service: 'drive', status: 'success', title: 'T' })).not.toContain('BroadcastChannel');
  });

  it('uses the same accents as the app themes', () => {
    const css = readFileSync(new URL('../../frontend/src/index.css', import.meta.url), 'utf8');
    const html = connectionPage({ service: 'bank', status: 'success', title: 'T' });
    const accents = [...css.matchAll(/--accent-[345]00: ([\d ]+);/g)];
    expect(accents).toHaveLength(15);
    for (const [, value] of accents) expect(html).toContain(value);
  });
});

describe('leaving the bank page', () => {
  // Runs the page's own script against a minimal browser.
  const run = (stored: Record<string, string>, status: 'success' | 'error' = 'success', konto: 'answers' | 'opener' | 'gone' = 'answers') => {
    vi.useFakeTimers();
    const html = connectionPage({ service: 'bank', status, title: 'T', notifyAccounts: true });
    const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].at(-1)![1];
    const seen = { closed: 0, went: [] as string[] };
    const link = { href: '/konto/accounts', setAttribute: (_: string, v: string) => { link.href = v; }, addEventListener: () => {} };
    const storage = { getItem: (k: string) => stored[k] ?? null, removeItem: (k: string) => { delete stored[k]; } };
    class Channel {
      onmessage: (e: { data: string }) => void = () => {};
      postMessage() { if (konto === 'answers') this.onmessage({ data: 'listening' }); }
    }
    const opener = konto === 'opener' ? { closed: false } : null;
    new Function('document', 'sessionStorage', 'window', 'location', 'BroadcastChannel', script)(
      { querySelector: () => link }, storage, { opener, close: () => { seen.closed++; } }, { replace: (u: string) => seen.went.push(u) }, Channel,
    );
    vi.advanceTimersByTime(5000);
    vi.useRealTimers();
    return { ...seen, href: link.href, stored };
  };

  it('closes the tab Konto opened, with the start page as fallback', () => {
    const r = run({ konto_bank_return: '/accounts?x=1', konto_bank_tab: '1' });
    expect(r).toMatchObject({ closed: 1, went: ['/accounts?x=1'], stored: {} });
  });

  it('closes only while Konto is still open elsewhere', () => {
    const stored = () => ({ konto_bank_return: '/accounts', konto_bank_tab: '1' });
    expect(run(stored(), 'success', 'opener').closed).toBe(1);
    expect(run(stored(), 'success', 'gone')).toMatchObject({ closed: 0, went: ['/accounts'] });
  });

  it('goes back to the start page when the bank used the same tab', () => {
    expect(run({ konto_bank_return: '/transactions' })).toMatchObject({ closed: 0, went: ['/transactions'] });
  });

  it('uses the Accounts page when nothing valid was remembered', () => {
    for (const path of ['', '//evil.example', '/\\\\evil.example', 'https://evil.example']) {
      expect(run({ konto_bank_return: path }).went).toEqual(['/konto/accounts']);
    }
  });

  it('stays on an error, with the button leading to the start page', () => {
    const r = run({ konto_bank_return: '/transactions', konto_bank_tab: '1' }, 'error');
    expect(r).toMatchObject({ closed: 0, went: [], href: '/transactions' });
  });
});

it('opens /konto/ links when the app is served at the root', () => {
  expect(pathForBase('/konto/accounts', '/')).toBe('/accounts');
  expect(pathForBase('/konto', '/')).toBe('/');
  expect(pathForBase('/konto//accounts', '/')).toBe('/accounts');
  expect(pathForBase('/kontoext', '/')).toBe('/kontoext');
  expect(pathForBase('/konto/accounts', '/konto/')).toBe('/konto/accounts');
});

it('words counts and cancellations plainly', () => {
  expect(syncedLabel(0, 'compte')).toBe('Aucun compte reçu pour l’instant.');
  expect(syncedLabel(1, 'compte')).toBe('1 compte synchronisé.');
  expect(syncedLabel(3, 'portefeuille')).toBe('3 portefeuilles synchronisés.');
  expect(connectionErrorText('access_denied').reason).toBeNull();
  expect(connectionErrorText('server_error').reason).toBe('server_error');
});
