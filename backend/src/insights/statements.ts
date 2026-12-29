import { PLACEHOLDERS, TEMPLATES } from './templates.js';
import type { Direction, Figures, InsightLine, Statement } from './types.js';

const MIN_LINES = 3;

const statement = (id: Statement['id'], direction: Direction): Statement =>
  ({ id, direction, placeholders: PLACEHOLDERS[id][direction] ?? [] });

/** Three to five statements: net worth and spending always, the rest when there is something to say. */
export function buildStatements(f: Figures): Statement[] {
  const list: Statement[] = [
    statement('net_worth', f.net_worth?.direction ?? 'none'),
    statement('spending', f.spending?.direction ?? 'none'),
  ];
  const hasRent = !!f.rental && (f.rental.current > 0 || f.rental.previous > 0);
  if (hasRent) list.push(statement('rental', f.rental!.direction));
  if (f.portfolio) list.push(statement('portfolio', f.portfolio.direction));
  if (f.unusual.length) list.push(statement('unusual', 'info'));
  for (const id of ['unusual', 'rental', 'portfolio'] as const) {
    if (list.length >= MIN_LINES) break;
    if (!list.some((s) => s.id === id)) list.push(statement(id, 'none'));
  }
  return list;
}

export const templateLine = (s: Statement): InsightLine =>
  ({ id: s.id, direction: s.direction, text: TEMPLATES[s.id][s.direction]! });
