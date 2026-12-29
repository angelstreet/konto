import { describe, expect, it } from 'vitest';
import { fiscalScope } from '../../frontend/src/lib/company';

const companies = [
  { id: 1, ceased_at: '2024-01-01' },
  { id: 2, ceased_at: null },
];

describe('fiscalScope', () => {
  it('keeps personal and a chosen company', () => {
    expect(fiscalScope('personal', companies)).toBe('personal');
    expect(fiscalScope(1, companies)).toBe(1);
  });

  it('replaces the combined scopes', () => {
    expect(fiscalScope('all', companies)).toBe('personal');
    expect(fiscalScope('pro', companies)).toBe(2);
  });

  it('prefers the choice made on the tax page, unless that company is gone', () => {
    expect(fiscalScope('all', companies, '1')).toBe(1);
    expect(fiscalScope(1, companies, 'personal')).toBe('personal');
    expect(fiscalScope('all', companies, '9')).toBe('personal');
  });

  it('stays personal without a company', () => {
    expect(fiscalScope('pro', [])).toBe('personal');
    expect(fiscalScope(1, [])).toBe('personal');
  });
});
