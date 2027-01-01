import { getConnInfo } from '@hono/node-server/conninfo';

const LOOPBACK = /^(127\.|::1$)/;
const plain = (address?: string) => address?.trim().replace(/^::ffff:/i, '') || undefined;

/**
 * The address a request comes from, for rate limits, blocks and the access log.
 * Headers are believed only from a proxy we know: anyone can send the others,
 * which would dodge a limit or get someone else blocked. A proxy on another
 * machine has to be named in TRUSTED_PROXIES.
 */
export function clientIp(c: any): string {
  const forwarded = c.req.header('x-forwarded-for')?.split(',').map(plain).filter(Boolean) ?? [];
  // Vercel overwrites these on every request.
  if (process.env.VERCEL) return c.req.header('x-real-ip') || forwarded[0] || 'unknown';

  let peer: string | undefined;
  try { peer = plain(getConnInfo(c).remote.address); } catch { /* no socket, as in tests */ }
  if (!peer) return 'unknown';
  const trusted = LOOPBACK.test(peer) || (process.env.TRUSTED_PROXIES || '').split(',').map(plain).includes(peer);
  // A proxy adds the address it saw at the end.
  return trusted ? forwarded.at(-1) ?? peer : peer;
}
