import { describe, expect, it } from 'vitest';
import { powensConnectionState, powensReconnectParams } from '../../backend/src/shared';

const openapi = { name: 'openapi', state: null, last_update: '2026-01-02 00:00:00' };
const direct = (state: string | null, extra = {}) => ({ name: 'directaccess', state, last_update: '2026-01-01 00:00:00', ...extra });
const RESET = '&reset_credentials=true&connection_sources=directaccess';

describe('powensReconnectParams', () => {
  it('opens the login form for states the webview cannot resume', () => {
    for (const state of ['bug', 'actionNeeded']) {
      expect(powensReconnectParams({ sources: [openapi, direct(state)] })).toBe(RESET);
    }
  });

  it('keeps the plain link when the webview can resume by itself', () => {
    for (const state of [null, 'SCARequired', 'webauthRequired']) {
      expect(powensReconnectParams({ sources: [openapi, direct(state)] })).toBe('');
    }
    expect(powensReconnectParams({})).toBe('');
  });

  it('covers every failing source, but not disabled ones', () => {
    expect(powensReconnectParams({ sources: [{ ...openapi, state: 'webauthRequired' }, direct('bug')] }))
      .toBe('&reset_credentials=true&connection_sources=openapi%2Cdirectaccess');
    expect(powensReconnectParams({ sources: [openapi, direct('bug', { disabled: '2026-01-01' })] })).toBe('');
  });
});

describe('powensConnectionState', () => {
  it('reports a stuck source that Powens leaves out of the connection state', () => {
    expect(powensConnectionState({ state: null, sources: [openapi, direct('bug')] })).toBe('bug');
  });

  it('does not let a passing state hide a stuck source', () => {
    expect(powensConnectionState({ state: 'websiteUnavailable', sources: [direct('bug')] })).toBe('bug');
    expect(powensConnectionState({ state: 'websiteUnavailable', sources: [openapi] })).toBe('websiteUnavailable');
  });

  it('prefers the connection state, and ignores a source that never delivered', () => {
    expect(powensConnectionState({ state: 'SCARequired', sources: [direct('bug')] })).toBe('SCARequired');
    expect(powensConnectionState({ state: null, sources: [openapi, direct('bug', { last_update: null })] })).toBeNull();
    expect(powensConnectionState({ state: null, sources: [openapi] })).toBeNull();
  });
});
