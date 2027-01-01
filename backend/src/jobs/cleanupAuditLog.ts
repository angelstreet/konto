/**
 * Daily cleanup of the access log on a self-hosted server.
 * The hosted app runs the same cleanup from /api/cron/cleanup-access-log.
 */
import { cleanupAccessLog } from '../services/accessLog.js';

const run = () => cleanupAccessLog()
  .then(n => console.log(`[cleanupAuditLog] Deleted ${n} old entries`))
  .catch(err => console.error('[cleanupAuditLog] Error:', err));

run();
setInterval(run, 24 * 60 * 60 * 1000);
