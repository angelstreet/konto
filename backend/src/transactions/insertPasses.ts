import { labelsMatch } from '../dedupe.js';
import type { QueryDb } from './countable.types.js';
import { MIN_REPLAY_ROWS, PASS_GAP_MS } from './dedupe.constants.js';
import type { DedupeRow, InsertPasses } from './dedupe.types.js';

const createdMs = (row: DedupeRow) => Date.parse(`${String(row.created_at || '').replace(' ', 'T')}Z`);
const slot = (row: DedupeRow) => `${row.date}|${Number(row.amount).toFixed(2)}`;
const repeats = (a: DedupeRow, b: DedupeRow) => slot(a) === slot(b) && labelsMatch(a.label, b.label);

/** True when the rows from `at` replay a sequence the current pass already holds. */
function startsReplay(rows: DedupeRow[], at: number, seen: number[]): boolean {
  return seen.some((from) => {
    let length = 0;
    while (length < MIN_REPLAY_ROWS && from + length < at && at + length < rows.length
      && repeats(rows[from + length], rows[at + length])) length++;
    return length === MIN_REPLAY_ROWS;
  });
}

/** Passes of one account's rows that predate `sync_batch`, read from insertion order. */
function splitLegacyRows(rows: DedupeRow[], passes: InsertPasses, account: string): void {
  let pass = 0;
  let seen = new Map<string, number[]>();
  rows.forEach((row, i) => {
    const gap = i > 0 && Math.abs(createdMs(row) - createdMs(rows[i - 1])) > PASS_GAP_MS;
    if (gap || startsReplay(rows, i, seen.get(slot(row)) ?? [])) {
      pass++;
      seen = new Map();
    }
    seen.set(slot(row), [...(seen.get(slot(row)) ?? []), i]);
    passes.set(String(row.id), `${account}:${pass}`);
  });
}

/**
 * The insertion pass of each row: its `sync_batch`, which is one payload, or for
 * older rows a stretch of inserts with no pause and no replayed sequence. Rows
 * with neither are left out. `rows` must hold whole accounts.
 */
export function assignInsertPasses(rows: DedupeRow[]): InsertPasses {
  const passes: InsertPasses = new Map();
  const legacy = new Map<string, DedupeRow[]>();
  for (const row of rows) {
    if (row.sync_batch) {
      passes.set(String(row.id), String(row.sync_batch));
    } else if (!Number.isNaN(createdMs(row))) {
      const account = String(row.bank_account_id);
      if (!legacy.has(account)) legacy.set(account, []);
      legacy.get(account)!.push(row);
    }
  }
  for (const [account, accountRows] of legacy) {
    splitLegacyRows(accountRows.sort((a, b) => Number(a.id) - Number(b.id)), passes, account);
  }
  return passes;
}

/** Passes over a user's whole history, for callers that dedupe a filtered list. */
export async function loadInsertPasses(db: QueryDb, userId: number): Promise<InsertPasses> {
  const res = await db.execute({
    sql: `SELECT t.* FROM transactions t JOIN bank_accounts ba ON ba.id = t.bank_account_id
          WHERE ba.user_id = ?`,
    args: [userId],
  });
  return assignInsertPasses(res.rows as any[]);
}
