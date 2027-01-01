import { describe, it, expect, afterEach } from 'vitest';
import { clientIp } from '../../backend/src/clientIp.js';

// Rate limits, blocks and the access log all rely on this address.
const wasVercel = process.env.VERCEL;
afterEach(() => { wasVercel === undefined ? delete process.env.VERCEL : (process.env.VERCEL = wasVercel); });

const request = (headers: Record<string, string>, peer?: string) => ({
  req: { header: (name: string) => headers[name.toLowerCase()] },
  env: peer ? { incoming: { socket: { remoteAddress: peer, remotePort: 1, remoteFamily: 'IPv4' } } } : {},
});

describe('client address', () => {
  it('on Vercel takes the address Vercel sets, never the Cloudflare header', () => {
    process.env.VERCEL = '1';
    expect(clientIp(request({ 'x-real-ip': '203.0.113.5', 'cf-connecting-ip': '198.51.100.1' }))).toBe('203.0.113.5');
    expect(clientIp(request({ 'x-forwarded-for': '203.0.113.5' }))).toBe('203.0.113.5');
  });

  it('elsewhere ignores headers sent straight from the internet', () => {
    delete process.env.VERCEL;
    const forged = { 'x-forwarded-for': '198.51.100.1', 'x-real-ip': '198.51.100.1', 'cf-connecting-ip': '198.51.100.1' };
    expect(clientIp(request(forged, '203.0.113.5'))).toBe('203.0.113.5');
  });

  it('behind a proxy on this machine takes the address the proxy added last', () => {
    delete process.env.VERCEL;
    expect(clientIp(request({ 'x-forwarded-for': '198.51.100.1, 203.0.113.5' }, '::ffff:127.0.0.1'))).toBe('203.0.113.5');
    expect(clientIp(request({}, '127.0.0.1'))).toBe('127.0.0.1');
    expect(clientIp(request({ 'x-forwarded-for': '198.51.100.1' }))).toBe('unknown');
  });

  it('believes a proxy on another machine only when it is named', () => {
    delete process.env.VERCEL;
    const asked = request({ 'x-forwarded-for': '203.0.113.5' }, '::ffff:192.168.1.20');
    expect(clientIp(asked)).toBe('192.168.1.20');
    process.env.TRUSTED_PROXIES = '10.0.0.1, 192.168.1.20';
    expect(clientIp(asked)).toBe('203.0.113.5');
    delete process.env.TRUSTED_PROXIES;
  });
});
