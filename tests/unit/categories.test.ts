import { describe, expect, test } from 'vitest';
import { mergeCategoryOptions } from '../../frontend/src/lib/categories';

describe('mergeCategoryOptions', () => {
  test('adds categories used by transactions but missing from the API list', () => {
    const base = [{ name: 'alimentation', icon: 'utensils', color: '#84cc16' }];
    const merged = mergeCategoryOptions(base, ['alimentation', 'crypto', null, '', '  loisirs  ']);
    expect(merged.map(c => c.name)).toEqual(['alimentation', 'crypto', 'loisirs']);
    expect(merged[0]).toBe(base[0]);
    expect(merged[1]).toMatchObject({ name: 'crypto', icon: null, color: '#9ca3af' });
  });
});
