import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Temporary local database, invented data: the calendar tables and loader stay per user.
let dir = '';
let db: any;
let store: typeof import('../../backend/src/calendar/store');
let load: typeof import('../../backend/src/calendar/load');

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'konto-calendar-test-'));
  process.env.TURSO_DATABASE_URL = `file:${join(dir, 'test.db')}`;
  process.env.TURSO_AUTH_TOKEN = '';
  const dbMod = await import('../../backend/src/db.js');
  await dbMod.prepareDatabase();
  await dbMod.prepareDatabase(); // migrations can run again
  db = dbMod.default;
  store = await import('../../backend/src/calendar/store.js');
  load = await import('../../backend/src/calendar/load.js');
  for (const id of [1, 2]) {
    await db.execute({ sql: 'INSERT INTO users (id, email, name) VALUES (?, ?, ?)', args: [id, `u${id}@example.test`, `User ${id}`] });
    await db.execute({ sql: "INSERT INTO bank_accounts (id, user_id, name) VALUES (?, ?, 'Courant')", args: [id, id] });
    await db.execute({ sql: "INSERT INTO transactions (bank_account_id, date, amount, label) VALUES (?, '2026-06-05', -10, 'CB TEST')", args: [id] });
  }
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('calendar storage', () => {
  test("another user cannot read, change or delete someone's event", async () => {
    const event = { company_id: null, title: 'Privé', date: '2026-06-10', amount: -5 };
    const id = await store.createCustomEvent(1, event);
    expect(await store.updateCustomEvent(2, { ...event, id, title: 'Pris' })).toBe(false);
    expect(await store.deleteCustomEvent(2, id)).toBe(false);
    expect(await store.listCustomEvents(2)).toEqual([]);
    expect((await store.listCustomEvents(1))[0].title).toBe('Privé');
  });

  test('marks and templates belong to their user, and a partial write keeps the rest', async () => {
    await store.saveMark(1, 'tax:ir_solde:0:2026-09', { amount: 120 });
    await store.saveMark(1, 'tax:ir_solde:0:2026-09', { done: true });
    await store.saveMark(2, 'tax:ir_solde:0:2026-09', { done: false });
    expect(await store.listMarks(1)).toEqual([{ event_key: 'tax:ir_solde:0:2026-09', done: true, date: null, amount: 120 }]);
    await store.saveTemplate(1, { key: 'ir_solde', company_id: 0, label: '', months: [9], day: 25, amount: 120, enabled: false });
    expect(await store.listStoredTemplates(2)).toEqual([]);
    expect((await store.listStoredTemplates(1))[0]).toMatchObject({ months: [9], enabled: false });
  });

  test('the loader only reads the signed-in user', async () => {
    const input = await load.loadCalendarInput(2, '2026-06-01', '2026-06-30', '2026-06-20');
    expect(input.accounts.map(a => a.id)).toEqual([2]);
    expect(input.transactions.every(t => t.bank_account_id === 2)).toBe(true);
    expect(input.custom).toEqual([]);
  });
});
