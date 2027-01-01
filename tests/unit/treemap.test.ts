import { describe, expect, it } from 'vitest';
import { treemapTiles } from '../../frontend/src/lib/treemap';

describe('treemapTiles', () => {
  it('gives large holdings a column and stacks the small ones, largest first', () => {
    const { columns, stack, stackShare } = treemapTiles([
      { key: 'checking', value: 10 }, { key: 'savings', value: 2 },
      { key: 'investment', value: 40 }, { key: 'real_estate', value: 44 }, { key: 'vehicle', value: 4 },
    ]);
    expect(columns.map(c => c.key)).toEqual(['real_estate', 'investment']);
    expect(stack.map(s => s.key)).toEqual(['checking', 'vehicle', 'savings']);
    expect(stackShare).toBeCloseTo(0.16);
  });

  it('keeps a column when every holding is small, and no stack for a single one', () => {
    const even = treemapTiles(Array.from({ length: 8 }, (_, i) => ({ key: String(i), value: 1 })));
    expect(even.columns).toHaveLength(1);
    expect(even.stack).toHaveLength(7);
    expect(treemapTiles([{ key: 'checking', value: 5 }])).toMatchObject({ stack: [], stackShare: 0 });
  });
});
