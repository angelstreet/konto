import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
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

it('words counts and cancellations plainly', () => {
  expect(syncedLabel(0, 'compte')).toBe('Aucun compte reçu pour l’instant.');
  expect(syncedLabel(1, 'compte')).toBe('1 compte synchronisé.');
  expect(syncedLabel(3, 'portefeuille')).toBe('3 portefeuilles synchronisés.');
  expect(connectionErrorText('access_denied').reason).toBeNull();
  expect(connectionErrorText('server_error').reason).toBe('server_error');
});
