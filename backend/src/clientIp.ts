import { getConnInfo } from '@hono/node-server/conninfo';

const PRIVATE = /^(127\.|::1$|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|f[cd][0-9a-f]{2}:|fe80:)/i;

/**
 * The address a request comes from, for rate limits, blocks and the access log.
 * Headers are believed only from a proxy we know: anyone can send the others,
 * which would dodge a limit or get someone else blocked.
 */
export function clientIp(c: any): string {
  const forwarded = c.req.header('x-forwarded-for')?.split(',').map((s: string) => s.trim()).filter(Boolean) ?? [];
  // Vercel overwrites these on every request.
  if (process.env.VERCEL) return c.req.header('x-real-ip') || forwarded[0] || 'unknown';

  let peer: string | undefined;
  try { peer = getConnInfo(c).remote.address?.replace(/^::ffff:/i, ''); } catch { /* no socket, as in tests */ }
  if (!peer) return 'unknown';
  // A reverse proxy on this machine or network adds the address it saw at the end.
  return PRIVATE.test(peer) ? forwarded.at(-1) ?? peer : peer;
}
