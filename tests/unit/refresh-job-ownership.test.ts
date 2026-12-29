import { afterAll, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  process.env.TURSO_DATABASE_URL = ':memory:';
  process.env.DB_ENCRYPTION_KEY = 'ab'.repeat(32);
  delete process.env.CLERK_SECRET_KEY;
});
const cron = vi.hoisted(() => ({ schedule: vi.fn() }));
vi.mock('node-cron', () => ({ default: cron, ...cron }));

afterAll(() => vi.unstubAllGlobals());

it("the bank refresh job updates the connection owner's account, not another user's with the same provider id", async () => {
  const database = await import('../../backend/src/db');
  const db = database.default;
  await database.initDatabase();
  await database.migrateDatabase();
  const { encrypt } = await import('../../backend/src/crypto');
  const insert = async (sql: string, args: any[]) => Number((await db.execute({ sql, args })).lastInsertRowid);
  const user = (email: string) => insert("INSERT INTO users (email, name) VALUES (?, 'Test')", [email]);
  const account = (owner: number) => insert("INSERT INTO bank_accounts (user_id, provider, provider_account_id, name, type, balance) VALUES (?, 'powens', '900', 'Compte Test', 'checking', 1)", [owner]);
  const balance = async (id: number) => (await db.execute({ sql: 'SELECT balance FROM bank_accounts WHERE id = ?', args: [id] })).rows[0].balance;

  // The other user's row comes first, so a lookup that forgets the user finds it.
  const theirs = await account(await user('other@example.test'));
  const owner = await user('owner@example.test');
  const mine = await account(owner);
  await insert("INSERT INTO bank_connections (user_id, powens_token, status) VALUES (?, ?, 'active')", [owner, encrypt('test')]);

  vi.stubGlobal('fetch', async (input: any) => {
    const url = String(input);
    if (url.includes('/transactions')) return Response.json({ transactions: [] });
    if (url.endsWith('/users/me/accounts')) return Response.json({ accounts: [{ id: 900, name: 'Compte Test', type: 'checking', balance: 7 }] });
    return new Response('', { status: 503 });
  });

  await import('../../backend/src/jobs/refreshStaleConnections');
  await cron.schedule.mock.calls[0][1]();

  expect(await balance(mine)).toBe(7);
  expect(await balance(theirs)).toBe(1);
});
