import { describe, expect, it } from 'vitest';
import { parsePowensConnectionHealth, powensAccountHealth } from '../../backend/src/shared';

describe('parsePowensConnectionHealth', () => {
  it('keeps the bank message and the state of each active source', () => {
    const health = parsePowensConnectionHealth({
      error_message: ' Please accept the new terms ',
      sources: [
        { id: 1, name: 'openapi', state: null, last_update: '2026-01-02 08:00:00', access_expire: '2026-06-01 00:00:00' },
        { id: 2, name: 'directaccess', state: 'SCARequired', last_update: '2026-01-01 08:00:00' },
        { id: 3, name: 'old', state: 'bug', disabled: '2026-01-01 00:00:00' },
      ],
    });
    expect(health.errorMessage).toBe('Please accept the new terms');
    expect(health.sources.map(s => [s.name, s.state])).toEqual([['openapi', null], ['directaccess', 'SCARequired']]);
    expect(health.sources[0].access_expire).toBe('2026-06-01 00:00:00');
  });

  it('accepts a connection without message or sources', () => {
    expect(parsePowensConnectionHealth({ error_message: '' })).toEqual({ errorMessage: null, sources: [] });
  });
});

describe('powensAccountHealth', () => {
  const conn = {
    provider_state: 'SCARequired',
    provider_sources: JSON.stringify([
      { id: '1', name: 'openapi', state: null, last_update: '2026-01-05 08:00:00', access_expire: null },
      { id: '2', name: 'directaccess', state: 'SCARequired', last_update: '2026-01-01 08:00:00', access_expire: null },
    ]),
  };

  it('flags only the accounts of the blocked source, with their real date', () => {
    expect(powensAccountHealth(conn, '1', true)).toEqual({ state: null, blocked: false, dataAsOf: '2026-01-05 08:00:00' });
    expect(powensAccountHealth(conn, '2')).toEqual({ state: 'SCARequired', blocked: true, dataAsOf: '2026-01-01 08:00:00' });
  });

  it('blocks every account when no source explains the connection error', () => {
    const wrongpass = {
      provider_state: 'wrongpass',
      provider_sources: JSON.stringify([{ id: '1', state: null, last_update: '2026-01-05 08:00:00' }]),
    };
    expect(powensAccountHealth(wrongpass, '1')).toMatchObject({ state: 'wrongpass', blocked: true });
    expect(powensAccountHealth({ ...wrongpass, provider_state: 'websiteUnavailable' }, '1').blocked).toBe(false);
  });

  it('falls back to the connection when the source is unknown', () => {
    expect(powensAccountHealth(conn, null).blocked).toBe(true);
    expect(powensAccountHealth({ provider_state: 'SCARequired', provider_sources: 'x' }, '1').blocked).toBe(true);
    expect(powensAccountHealth(undefined, null, true).blocked).toBe(true);
    expect(powensAccountHealth(undefined, null).blocked).toBe(false);
  });
});
