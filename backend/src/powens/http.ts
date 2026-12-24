import { Hono } from 'hono';
import {
  applyPowensWebhook,
  powensSignedEndpoints,
  powensWebhookDedupeKey,
  verifyPowensWebhookSignature,
  type SqlExecutor,
} from './webhook.js';

export interface PowensWebhookOptions {
  db: SqlExecutor;
  /** HMAC secret from the Powens `hmac_signature` auth provider. Empty rejects every call. */
  secret: () => string;
  now?: () => Date;
  toleranceSeconds?: () => number;
  /**
   * Optional comma-separated paths Powens signed, when a proxy shows this
   * process a different path than the one registered. Each entry is only
   * accepted for the route whose last segment matches.
   */
  signedPaths?: () => string;
}

const KNOWN_SLUGS = new Set(['connection-synced', 'connection-deleted', 'account-synced']);

/**
 * `POST /api/powens/webhook/<event>`.
 *
 * Powens retries until it gets a 2xx, so a verified payload we cannot use is
 * still acknowledged. A missing or bad signature is rejected and not retried
 * into success: Powens stops after repeated failures, which is what we want
 * for a request that was not theirs.
 */
export function createPowensWebhookRouter(opts: PowensWebhookOptions): Hono {
  const router = new Hono();

  const handle = async (c: any, slug?: string) => {
    const secret = opts.secret().trim();
    if (!secret) {
      console.error('[powens-webhook] POWENS_WEBHOOK_SECRET is not set');
      return c.json({ error: 'Powens webhook secret is not configured' }, 503);
    }

    const encoding = (c.req.header('content-encoding') || '').trim().toLowerCase();
    const rawBody = await c.req.text();
    const requestPath = c.req.path || '/';
    const endpoints = powensSignedEndpoints(requestPath, opts.signedPaths?.() ?? '');
    const now = opts.now?.() ?? new Date();
    const verified = verifyPowensWebhookSignature({
      secret,
      method: c.req.method,
      endpoints,
      dateHeader: c.req.header('BI-Signature-Date'),
      signatureHeader: c.req.header('BI-Signature'),
      rawBody,
      now,
      toleranceSeconds: opts.toleranceSeconds?.() ?? 300,
    });
    if (!verified.ok) {
      console.warn(`[powens-webhook] rejected ${requestPath}: ${verified.reason}`);
      return c.json({ error: 'Invalid webhook signature', reason: verified.reason }, 401);
    }

    if (encoding && encoding !== 'identity') {
      console.warn(`[powens-webhook] rejected ${requestPath}: content-encoding ${encoding}`);
      return c.json({ error: 'Webhook compression is not supported; leave it disabled in Powens' }, 415);
    }

    let payload: any;
    try {
      payload = rawBody ? JSON.parse(rawBody) : {};
    } catch {
      return c.json({ error: 'Invalid JSON' }, 400);
    }

    const event = resolveEvent(slug, payload);
    try {
      const result = await applyPowensWebhook(opts.db, {
        event,
        payload,
        dedupeKey: powensWebhookDedupeKey(payload, rawBody),
        now,
      });
      console.log(
        `[powens-webhook] ${event} connection=${result.connectionId ?? '-'} matched=${result.matched} action=${result.needsUserAction} duplicate=${result.duplicate}`,
      );
      return c.json({
        ok: true,
        duplicate: result.duplicate,
        ignored: result.ignored,
        matched: result.matched,
        needs_user_action: result.needsUserAction,
        connection_id: result.connectionId,
        accounts_updated: result.accountsUpdated,
        transactions_upserted: result.transactionsUpserted,
      });
    } catch (err: any) {
      console.error('[powens-webhook] handler failed:', err?.message || err);
      return c.json({ error: 'Webhook handler failed' }, 500);
    }
  };

  router.post('/api/powens/webhook', (c) => handle(c));
  router.post('/api/powens/webhook/:event', (c) => handle(c, c.req.param('event')));
  return router;
}

/**
 * The URL slug is the event, because Powens does not put the event name in the
 * body. The unsuffixed URL treats a connection object as CONNECTION_SYNCED.
 * Deletion has to use `/connection-deleted`: its body is also a connection.
 */
export function resolveEvent(slug: string | undefined, payload: any): string {
  if (slug && KNOWN_SLUGS.has(slug)) return slug;
  if (slug) return 'ignored';
  if (payload?.connection?.id != null) return 'connection-synced';
  if (payload?.account?.id != null) return 'account-synced';
  return 'ignored';
}
