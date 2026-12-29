import { describe, expect, test } from 'vitest';
import { axisLabel, niceAxis, withLivePoint, compactTick } from '../../frontend/src/lib/patrimoineChart';

describe('withLivePoint', () => {
  const past = { date: '2026-01-01', value: 10 };
  test('replaces the snapshot of the day', () => {
    expect(withLivePoint([past, { date: '2026-01-02', value: 11 }], 12, '2026-01-02')).toEqual([past, { date: '2026-01-02', value: 12 }]);
  });
  test('adds today when it has no snapshot', () => {
    expect(withLivePoint([past], 12, '2026-01-02')).toHaveLength(2);
  });
});

describe('niceAxis', () => {
  test.each([[[100300, 151200]], [[-400, 900]], [[5000, 5000]], [[0, 0]], [[-20000, -10000]], [[1200000, 1900000]], [[1200000, 1208000]], [[50000, 50300]]])('covers %j with a few even ticks', values => {
    const ticks = niceAxis(values);
    expect(ticks[0]).toBeLessThanOrEqual(Math.min(...values));
    expect(ticks[ticks.length - 1]).toBeGreaterThanOrEqual(Math.max(...values));
    expect(ticks.length).toBeGreaterThanOrEqual(2);
    expect(ticks.length).toBeLessThanOrEqual(7);
    expect(new Set(ticks.map(t => axisLabel(t, ticks))).size).toBe(ticks.length);
  });
});

describe('compactTick', () => {
  test('keeps small amounts readable', () => {
    expect([0, 150, 450, 1500, 12000, -2500].map(compactTick)).toEqual(['0', '150', '450', '1,5k', '12k', '-2,5k']);
  });
});
