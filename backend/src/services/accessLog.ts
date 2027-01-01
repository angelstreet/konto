import db from '../db.js';

/** Drops access log entries older than 90 days, the period stated in the privacy policy, and expired blocks. */
export async function cleanupAccessLog(): Promise<number> {
  const [log] = await db.batch([
    "DELETE FROM audit_log WHERE timestamp < datetime('now', '-90 days')",
    "DELETE FROM ip_blacklist WHERE expires_at IS NOT NULL AND expires_at < datetime('now')",
  ], 'write');
  return log.rowsAffected;
}
