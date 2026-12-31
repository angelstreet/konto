import { describe, it, expect } from 'vitest';

const API = process.env.TEST_API_BASE || 'http://localhost:3004';

describe('GET /api/bank/accounts', () => {
  it('returns an array of bank accounts', async () => {
    const res = await fetch(`${API}/api/bank/accounts`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
  });
});

describe('PATCH /api/bank/accounts/:id', () => {
  it('returns 400 when body is empty', async () => {
    const res = await fetch(`${API}/api/bank/accounts/1`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBeDefined();
  });

  it('a saved name is in the very next GET', async () => {
    const created = await fetch(`${API}/api/accounts/manual`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: '__test_rename__', balance: 10, type: 'checking' }),
    });
    expect(created.status).toBe(200);
    const account = await created.json();

    // Warm the list first, the way the page does before the user edits.
    await fetch(`${API}/api/bank/accounts`);
    const res = await fetch(`${API}/api/bank/accounts/${account.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ custom_name: '__test_rename_new__' }),
    });
    expect(res.status).toBe(200);
    expect((await res.json()).custom_name).toBe('__test_rename_new__');

    const list = await (await fetch(`${API}/api/bank/accounts`)).json();
    const row = list.find((a: { id: number }) => a.id === account.id);
    expect(row?.custom_name).toBe('__test_rename_new__');

    await fetch(`${API}/api/bank/accounts/${account.id}`, { method: 'DELETE' });
  });
});
