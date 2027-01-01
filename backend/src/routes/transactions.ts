import { Hono } from 'hono';
import db from '../db.js';
import { encrypt, decrypt } from '../crypto.js';
import { getUserId, decryptBankConn, decryptCoinbaseConn, decryptBinanceConn, decryptDriveConn,
         POWENS_CLIENT_ID, POWENS_CLIENT_SECRET, POWENS_DOMAIN, POWENS_API, REDIRECT_URI,
         classifyAccountType, classifyAccountSubtype, classifyAccountUsage, extractPowensBankMeta,
         refreshPowensToken, getDriveAccessToken, sha256, generateApiKey, getClientIP,
         calcInvestmentDiff, calcInvDiff, formatCurrencyFR, escapeHtml, accountBalanceEur,
         getCryptoEurPrices, getFiatEurRates } from '../shared.js';
import { categorizeTransaction } from '../categorizer.js';
import { importCsvRows } from '../transactions/csvImport.js';
import { fetchClassifiedTransactions } from '../classificationService.js';
import { getPersistedRecurringSeries } from '../classificationService.js';
import { isCashAccount, ownTransferIds } from '../transactions/ownTransfers.js';
import { previousMonth, summarizeCategories } from '../transactions/categorySummary.js';
import { summarizeTags, tagMatcher } from '../transactions/tags.js';
import { withTags } from '../transactions/tagStore.js';

const router = new Hono();

/** Test for the `asset_id` filter: an id, or none/unlinked/null. Null when the value is not valid. */
function assetMatcher(filter: string | undefined): ((tx: { asset_id?: unknown }) => boolean) | null {
  if (!filter) return () => true;
  const wanted = filter.trim().toLowerCase();
  if (['none', 'unlinked', 'null'].includes(wanted)) return (tx) => tx.asset_id == null;
  const id = Number(wanted);
  return Number.isFinite(id) ? (tx) => tx.asset_id != null && Number(tx.asset_id) === id : null;
}

/** Test for the `category` filter: a category name, or uncategorized. */
function categoryMatcher(filter: string | undefined): (tx: { category?: unknown }) => boolean {
  if (!filter) return () => true;
  const asked = filter.trim().toLowerCase();
  const wanted = ['uncategorized', 'non_classe', 'non-classe'].includes(asked) ? 'autre' : asked;
  return (tx) => String(tx.category || '').toLowerCase() === wanted;
}

/** What spending and income leave out: own transfers, and accounts that hold no day-to-day money unless asked for. */
async function loadCounting(userId: number, accountId: string | undefined) {
  const [rows, accounts] = await Promise.all([
    fetchClassifiedTransactions(userId),
    db.execute({ sql: 'SELECT id, currency, type, hidden FROM bank_accounts WHERE user_id = ?', args: [userId] }),
  ]);
  const cash = new Set((accounts.rows as any[]).filter(isCashAccount).map((a) => Number(a.id)));
  return {
    own: ownTransferIds(rows as any[], accounts.rows as any[]),
    onCountedAccount: (tx: { bank_account_id: number }) => !!accountId || cash.has(Number(tx.bank_account_id)),
  };
}

