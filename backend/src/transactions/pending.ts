/** UTC day, the same basis as snapshots and the date filters. */
export function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Not booked yet: flagged `coming` by the bank, or dated after today. */
export function isPending(row: { date?: unknown; coming?: unknown }, today = todayIso()): boolean {
  return Number(row.coming || 0) === 1 || String(row.date || '').slice(0, 10) > today;
}
