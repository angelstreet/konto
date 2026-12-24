import db from '../db.js';
import { createPowensWebhookRouter } from '../powens/http.js';
import type { SqlExecutor } from '../powens/webhook.js';

function toleranceSeconds(): number {
  const raw = process.env.POWENS_WEBHOOK_TOLERANCE_SECONDS;
  if (raw == null || raw.trim() === '') return 300;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) return 300;
  return parsed;
}

const powensWebhookRoutes = createPowensWebhookRouter({
  db: db as unknown as SqlExecutor,
  secret: () => process.env.POWENS_WEBHOOK_SECRET || '',
  signedPaths: () => process.env.POWENS_WEBHOOK_PATH || '',
  toleranceSeconds,
});

export default powensWebhookRoutes;