router.get('/api/transactions', async (c) => {
  const userId = await getUserId(c);
  const accountId = c.req.query('account_id');
  const limit = parseInt(c.req.query('limit') || '100', 10);
  const offset = parseInt(c.req.query('offset') || '0', 10);
  const search = c.req.query('search');
  const usage = c.req.query('usage');
  const companyId = c.req.query('company_id');
  const year = c.req.query('year');
  const month = c.req.query('month'); // 1-12
  const categoryFilter = c.req.query('category');
  const assetFilter = c.req.query('asset_id');
  // debit | credit: only the rows counted on that side by /api/transactions/categories; all: on both sides
  const direction = c.req.query('direction');
  const counted = ['debit', 'credit', 'all'].includes(direction ?? '');

  let rows = await fetchClassifiedTransactions(userId, {
    accountId, usage, companyId, year, month, search,
    amountSign: direction === 'debit' || direction === 'credit' ? direction : null,
  }, { includePending: !counted });

  const onAsset = assetMatcher(assetFilter);
  if (!onAsset) return c.json({ error: 'invalid asset_id' }, 400);
  const onTag = tagMatcher(c.req.query('tag'));
  if (!onTag) return c.json({ error: 'invalid tag' }, 400);
  rows = (await withTags(userId, rows.filter(onAsset))).rows.filter(onTag);

  if (counted) {
    const { own, onCountedAccount } = await loadCounting(userId, accountId);
    rows = rows.filter((tx) => tx.amount !== 0 && !own.has(tx.id) && onCountedAccount(tx));
  }

  rows = rows.filter(categoryMatcher(categoryFilter));

  // Mark recurring transactions so the list can show a badge.
  try {
    const recurring = await getPersistedRecurringSeries(userId);
    const recurringMap = new Map(recurring.map((s) => [`${s.bank_account_id}|${s.counterparty_key}`, s]));
    for (const tx of rows) {
      const match = recurringMap.get(`${tx.bank_account_id}|${tx.counterparty_key}`);
      if (match) {
        tx.is_recurring = true;
        tx.recurring_id = match.id;
        tx.recurring_cadence = match.cadence;
      } else {
        tx.is_recurring = false;
        tx.recurring_id = null;
        tx.recurring_cadence = null;
      }
    }
  } catch {
    // Recurring detection must never break the transaction list.
  }

  const total = rows.length;
  const transactions = rows.slice(offset, offset + limit);

  // Get available years for the filter (scoped to account if filtered)
  let yearsWhere = 'ba.user_id = ?';
  const yearsParams: any[] = [userId];
  if (accountId) { yearsWhere += ' AND t.bank_account_id = ?'; yearsParams.push(accountId); }
  if (usage === 'personal') { yearsWhere += ' AND ba.usage = ?'; yearsParams.push('personal'); }
  else if (usage === 'professional') { yearsWhere += ' AND ba.usage = ?'; yearsParams.push('professional'); }
  else if (companyId) { yearsWhere += ' AND ba.company_id = ?'; yearsParams.push(companyId); }
  const yearsResult = await db.execute({
    sql: `SELECT DISTINCT strftime('%Y', t.date) as year FROM transactions t LEFT JOIN bank_accounts ba ON ba.id = t.bank_account_id WHERE ${yearsWhere} ORDER BY year DESC`,
    args: yearsParams,
  });
  const years = yearsResult.rows.map((r: any) => r.year).filter(Boolean);

  return c.json({ transactions, total, limit, offset, years });
});

// Spending and income per category for the same filters as the list, without the category filter itself.
router.get('/api/transactions/categories', async (c) => {
  const userId = await getUserId(c);
  const { account_id: accountId, usage, company_id: companyId, year, month, search, asset_id: assetFilter, tag } = c.req.query();
  const onAsset = assetMatcher(assetFilter);
  if (!onAsset) return c.json({ error: 'invalid asset_id' }, 400);
  const onTag = tagMatcher(tag);
  if (!onTag) return c.json({ error: 'invalid tag' }, 400);
  const fetchPeriod = (period: { year?: string; month?: string }) =>
    fetchClassifiedTransactions(userId, { accountId, usage, companyId, search, ...period });
  const [rows, before, { own, onCountedAccount }, prices, rates] = await Promise.all([
    fetchPeriod({ year, month }),
    year && month ? fetchPeriod(previousMonth(year, month)) : null,
    loadCounting(userId, accountId),
    getCryptoEurPrices(),
    getFiatEurRates(),
  ]);
  const keep = async (list: any[]) => {
    const counted = list.filter((row) => onAsset(row) && onCountedAccount(row));
    return tag ? (await withTags(userId, counted)).rows.filter(onTag) : counted;
  };
  return c.json(summarizeCategories(await keep(rows), before && await keep(before), own,
    (amount, currency) => accountBalanceEur({ balance: amount, currency }, prices, rates)));
});

// Money in and out per tag for the same filters as the list, without the tag filter itself.
router.get('/api/transactions/tags', async (c) => {
  const userId = await getUserId(c);
  const { account_id: accountId, usage, company_id: companyId, year, month, search, category, asset_id: assetFilter } = c.req.query();
  const onAsset = assetMatcher(assetFilter);
  if (!onAsset) return c.json({ error: 'invalid asset_id' }, 400);
  const [rows, { own, onCountedAccount }, prices, rates] = await Promise.all([
    fetchClassifiedTransactions(userId, { accountId, usage, companyId, year, month, search }),
    loadCounting(userId, accountId),
    getCryptoEurPrices(),
    getFiatEurRates(),
  ]);
  const inCategory = categoryMatcher(category);
  const tagged = await withTags(userId, rows.filter((row) => onAsset(row) && inCategory(row) && onCountedAccount(row)));
  return c.json(summarizeTags(tagged.rows, tagged.tags, own,
    (amount, currency) => accountBalanceEur({ balance: amount, currency }, prices, rates)));
});

