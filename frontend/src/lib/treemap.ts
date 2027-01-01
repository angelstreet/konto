export interface Slice { key: string; value: number }
export interface Tile extends Slice { share: number }

const WIDE = 0.2;

/**
 * Splits positive slices into full-height columns, wide enough for a name, and the small
 * ones that share a last column. Areas stay proportional to the values.
 */
export function treemapTiles(slices: Slice[]): { columns: Tile[]; stack: Tile[]; stackShare: number } {
  const sum = slices.reduce((s, x) => s + x.value, 0);
  const tiles = slices.map(s => ({ ...s, share: s.value / sum })).sort((a, b) => b.share - a.share);
  // The largest slice always gets a column.
  const columns = tiles.filter((tile, i) => i === 0 || tile.share >= WIDE);
  const stack = tiles.slice(columns.length);
  return { columns, stack, stackShare: stack.reduce((s, x) => s + x.share, 0) };
}
