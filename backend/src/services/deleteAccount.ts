/**
 * Erases a person (GDPR, right to erasure): access held at Powens and Google,
 * every row about them, then their login.
 */
import { createClerkClient } from '@clerk/backend';
import db from '../db.js';
import { POWENS_API, decryptBankConn, decryptDriveConn, refreshPowensToken } from '../shared.js';

const OWN = 'user_id = ?';
const IN_ACCOUNTS = 'bank_account_id IN (SELECT id FROM bank_accounts WHERE user_id = ?)';
const IN_ASSETS = 'asset_id IN (SELECT id FROM assets WHERE user_id = ?)';
const IN_TAGS = 'tag_id IN (SELECT id FROM transaction_tags WHERE user_id = ?)';

/**
 * Every table holding personal data, children before the rows they point to:
 * the database enforces those links. A test fails when a table is missing here.
 */
export const PERSONAL_TABLES: ReadonlyArray<readonly [table: string, where: string]> = [
  ['invoice_cache', OWN],
  ['booking_transaction_links', OWN],
  ['booking_match_status', OWN],
  ['booking_match_locks', OWN],
  ['smoobu_bookings', OWN],
  ['transaction_asset_overrides', OWN],
  ['transaction_tag_links', IN_TAGS],
  ['transaction_tag_rules', IN_TAGS],
  ['transaction_tags', OWN],
  ['recurring_series', OWN],
  ['category_rules', OWN],
  ['counterparties', OWN],
  ['loan_milestone_events', OWN],
  ['loan_details', OWN],
  ['transactions', IN_ACCOUNTS],
  ['investments', IN_ACCOUNTS],
  ['invoices', 'company_id IN (SELECT id FROM companies WHERE user_id = ?)'],
  ['asset_costs', IN_ASSETS],
  ['asset_revenues', IN_ASSETS],
  ['assets', OWN],
  ['bank_accounts', OWN],
  ['bank_connections', OWN],
  ['excluded_provider_accounts', OWN],
  ['reconnect_tokens', OWN],
  ['coinbase_connections', OWN],
  ['binance_connections', OWN],
  ['drive_connections', OWN],
  ['drive_folder_mappings', OWN],
  ['income_entries', OWN],
  ['payslips', OWN],
  ['fiscal_data', OWN],
  ['fiscal_documents', OWN],
  ['pension_document_pages', 'document_id IN (SELECT id FROM pension_documents WHERE user_id = ?)'],
  ['pension_documents', OWN],
  ['patrimoine_snapshots', OWN],
  ['patrimoine_reports', OWN],
  ['holding_snapshots', OWN],
  ['visual_reports', OWN],
  ['analytics_cache', OWN],
  ['calendar_templates', OWN],
  ['calendar_events', OWN],
  ['calendar_marks', OWN],
  ['ai_settings', OWN],
  ['ai_insights', OWN],
  ['ai_insight_dismissals', OWN],
  ['api_keys', OWN],
  ['oauth_access_tokens', OWN],
  ['oauth_authorization_codes', OWN],
  ['oauth_states', OWN],
  ['audit_log', OWN],
  ['companies', OWN],
  ['user_preferences', OWN],
  ['user_profiles', OWN],
  ['users', 'id = ?'],
];

/** Services where access could not be confirmed as removed. */
export type Unrevoked = 'powens' | 'google' | 'login';

const TIMEOUT_MS = 8000;

async function powensUserId(token: string | null): Promise<string | null> {
  if (!token) return null;
  const res = await fetch(`${POWENS_API}/users/me`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) return null;
  const id = ((await res.json()) as any)?.id;
  return id == null ? null : String(id);
}

/** Deletes the person's Powens users, with every bank connection they hold. */
async function revokePowens(userId: number): Promise<boolean> {
  const rows = (await db.execute({ sql: 'SELECT * FROM bank_connections WHERE user_id = ?', args: [userId] })).rows as any[];
  // Several connections can share one Powens user, so find the users first:
  // once one is deleted, its other tokens look the same as expired ones.
  const tokenByUser = new Map<string, string>();
  let ok = true;
  for (const row of rows) {
    let found = false;
    try {
      let token: string | null = decryptBankConn(row).powens_token;
      let id = await powensUserId(token);
      if (!id) {
        token = await refreshPowensToken(Number(row.id));
        id = await powensUserId(token);
      }
      if (id && token) {
        tokenByUser.set(id, token);
        found = true;
      }
    } catch (err) {
      console.error(`[RGPD] Powens lookup failed for connection ${row.id}:`, err);
    }
    // A replaced row holds an old token of a connection that has a newer row.
    if (!found && row.status !== 'replaced') ok = false;
  }
  for (const token of tokenByUser.values()) {
    try {
      const res = await fetch(`${POWENS_API}/users/me`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok && res.status !== 404) throw new Error(`HTTP ${res.status}`);
    } catch (err) {
      console.error('[RGPD] Powens user deletion failed:', err);
      ok = false;
    }
  }
  return ok;
}

/**
 * Ends Konto's access at Google for these connections. Google drops the whole
 * grant of the Google account, so one still used by a connection that stays is
 * left alone.
 */
export async function revokeDrive(rows: any[]): Promise<boolean> {
  const ids = new Set(rows.map(r => Number(r.id)));
  let ok = true;
  for (const row of rows) {
    const others = await db.execute(row.google_account_id
      ? { sql: 'SELECT id FROM drive_connections WHERE google_account_id = ?', args: [row.google_account_id] }
      : { sql: 'SELECT id FROM drive_connections WHERE user_id = ?', args: [row.user_id] });
    if (others.rows.some(o => !ids.has(Number(o.id)))) continue;
    try {
      const conn = decryptDriveConn(row);
      const res = await fetch('https://oauth2.googleapis.com/revoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token: conn.refresh_token || conn.access_token }).toString(),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      // 400 invalid_token: already revoked or expired, so there is nothing left to end.
      if (!res.ok && !(res.status === 400 && (await res.text()).includes('invalid_token'))) throw new Error(`HTTP ${res.status}`);
    } catch (err) {
      console.error(`[RGPD] Google revocation failed for connection ${row.id}:`, err);
      ok = false;
    }
  }
  return ok;
}

export async function deleteAccount(userId: number): Promise<{ unrevoked: Unrevoked[] }> {
  const unrevoked: Unrevoked[] = [];
  const clerkId = (await db.execute({ sql: 'SELECT clerk_id FROM users WHERE id = ?', args: [userId] })).rows[0]?.clerk_id as string | null | undefined;

  // Before the rows go: they hold the tokens this needs. A provider that is
  // down does not stop the deletion, it is reported to the person instead.
  if (!await revokePowens(userId)) unrevoked.push('powens');
  const drives = await db.execute({ sql: 'SELECT * FROM drive_connections WHERE user_id = ?', args: [userId] });
  if (!await revokeDrive(drives.rows as any[])) unrevoked.push('google');

  // One transaction: everything goes, or nothing does and the person can retry.
  await db.batch(PERSONAL_TABLES.map(([table, where]) => ({ sql: `DELETE FROM ${table} WHERE ${where}`, args: [userId] })), 'write');

  const secretKey = process.env.CLERK_SECRET_KEY;
  if (secretKey && clerkId) {
    try {
      await createClerkClient({ secretKey }).users.deleteUser(clerkId);
    } catch (err) {
      console.error('[RGPD] Failed to delete the login:', err);
      unrevoked.push('login');
    }
  }
  return { unrevoked };
}
