import { describe, it, expect } from 'vitest';

const API = process.env.TEST_API_BASE || 'http://localhost:3004';

describe('Companies CRUD', () => {
  let createdId: number;

  it('GET /api/companies — lists companies', async () => {
    const res = await fetch(`${API}/api/companies`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
  });

  it('POST /api/companies — creates a company', async () => {
    const res = await fetch(`${API}/api/companies`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: '__test_company__',
        siren: '999999999',
        legal_form: 'SAS',
        address: '1 rue du test',
      }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.id).toBeDefined();
    expect(body.name).toBe('__test_company__');
    createdId = body.id;
  });

  it('PATCH /api/companies/:id — updates the company', async () => {
    const res = await fetch(`${API}/api/companies/${createdId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: '__test_company_updated__' }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.name).toBe('__test_company_updated__');
  });

  it('PATCH /api/companies/:id — empty body returns 400', async () => {
    const res = await fetch(`${API}/api/companies/${createdId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBeDefined();
  });

  const patch = (id: number, body: unknown) => fetch(`${API}/api/companies/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  it('PATCH ceased_at — sets, keeps and clears the cessation date', async () => {
    const set = await patch(createdId, { ceased_at: '2025-06-30' });
    expect(set.status).toBe(200);
    expect((await set.json()).ceased_at).toBe('2025-06-30');

    const renamed = await patch(createdId, { name: '__test_company_ceased__' });
    expect((await renamed.json()).ceased_at).toBe('2025-06-30');

    const cleared = await patch(createdId, { ceased_at: null });
    expect((await cleared.json()).ceased_at).toBeNull();
  });

  it('PATCH ceased_at — rejects anything but a real date', async () => {
    for (const bad of ['30/06/2025', '2025-02-30', '', 20250630]) {
      expect((await patch(createdId, { ceased_at: bad })).status).toBe(400);
    }
  });

  it('PATCH — unknown company returns 404', async () => {
    expect((await patch(999999999, { name: 'x' })).status).toBe(404);
  });

  it('POST /api/import — a backup keeps the cessation date', async () => {
    const name = '__test_company_imported__';
    const res = await fetch(`${API}/api/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        version: 1,
        companies: [{ name, siren: null, address: null, naf_code: null, capital: null, legal_form: null, ceased_at: '2025-06-30' }],
      }),
    });
    expect(res.status).toBe(200);
    const list = await (await fetch(`${API}/api/companies`)).json();
    const imported = list.filter((c: any) => c.name === name);
    for (const c of imported) await fetch(`${API}/api/companies/${c.id}`, { method: 'DELETE' });
    expect(imported.map((c: any) => c.ceased_at)).toEqual(['2025-06-30']);
  });

  it('POST /api/companies/:id/unlink-all — unlinks accounts', async () => {
    const res = await fetch(`${API}/api/companies/${createdId}/unlink-all`, {
      method: 'POST',
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
  });

  it('DELETE /api/companies/:id — deletes the company', async () => {
    const res = await fetch(`${API}/api/companies/${createdId}`, {
      method: 'DELETE',
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
  });

  it('GET /api/companies — deleted company is gone', async () => {
    const res = await fetch(`${API}/api/companies`);
    const body = await res.json();
    const found = body.find((c: any) => c.id === createdId);
    expect(found).toBeUndefined();
  });
});
