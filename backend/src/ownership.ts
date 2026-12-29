import db from './db.js';

// An id sent by the browser can name anyone's row. Check it here before storing it or reading through it.

const exists = async (sql: string, id: unknown, userId: number): Promise<boolean> => {
  const n = Number(id);
  if (!Number.isInteger(n)) return false;
  return (await db.execute({ sql, args: [n, userId] })).rows.length > 0;
};

export const ownsCompany = (userId: number, id: unknown) =>
  exists('SELECT 1 FROM companies WHERE id = ? AND user_id = ?', id, userId);

export const ownsAccount = (userId: number, id: unknown) =>
  exists('SELECT 1 FROM bank_accounts WHERE id = ? AND user_id = ?', id, userId);

export const ownsTransaction = (userId: number, id: unknown) =>
  exists('SELECT 1 FROM transactions t JOIN bank_accounts ba ON ba.id = t.bank_account_id WHERE t.id = ? AND ba.user_id = ?', id, userId);

export async function isAdmin(userId: number): Promise<boolean> {
  const { rows } = await db.execute({ sql: 'SELECT role FROM users WHERE id = ?', args: [userId] });
  return (rows[0] as any)?.role === 'admin';
}
