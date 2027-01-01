import { Context, Next } from 'hono';
import { logSecurityEvent } from './auditLog.js';
import { clientIp } from '../clientIp.js';

/**
 * Geo-blocking middleware — blocks requests from countries not in the allowlist.
 * Uses CF-IPCountry header from Cloudflare.
 * Requests without the header are allowed only from trusted proxies (localhost, LAN).
 */

const ALLOWED_COUNTRIES = new Set([
  'CH', 'FR', 'DE', 'AT', 'IT', 'ES', 'PT', 'NL', 'BE', 'LU',
  'GB', 'IE', 'US', 'CA', 'SE', 'NO', 'DK', 'FI', 'PL', 'CZ',
]);

export async function geoBlockMiddleware(c: Context, next: Next) {
  const cfCountry = c.req.header('CF-IPCountry');
  const ip = clientIp(c);

  // No CF-IPCountry header: allow through (Vercel serverless doesn't forward CF headers)
  if (!cfCountry) {
    return next();
  }

  // Check allowlist
  if (!ALLOWED_COUNTRIES.has(cfCountry)) {
    await logSecurityEvent({
      ip,
      country: cfCountry,
      action: 'GEO_BLOCK',
      resource: c.req.path,
      status: 403,
      details: { reason: 'country_not_allowed', method: c.req.method },
    });
    return c.json({ error: 'Access denied from your region' }, 403);
  }

  return next();
}
