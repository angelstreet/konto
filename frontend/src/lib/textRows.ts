export interface TextPiece { text: string; x: number; y: number; width: number }

/** Text pieces of a PDF page as lines, top to bottom, with columns set apart by several spaces. */
export function rowsOf(pieces: TextPiece[]): string {
  const rows: { y: number; pieces: TextPiece[] }[] = [];
  for (const piece of pieces) {
    if (!piece.text.trim()) continue;
    const row = rows.find(r => Math.abs(r.y - piece.y) < 3);
    if (row) row.pieces.push(piece);
    else rows.push({ y: piece.y, pieces: [piece] });
  }
  return rows.sort((a, b) => b.y - a.y).map(row => {
    let line = '', end = 0;
    for (const p of row.pieces.sort((a, b) => a.x - b.x)) {
      const gap = p.x - end;
      line += (line ? (gap > 9 ? '    ' : gap > 0.8 ? ' ' : '') : '') + p.text.trim();
      end = p.x + p.width;
    }
    return line;
  }).join('\n');
}
