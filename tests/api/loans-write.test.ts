import { describe, expect, it } from 'vitest';

const API = process.env.TEST_API_BASE || 'http://localhost:3004';

// Invented loan. The test checks the schedule relationships and that add, edit
// and delete round-trip, then removes the row.

describe('loan add, edit, delete and schedule', () => {
  it('projects a manual loan from the balance and ignores the stored instalment count', async () => {
    const created = await fetch(`${API}/api/loans`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Prêt test échéancier',
        provider_name: 'Banque test',
        remaining: 10000,
        principal_amount: 10000,
        interest_rate: 0,
        monthly_payment: 100,
        insurance_monthly: 0,
        installments_paid: 53,
        duration_months: 999,
        start_date: '2020-01-15',
      }),
    });
    expect(created.status).toBe(200);
    const { loan_id: loanId } = await created.json();
    expect(loanId).toBeTruthy();

    try {
      const detailRes = await fetch(`${API}/api/loans/${loanId}`);
      expect(detailRes.status).toBe(200);
      const detail = await detailRes.json();
      expect(detail.loan.schedule_status).toBe('projected');
      // 10 000 at 100 a month, interest free. The stored "53 paid" and the
      // 999-month duration must not decide the length.
      expect(detail.loan.installments_left).toBe(100);
      expect(detail.loan.installments_paid).toBeNull();
      const capital = detail.schedule.reduce((sum: number, row: { capital: number }) => sum + Math.round(row.capital * 100), 0);
      expect(capital).toBe(1_000_000);
      expect(detail.schedule[detail.schedule.length - 1].remaining).toBe(0);

      const renamed = await fetch(`${API}/api/loans/${loanId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Prêt test renommé' }),
      });
      expect(renamed.status).toBe(200);
      const after = await (await fetch(`${API}/api/loans/${loanId}`)).json();
      expect(after.loan.name).toBe('Prêt test renommé');
      expect(after.loan.schedule_status).toBe('projected');

      const estimated = await fetch(`${API}/api/loans/${loanId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source: 'estimated' }),
      });
      expect(estimated.status).toBe(200);
      const refused = await (await fetch(`${API}/api/loans/${loanId}`)).json();
      expect(refused.loan.schedule_status).toBe('estimated');
      expect(refused.schedule).toEqual([]);
    } finally {
      const deleted = await fetch(`${API}/api/loans/${loanId}`, { method: 'DELETE' });
      expect(deleted.status).toBe(200);
    }

    const gone = await fetch(`${API}/api/loans/${loanId}`);
    expect(gone.status).toBe(404);
  });
});

describe('borrowing capacity is computed from income', () => {
  it('returns a number once a net income exists, and not before it is the latest year', async () => {
    const created = await fetch(`${API}/api/income`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        year: 2099,
        employer: 'Employeur test',
        gross_annual: 60000,
        net_annual: 48000,
        country: 'FR',
      }),
    });
    expect(created.status).toBe(200);
    const { id } = await created.json();

    try {
      const overview = await (await fetch(`${API}/api/loans`)).json();
      expect(typeof overview.summary.capacity_available).toBe('number');
      expect(overview.summary.capacity.income_year).toBe(2099);
      expect(overview.summary.capacity.debt_ratio).toBe(0.35);
      expect(overview.summary.capacity.term_years).toBe(25);
    } finally {
      await fetch(`${API}/api/income/${id}`, { method: 'DELETE' });
    }
  });
});
