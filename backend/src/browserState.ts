import { randomBytes } from 'node:crypto';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import db from './db.js';

/**
 * One-time state for a sign-in at a bank or exchange. The provider sends the
 * person back with no Konto login, so the state says whose connection it is,
 * and a cookie says it is the browser that started it: a link passed to someone
 * else must not attach their accounts to the sender.
 */
const COOKIE = 'konto_connect_state';
// Bank approval can take a while: switching to the bank app, waiting for a code.
const MINUTES = 30;

/** Creates a state. `rememberBrowser` must follow wherever the person's own browser is being sent off. */
export async function createState(userId: number): Promise<string> {
  const state = randomBytes(16).toString('hex');
  await db.execute({ sql: 'INSERT INTO oauth_states (state, user_id) VALUES (?, ?)', args: [state, userId] });
  await dropOldStates();
  return state;
}

export async function dropOldStates(): Promise<void> {
  await db.execute({ sql: "DELETE FROM oauth_states WHERE created_at < datetime('now', ?)", args: [`-${MINUTES} minutes`] });
}

export function rememberBrowser(c: any, state: string): void {
  setCookie(c, COOKIE, state, {
    httpOnly: true, sameSite: 'Lax', path: '/', maxAge: MINUTES * 60,
    secure: (c.req.header('x-forwarded-proto') || new URL(c.req.url).protocol).startsWith('https'),
  });
}

/**
 * Who started this sign-in, or null. Read and used up in one statement, so two
 * returns cannot both pass. Callers must refuse to store a new connection when
 * `sameBrowser` is false.
 */
export async function consumeState(c: any, state: string | undefined): Promise<{ userId: number; sameBrowser: boolean } | null> {
  if (!state) return null;
  // Without logins there is one user, so nobody else to attach accounts to.
  const sameBrowser = !process.env.CLERK_SECRET_KEY || getCookie(c, COOKIE) === state;
  deleteCookie(c, COOKIE, { path: '/' });
  const res = await db.execute({
    sql: "DELETE FROM oauth_states WHERE state = ? AND created_at >= datetime('now', ?) RETURNING user_id",
    args: [state, `-${MINUTES} minutes`],
  });
  return res.rows.length > 0 ? { userId: Number((res.rows[0] as any).user_id), sameBrowser } : null;
}
