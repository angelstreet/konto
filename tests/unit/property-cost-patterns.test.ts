import { describe, expect, test } from 'vitest';
import { PROPERTY_COST_PATTERNS } from '../../backend/src/propertyCostPatterns.js';

describe('PROPERTY_COST_PATTERNS', () => {
  const byApartment = new Map(PROPERTY_COST_PATTERNS.map((entry) => [entry.apartmentId, entry.patterns]));

  test('keeps each apartment keyword on its own apartment', () => {
    expect(byApartment.get(1981817)).toContain('maison');
    expect(byApartment.get(1981820)).toContain('balcon');
    expect(byApartment.get(2105584)).toContain('jardin');
  });

  test('each apartment carries its own distinct numeric loan-reference pattern', () => {
    for (const apartmentId of [1981820, 2105584]) {
      const patterns = byApartment.get(apartmentId) || [];
      expect(patterns.some((p) => /^\d+$/.test(p))).toBe(true);
    }
    const refOf = (apartmentId: number) => (byApartment.get(apartmentId) || []).find((p) => /^\d+$/.test(p));
    expect(refOf(1981820)).toBeDefined();
    expect(refOf(2105584)).toBeDefined();
    expect(refOf(1981820)).not.toBe(refOf(2105584));
  });
});
