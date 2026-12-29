import { describe, it, expect } from 'vitest';
import { activeFirst, companyOptionLabel, formatCeasedDate, todayIso } from '../../frontend/src/lib/company';

describe('company cessation helpers', () => {
  it('puts ceased companies last and keeps the order otherwise', () => {
    const list = [
      { id: 1, ceased_at: '2025-06-30' },
      { id: 2, ceased_at: null },
      { id: 3 },
      { id: 4, ceased_at: '2024-01-01' },
    ];
    expect(activeFirst(list).map(c => c.id)).toEqual([2, 3, 1, 4]);
  });

  it('marks only ceased companies in dropdowns', () => {
    expect(companyOptionLabel({ name: 'Acme', ceased_at: null })).toBe('Acme');
    expect(companyOptionLabel({ name: 'Acme', ceased_at: '2025-06-30' })).toBe('Acme († 2025)');
  });

  it('formats dates without shifting the day', () => {
    expect(formatCeasedDate('2025-06-30')).toBe('30/06/2025');
    expect(todayIso(new Date(2026, 0, 5, 0, 10))).toBe('2026-01-05');
  });
});