// --- Company info from SIREN ---

// ========== CSV IMPORT ==========

router.post('/api/import/csv', async (c) => {
  const userId = await getUserId(c);
  const body = await c.req.json();
  const { account_id, rows } = body;
  // rows: array of { date: 'YYYY-MM-DD', amount: number, label: string }

  if (!account_id || !rows || !Array.isArray(rows)) {
    return c.json({ error: 'Missing account_id or rows' }, 400);
  }

  // Verify account belongs to user
  const acc = await db.execute({
    sql: 'SELECT id FROM bank_accounts WHERE id = ? AND user_id = ?',
    args: [account_id, userId],
  });
  if (acc.rows.length === 0) return c.json({ error: 'Account not found' }, 404);

  // Generate batch ID for this import (allows undo)
  const batchId = `import_${Date.now()}`;

  const { imported, skipped } = await importCsvRows(db, Number(account_id), rows, batchId);

  return c.json({ imported, skipped, total: rows.length, batch_id: batchId });
});

// Delete all transactions from a specific CSV import batch
router.delete('/api/import/csv/:batchId', async (c) => {
  const userId = await getUserId(c);
  const batchId = c.req.param('batchId');

  // A marked duplicate comes back if the row it repeats is deleted.
  await db.execute({
    sql: `UPDATE transactions SET duplicate_of = NULL WHERE duplicate_of IN (
            SELECT id FROM transactions WHERE tx_hash LIKE ? || '%'
              AND bank_account_id IN (SELECT id FROM bank_accounts WHERE user_id = ?))`,
    args: [batchId + '_', userId],
  });

  const result = await db.execute({
    sql: `DELETE FROM transactions WHERE tx_hash LIKE ? || '%'
          AND bank_account_id IN (SELECT id FROM bank_accounts WHERE user_id = ?)`,
    args: [batchId + '_', userId],
  });

  return c.json({ deleted: result.rowsAffected });
});

// List CSV import batches for an account
router.get('/api/import/csv/batches/:accountId', async (c) => {
  const userId = await getUserId(c);
  const accountId = parseInt(c.req.param('accountId'));

  const result = await db.execute({
    sql: `SELECT
            SUBSTR(tx_hash, 1, INSTR(tx_hash, '_', INSTR(tx_hash, '_') + 1 + LENGTH('import_')) - 1) as batch_prefix,
            MIN(date) as from_date, MAX(date) as to_date, COUNT(*) as count,
            MIN(created_at) as imported_at
          FROM transactions
          WHERE bank_account_id = ? AND tx_hash LIKE 'import_%'
            AND bank_account_id IN (SELECT id FROM bank_accounts WHERE user_id = ?)
          GROUP BY batch_prefix
          ORDER BY imported_at DESC`,
    args: [accountId, userId],
  });

  // Simpler approach: group by batch prefix (import_TIMESTAMP)
  // tx_hash format: import_1234567890_2025-03-15_-950_VIRSEPALOYERNOISY
  const batches: any[] = [];
  const batchMap = new Map<string, any>();

  const allCsv = await db.execute({
    sql: `SELECT tx_hash, date, amount, created_at FROM transactions
          WHERE bank_account_id = ? AND tx_hash LIKE 'import_%'
            AND bank_account_id IN (SELECT id FROM bank_accounts WHERE user_id = ?)
          ORDER BY date`,
    args: [accountId, userId],
  });

  for (const row of allCsv.rows as any[]) {
    // Extract batch_id: import_TIMESTAMP from tx_hash
    const match = (row.tx_hash as string).match(/^(import_\d+)_/);
    if (!match) continue;
    const bid = match[1];
    if (!batchMap.has(bid)) {
      batchMap.set(bid, { batch_id: bid, from_date: row.date, to_date: row.date, count: 0, imported_at: row.created_at });
    }
    const b = batchMap.get(bid)!;
    b.count++;
    if (row.date < b.from_date) b.from_date = row.date;
    if (row.date > b.to_date) b.to_date = row.date;
  }

  return c.json([...batchMap.values()].sort((a, b) => b.imported_at.localeCompare(a.imported_at)));
});




export default router;
