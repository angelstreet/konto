import { describe, expect, test } from 'vitest';
import {
  formatAmount,
  formatCurrencyAmount,
  formatQuantity,
  MAX_AMOUNT_FRACTION_DIGITS,
} from '../../frontend/src/lib/money';

describe('formatAmount', () => {
  test('keeps at most two fraction digits by default', () => {
    expect(MAX_AMOUNT_FRACTION_DIGITS).toBe(2);
    expect(formatAmount(1234.56789)).toBe('1.234,57');
    expect(formatAmount(0.004)).toBe('0');
  });

  test('never exceeds two fraction digits even if options ask for more', () => {
    expect(formatAmount(12.3456, { maximumFractionDigits: 6 })).toBe('12,35');
    expect(formatAmount(12.3456, { minimumFractionDigits: 4, maximumFractionDigits: 8 })).toBe('12,35');
  });

  test('respects options that round further', () => {
    expect(formatAmount(12.6, { maximumFractionDigits: 0 })).toBe('13');
  });

  test('preserves the requested locale', () => {
    expect(formatAmount(1234.5678, {}, 'fr-FR')).toMatch(/^1\s?234,57$/);
  });
});

describe('formatCurrencyAmount', () => {
  test('formats money with cents capped at two digits', () => {
    const expected = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(1234.57);
    expect(formatCurrencyAmount(1234.56789, 'EUR')).toBe(expected);
  });

  test('caps currencies whose default has three fraction digits', () => {
    const formatted = formatCurrencyAmount(12.3456, 'KWD');
    expect(formatted).toContain('12,35');
    expect(formatted).not.toMatch(/,3\d{2}/);
  });
});

describe('formatQuantity', () => {
  test('keeps decimal crypto quantities and never rounds small holdings to zero', () => {
    expect(formatQuantity(0.847)).toBe('0,847');
    expect(formatQuantity(3.21)).toBe('3,21');
    expect(formatQuantity(0.004)).not.toBe('0');
    expect(formatQuantity(0.004)).toBe('0,004');
    expect(formatQuantity(42.5)).toBe('42,5');
    expect(formatQuantity(24640)).toMatch(/^24[.,\s]?640$/);
  });
});
