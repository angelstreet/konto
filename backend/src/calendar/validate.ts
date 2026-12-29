/** Checks on what the client sends. Shared with the demo. */
export const isDay = (v: unknown): v is string =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

/** Keys the engine can produce. Stays are information only and cannot be marked. */
export const isEventKey = (v: unknown): v is string =>
  typeof v === 'string' && /^(loan:\d+:\d{4}-\d{2}|tax:[a-z_]+:\d+:\d{4}-\d{2}|sub:\d+:\d{4}-\d{2}|(rent|charge):\d+:\d+:\d{4}-\d{2}|expected:[\w-]{1,64}|custom:\d+)$/.test(v);

export const amountOrNull = (v: unknown): number | null | undefined => {
  if (v === null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && Math.abs(n) < 1e10 ? Math.round(n * 100) / 100 : undefined;
};
