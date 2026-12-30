/**
 * Lists transactions that repeat another one after a bank resync. Prints ids and
 * counts only. Dry run unless --apply is given, and it never deletes.
 *
 *   cd backend && npx tsx scripts/mark-duplicate-transactions.ts [--apply]
 *
 * Reads TURSO_DATABASE_URL, else ./db/konto.db. Run it after every connection
 * has synced once on this version: that sync records which identical charges the
 * bank really sends twice.
 */
import 'dotenv/config';
import db from '../src/db.js';
import { findDuplicates, markDuplicates } from '../src/transactions/cleanup.js';

const apply = process.argv.includes('--apply');
const accounts = apply ? await markDuplicates(db) : (await findDuplicates(db)).accounts;

console.log(apply ? 'APPLY: duplicates marked (nothing deleted)' : 'DRY RUN: nothing written (use --apply to mark)');
for (const { bankAccountId, pairs } of accounts) {
  console.log(`bank_account_id=${bankAccountId} duplicates=${pairs.length}`);
  console.log(`  duplicate->kept: ${pairs.map((p) => `${p.duplicateId}->${p.keptId}`).join(' ')}`);
}
console.log(`total=${accounts.reduce((n, a) => n + a.pairs.length, 0)} accounts=${accounts.length}`);
