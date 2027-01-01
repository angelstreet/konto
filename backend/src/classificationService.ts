import db from './db.js';
import { normalizeLabel } from './normalizer.js';
import { dedupeTransactions } from './dedupe.js';
import { isPending } from './transactions/pending.js';
import { loadInsertPasses } from './transactions/insertPasses.js';
import {
  classifyTransaction,
  findMatchingUserRule,
  categoryMeta,
  UNCATEGORIZED_CATEGORY,
} from './categorizer.js';
import { syncSystemRules } from './systemRules.js';
import {
  detectRecurring,
  cadenceMonthlyAmount,
  cadenceYearlyAmount,
  CADENCE_RANGES,
  type Cadence,
  type RecurringInputTx,
} from './recurring.js';

export interface CategoryRuleRow {
  id: number;
  user_id: number;
  pattern: string;
  match_type: string;
  category: string;
  scope: string;
  priority: number;
  source: string;
  asset_id?: number | null;
  created_at?: string;
}

export interface CounterpartyRow {
  id: number;
  user_id: number;
  normalized_key: string;
  display_name: string | null;
  default_category: string | null;
  kind: string | null;
  created_at?: string;
}

export interface ClassificationContext {
  rules: CategoryRuleRow[];
  counterparties: Map<string, CounterpartyRow>;
}

export function normalizeScopeParam(scope: string | null | undefined): 'personal' | 'professional' | null {
  if (!scope) return null;
  const s = scope.toLowerCase();
  if (s === 'perso' || s === 'personal') return 'personal';
  if (s === 'pro' || s === 'professional') return 'professional';
  return null;
}

export async function ensureSystemRules(userId: number): Promise<void> {
  await syncSystemRules(db, userId);
}

export async function loadClassificationContext(userId: number): Promise<ClassificationContext> {
  const [rulesRes, cpRes] = await Promise.all([
    db.execute({
      sql: 'SELECT * FROM category_rules WHERE user_id = ? ORDER BY priority DESC, id ASC',
      args: [userId],
    }),
    db.execute({
      sql: 'SELECT * FROM counterparties WHERE user_id = ?',
      args: [userId],
    }),
  ]);
  const counterparties = new Map<string, CounterpartyRow>();
  for (const row of cpRes.rows as any[]) {
    counterparties.set(String(row.normalized_key), row as CounterpartyRow);
  }
  return { rules: rulesRes.rows as any as CategoryRuleRow[], counterparties };
}

export function classifyDbRow(row: any, ctx: ClassificationContext) {
  const label = row.label || '';
  const norm = normalizeLabel(label);
  const ck = row.counterparty_key || norm.counterpartyKey;
  const counterparty = ctx.counterparties.get(ck) || ctx.counterparties.get(norm.key);
  const usage = row.account_usage || row.usage || null;
  const result = classifyTransaction(label, {
    override: row.category_override || null,
    userRules: ctx.rules,
    counterpartyDefault: counterparty?.default_category || null,
    usage,
  });
  return {
    category: result.category,
    icon: result.icon,
    color: result.color,
    category_source: result.source,
    counterparty_key: ck,
    normalized_key: norm.key,
    sub_key: norm.subKey,
    display_name: counterparty?.display_name || norm.display,
  };
}

export interface TransactionQuery {
  accountId?: string | number | null;
  usage?: string | null;
  companyId?: string | number | null;
  year?: string | null;
  month?: string | null;
  search?: string | null;
  from?: string | null;
  to?: string | null;
  amountSign?: 'debit' | 'credit' | null;
}

export function buildTransactionWhere(userId: number, q: TransactionQuery): { where: string; params: any[] } {
  let where = 'ba.user_id = ?';
  const params: any[] = [userId];
  if (q.accountId) { where += ' AND t.bank_account_id = ?'; params.push(q.accountId); }
  if (q.search) { where += ' AND t.label LIKE ?'; params.push(`%${q.search}%`); }
  if (q.from) { where += ' AND t.date >= ?'; params.push(q.from); }
  if (q.to) { where += ' AND t.date <= ?'; params.push(q.to); }
  if (q.amountSign === 'debit') where += ' AND t.amount < 0';
  if (q.amountSign === 'credit') where += ' AND t.amount >= 0';
  if (q.year && q.month) {
    const m = q.month.padStart(2, '0');
    where += ' AND t.date >= ? AND t.date < ?';
    const startDate = `${q.year}-${m}-01`;
    const nextMonth = parseInt(q.month, 10) === 12
      ? `${parseInt(q.year, 10) + 1}-01-01`
      : `${q.year}-${String(parseInt(q.month, 10) + 1).padStart(2, '0')}-01`;
    params.push(startDate, nextMonth);
  } else if (q.year) {
    where += " AND strftime('%Y', t.date) = ?";
    params.push(q.year);
  }
  if (q.usage === 'personal') { where += ' AND ba.usage = ?'; params.push('personal'); }
  else if (q.usage === 'professional') { where += ' AND ba.usage = ?'; params.push('professional'); }
  if (q.companyId) { where += ' AND ba.company_id = ?'; params.push(q.companyId); }
  return { where, params };
}

export interface ClassifiedTransactionRow {
  id: number;
  bank_account_id: number;
  date: string;
  amount: number;
  label: string;
  category: string;
  category_override: string | null;
  category_source: string;
  icon: string;
  color: string;
  counterparty_key: string;
  normalized_key: string;
  sub_key: string | null;
  display_name: string;
  account_usage: string | null;
  is_recurring?: boolean;
  recurring_id?: number | null;
  recurring_cadence?: string | null;
  /** Resolved via: explicit tx link → matching user rule → recurring series. */
  asset_id?: number | null;
  asset_name?: string | null;
  asset_source?: 'direct' | 'rule' | 'series' | null;
  [key: string]: any;
}

export interface AssetResolutionContext {
  assetNames: Map<number, string>;
  /** `${bank_account_id}|${counterparty_key}` → asset_id, for linked series. */
  seriesAssets: Map<string, number>;
}

export async function loadAssetResolutionContext(userId: number): Promise<AssetResolutionContext> {
  const [assetsRes, seriesRes] = await Promise.all([
    db.execute({ sql: 'SELECT id, name FROM assets WHERE user_id = ?', args: [userId] }),
    db.execute({
      sql: `SELECT rs.bank_account_id, rs.asset_id, c.normalized_key
            FROM recurring_series rs
            JOIN counterparties c ON c.id = rs.counterparty_id
            WHERE rs.user_id = ? AND rs.asset_id IS NOT NULL`,
      args: [userId],
    }),
  ]);
  const assetNames = new Map<number, string>();
  for (const row of assetsRes.rows as any[]) {
    assetNames.set(Number(row.id), String(row.name || ''));
  }
  const seriesAssets = new Map<string, number>();
  for (const row of seriesRes.rows as any[]) {
    seriesAssets.set(`${row.bank_account_id}|${row.normalized_key}`, Number(row.asset_id));
  }
  return { assetNames, seriesAssets };
}

/** Explicit tx asset → matching user rule asset → recurring series asset. */
export function resolveTransactionAsset(
  row: {
    asset_id?: number | null;
    label?: string | null;
    counterparty_key?: string | null;
    bank_account_id?: number | string;
    account_usage?: string | null;
    usage?: string | null;
    /** Present when the transaction has an explicit manual asset link/unlink. */
    asset_override_present?: number | string | null;
    asset_override_asset_id?: number | null;
  },
  ctx: ClassificationContext,
  resolution: AssetResolutionContext,
): { asset_id: number | null; asset_name: string | null; asset_source: 'direct' | 'rule' | 'series' | null } {
  // A manual override (link or explicit unlink) always wins over rules/series.
  if (row.asset_override_present != null) {
    const overrideAssetId = row.asset_override_asset_id != null ? Number(row.asset_override_asset_id) : null;
    if (overrideAssetId != null && resolution.assetNames.has(overrideAssetId)) {
      return { asset_id: overrideAssetId, asset_name: resolution.assetNames.get(overrideAssetId) || null, asset_source: 'direct' };
    }
    return { asset_id: null, asset_name: null, asset_source: null };
  }

  let assetId: number | null = row.asset_id != null ? Number(row.asset_id) : null;
  let source: 'direct' | 'rule' | 'series' | null = assetId != null ? 'direct' : null;

  if (assetId == null) {
    const usage = row.account_usage || row.usage || null;
    const rule = findMatchingUserRule(row.label || '', { userRules: ctx.rules, usage }, { requireAsset: true });
    if (rule && rule.asset_id != null) {
      assetId = Number(rule.asset_id);
      source = 'rule';
    }
  }
  if (assetId == null) {
    const ck = row.counterparty_key || normalizeLabel(row.label || '').counterpartyKey;
    const seriesAsset = resolution.seriesAssets.get(`${row.bank_account_id}|${ck}`);
    if (seriesAsset != null) {
      assetId = seriesAsset;
      source = 'series';
    }
  }
  if (assetId != null && !resolution.assetNames.has(assetId)) {
    // Asset deleted, or owned by someone else: never expose it.
    return { asset_id: null, asset_name: null, asset_source: null };
  }
  return {
    asset_id: assetId,
    asset_name: assetId != null ? resolution.assetNames.get(assetId) || null : null,
    asset_source: source,
  };
}

/**
 * Fetch the user's transactions, collapse read-side duplicates, then apply the
 * priority classification engine. Nothing is deleted from the database.
 */
export async function fetchClassifiedTransactions(
  userId: number,
  q: TransactionQuery = {},
  opts: { classify?: boolean; dedupe?: boolean; includePending?: boolean } = {},
): Promise<ClassifiedTransactionRow[]> {
  const { where, params } = buildTransactionWhere(userId, q);
  const rows = await db.execute({
    sql: `SELECT t.*,
                 o.id as asset_override_present, o.asset_id as asset_override_asset_id,
                 ba.name as account_name, ba.custom_name as account_custom_name,
                 ba.currency as account_currency, ba.usage as account_usage,
                 ba.company_id as company_id,
                 (SELECT group_concat(l.tag_id || ':' || l.state) FROM transaction_tag_links l
                  WHERE l.transaction_id = t.id) as tag_links
          FROM transactions t JOIN bank_accounts ba ON ba.id = t.bank_account_id
          LEFT JOIN transaction_asset_overrides o
            ON o.user_id = ba.user_id AND o.transaction_id = t.id
          WHERE ${where} ORDER BY t.date DESC, t.id DESC`,
    args: params,
  });
  const unique = opts.dedupe === false
    ? (rows.rows as any[])
    : dedupeTransactions(rows.rows as any[], await loadInsertPasses(db, userId));
  const deduped = unique
    .map((row) => ({ ...row, pending: isPending(row) }))
    .filter((row) => opts.includePending || !row.pending);
  if (opts.classify === false) return deduped as ClassifiedTransactionRow[];
  const ctx = await loadClassificationContext(userId);
  const resolution = await loadAssetResolutionContext(userId);
  return deduped.map((row) => {
    const cls = classifyDbRow(row, ctx);
    const asset = resolveTransactionAsset({ ...row, counterparty_key: row.counterparty_key || cls.counterparty_key }, ctx, resolution);
    return { ...row, ...cls, ...asset } as ClassifiedTransactionRow;
  });
}

function inferKind(category: string | null | undefined): string {
  if (!category) return 'merchant';
  if (category === 'prêt' || category === 'assurance emprunteur') return 'loan';
  if (['électricité', 'gaz', 'eau', 'énergie', 'telecom'].includes(category)) return 'utility';
  if (['loisirs', 'logiciels pro', 'hébergement', 'assurance'].includes(category)) return 'subscription';
  if (['impôts', 'frais bancaires'].includes(category)) return 'institution';
  return 'merchant';
}

export async function ensureCounterparty(
  userId: number,
  normalizedKey: string,
  displayName: string | null,
  defaultCategory?: string | null,
): Promise<CounterpartyRow> {
  const existing = await db.execute({
    sql: 'SELECT * FROM counterparties WHERE user_id = ? AND normalized_key = ?',
    args: [userId, normalizedKey],
  });
  if (existing.rows.length > 0) {
    const row = existing.rows[0] as any as CounterpartyRow;
    if (defaultCategory !== undefined && defaultCategory !== null) {
      await db.execute({
        sql: 'UPDATE counterparties SET default_category = ?, display_name = COALESCE(display_name, ?) WHERE id = ?',
        args: [defaultCategory, displayName, row.id],
      });
      return { ...row, default_category: defaultCategory, display_name: row.display_name || displayName };
    }
    return row;
  }
  const ins = await db.execute({
    sql: `INSERT INTO counterparties (user_id, normalized_key, display_name, default_category, kind)
          VALUES (?, ?, ?, ?, ?)`,
    args: [userId, normalizedKey, displayName, defaultCategory ?? null, inferKind(defaultCategory)],
  });
  return {
    id: Number(ins.lastInsertRowid),
    user_id: userId,
    normalized_key: normalizedKey,
    display_name: displayName,
    default_category: defaultCategory ?? null,
    kind: inferKind(defaultCategory),
  };
}

export interface RecurringSeriesResponse {
  id: number;
  user_id: number;
  counterparty_id: number | null;
  counterparty_key: string;
  display_name: string;
  kind: string | null;
  bank_account_id: number | null;
  account_name: string | null;
  usage: string;
  cadence: Cadence;
  expected_amount: number;
  amount_varies: boolean;
  last_seen: string | null;
  next_expected: string | null;
  status: string;
  user_confirmed: boolean;
  asset_id: number | null;
  asset_name: string | null;
  category: string;
  icon: string;
  color: string;
  missed: boolean;
  occurrences: number;
  first_seen: string | null;
  sample_label: string | null;
  monthly_amount: number;
  yearly_amount: number;
}

async function fetchRecurringRows(userId: number, scope: 'personal' | 'professional' | null, companyId?: number | null): Promise<RecurringSeriesResponse[]> {
  let where = "rs.user_id = ? AND rs.status != 'inactive'";
  const params: any[] = [userId];
  if (scope) { where += ' AND rs.usage = ?'; params.push(scope); }
  if (companyId != null) { where += ' AND ba.company_id = ?'; params.push(companyId); }
  const result = await db.execute({
    sql: `SELECT rs.*, c.normalized_key, c.display_name, c.kind,
                 ba.name as account_name, ba.custom_name as account_custom_name,
                 a.name as asset_name
          FROM recurring_series rs
          LEFT JOIN counterparties c ON c.id = rs.counterparty_id
          LEFT JOIN bank_accounts ba ON ba.id = rs.bank_account_id
          LEFT JOIN assets a ON a.id = rs.asset_id AND a.user_id = rs.user_id
          WHERE ${where}
          ORDER BY rs.expected_amount DESC, rs.id ASC`,
    args: params,
  });
  const today = new Date().toISOString().slice(0, 10);
  return (result.rows as any[]).map((row) => {
    const cadence = (row.cadence || 'monthly') as Cadence;
    const expected = Math.abs(Number(row.expected_amount) || 0);
    const meta = categoryMeta(row.category || 'autre');
    const nextExpected = row.next_expected || null;
    return {
      id: row.id,
      user_id: row.user_id,
      counterparty_id: row.counterparty_id,
      counterparty_key: row.normalized_key || '',
      display_name: row.display_name || row.normalized_key || 'Inconnu',
      kind: row.kind || null,
      bank_account_id: row.bank_account_id,
      account_name: row.account_custom_name || row.account_name || null,
      usage: row.usage || 'personal',
      cadence,
      expected_amount: Math.round(expected * 100) / 100,
      amount_varies: !!row.amount_varies,
      last_seen: row.last_seen || null,
      next_expected: nextExpected,
      status: row.status || 'active',
      user_confirmed: !!row.user_confirmed,
      asset_id: row.asset_id != null ? Number(row.asset_id) : null,
      asset_name: row.asset_name ?? null,
      category: row.category || 'autre',
      icon: meta.icon,
      color: meta.color,
      missed: !!(nextExpected && nextExpected < today && row.status !== 'ignored'),
      occurrences: 0,
      first_seen: null,
      sample_label: null,
      monthly_amount: cadenceMonthlyAmount(expected, cadence),
      yearly_amount: cadenceYearlyAmount(expected, cadence),
    };
  });
}

/**
 * Read persisted recurring series for list badges without re-running detection.
 * Only seeds detection once for users with no persisted series yet.
 */
export async function getPersistedRecurringSeries(userId: number): Promise<RecurringSeriesResponse[]> {
  const countRes = await db.execute({
    sql: 'SELECT COUNT(*) as cnt FROM recurring_series WHERE user_id = ?',
    args: [userId],
  });
  const count = Number((countRes.rows[0] as any)?.cnt || 0);
  if (count === 0) return detectAndPersistRecurring(userId);
  return fetchRecurringRows(userId, null);
}

export async function detectAndPersistRecurring(
  userId: number,
  opts: { persist?: boolean; today?: string } = {},
): Promise<RecurringSeriesResponse[]> {
  const persist = opts.persist !== false;
  const today = opts.today || new Date().toISOString().slice(0, 10);

  const rowsRes = await db.execute({
    sql: `SELECT t.*,
                 ba.usage as account_usage
          FROM transactions t JOIN bank_accounts ba ON ba.id = t.bank_account_id
          WHERE ba.user_id = ? AND t.amount < 0 AND t.date IS NOT NULL
          ORDER BY t.date ASC, t.id ASC`,
    args: [userId],
  });
  const deduped = dedupeTransactions(rowsRes.rows as any[], await loadInsertPasses(db, userId)).filter((row) => !isPending(row));
  const ctx = await loadClassificationContext(userId);

  const input: RecurringInputTx[] = deduped.map((row) => {
    const cls = classifyDbRow(row, ctx);
    return {
      id: row.id,
      bank_account_id: Number(row.bank_account_id),
      date: String(row.date).slice(0, 10),
      amount: Number(row.amount),
      label: row.label || '',
      category: cls.category,
      usage: row.account_usage || 'personal',
      counterparty_key: cls.counterparty_key,
    };
  });

  const detected = detectRecurring(input, { today });
  const detectedMap = new Map(detected.map((d) => [`${d.bank_account_id}|${d.counterpartyKey}`, d]));

  if (persist) {
    const seenIds: number[] = [];
    for (const series of detected) {
      const cp = await ensureCounterparty(userId, series.counterpartyKey, series.display, null);
      const existing = await db.execute({
        sql: 'SELECT * FROM recurring_series WHERE user_id = ? AND counterparty_id = ? AND bank_account_id = ?',
        args: [userId, cp.id, series.bank_account_id],
      });
      if (existing.rows.length > 0) {
        const row = existing.rows[0] as any;
        seenIds.push(Number(row.id));
        if (row.user_confirmed) {
          // User-confirmed edits win over the detector; keep refresh metadata only.
          await db.execute({
            sql: `UPDATE recurring_series
                  SET last_seen = ?, amount_varies = ?, usage = ?, updated_at = datetime('now')
                  WHERE id = ?`,
            args: [series.last_seen, series.amount_varies ? 1 : 0, series.usage, row.id],
          });
        } else {
          await db.execute({
            sql: `UPDATE recurring_series
                  SET cadence = ?, expected_amount = ?, amount_varies = ?, last_seen = ?,
                      next_expected = ?, usage = ?, category = ?,
                      status = CASE WHEN status IN ('ignored', 'paused') THEN status ELSE 'active' END,
                      updated_at = datetime('now')
                  WHERE id = ?`,
            args: [
              series.cadence, series.expected_amount, series.amount_varies ? 1 : 0,
              series.last_seen, series.next_expected, series.usage, series.category, row.id,
            ],
          });
        }
      } else {
        const ins = await db.execute({
          sql: `INSERT INTO recurring_series
                  (user_id, counterparty_id, bank_account_id, usage, cadence, expected_amount,
                   amount_varies, last_seen, next_expected, status, user_confirmed, category)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', 0, ?)`,
          args: [
            userId, cp.id, series.bank_account_id, series.usage, series.cadence,
            series.expected_amount, series.amount_varies ? 1 : 0, series.last_seen,
            series.next_expected, series.category,
          ],
        });
        seenIds.push(Number(ins.lastInsertRowid));
      }
    }

    // Deactivate auto-detected series that disappeared, never user-confirmed ones.
    const activeRows = await db.execute({
      sql: "SELECT id FROM recurring_series WHERE user_id = ? AND status = 'active' AND user_confirmed = 0",
      args: [userId],
    });
    for (const row of activeRows.rows as any[]) {
      if (!seenIds.includes(Number(row.id))) {
        await db.execute({
          sql: "UPDATE recurring_series SET status = 'inactive', updated_at = datetime('now') WHERE id = ?",
          args: [row.id],
        });
      }
    }
  }

  const list = await fetchRecurringRows(userId, null);
  for (const item of list) {
    const det = detectedMap.get(`${item.bank_account_id}|${item.counterparty_key}`);
    if (det) {
      item.occurrences = det.occurrences;
      item.first_seen = det.first_seen;
      item.sample_label = det.sample_label;
    }
  }
  return list;
}

export async function getRecurringResponse(
  userId: number,
  scopeParam?: string | null,
  companyParam?: string | number | null,
): Promise<{
  series: RecurringSeriesResponse[];
  count: number;
  total_monthly: number;
  total_yearly: number;
  fixed_count: number;
  variable_count: number;
  missed_count: number;
  scope: string;
}> {
  const scope = normalizeScopeParam(scopeParam);
  let companyId: number | null = null;
  if (companyParam != null && companyParam !== '') {
    const parsed = Number(companyParam);
    companyId = Number.isFinite(parsed) ? parsed : null;
    if (companyId == null) return { series: [], count: 0, total_monthly: 0, total_yearly: 0, fixed_count: 0, variable_count: 0, missed_count: 0, scope: scope || 'all' };
  }
  const all = await detectAndPersistRecurring(userId);
  const scoped = await fetchRecurringRows(userId, scope, companyId);
  const allowedIds = new Set(scoped.map((s) => s.id));
  const series = companyId == null
    ? (scope ? all.filter((s) => s.usage === scope) : all)
    : all.filter((s) => allowedIds.has(s.id));
  const activeSeries = series.filter((s) => s.status === 'active');
  const totalMonthly = activeSeries.reduce((s, r) => s + r.monthly_amount, 0);
  const totalYearly = activeSeries.reduce((s, r) => s + r.yearly_amount, 0);
  return {
    series,
    count: activeSeries.length,
    total_monthly: Math.round(totalMonthly * 100) / 100,
    total_yearly: Math.round(totalYearly * 100) / 100,
    fixed_count: activeSeries.filter((s) => !s.amount_varies).length,
    variable_count: activeSeries.filter((s) => s.amount_varies).length,
    missed_count: activeSeries.filter((s) => s.missed).length,
    scope: scope || 'all',
  };
}

export async function getRecurringSeriesById(userId: number, id: number): Promise<RecurringSeriesResponse | null> {
  const all = await fetchRecurringRows(userId, null);
  return all.find((s) => s.id === id) || null;
}

export function recurringToLegacySubscription(series: RecurringSeriesResponse) {
  return {
    id: series.id,
    merchant: series.display_name,
    amount: -series.expected_amount,
    frequency: series.cadence === 'annual' ? 'yearly' : series.cadence,
    cadence: series.cadence,
    category: series.category,
    icon: series.icon,
    color: series.color,
    lastDate: series.last_seen,
    nextExpected: series.next_expected,
    firstDate: series.first_seen,
    totalYearly: -series.yearly_amount,
    amount_varies: series.amount_varies,
    missed: series.missed,
    user_confirmed: series.user_confirmed,
    status: series.status,
  };
}

export async function getCounterparties(userId: number, opts: { uncategorized?: boolean } = {}) {
  const rowsRes = await db.execute({
    sql: `SELECT t.*, ba.usage as account_usage
          FROM transactions t JOIN bank_accounts ba ON ba.id = t.bank_account_id
          WHERE ba.user_id = ? ORDER BY t.date DESC, t.id DESC`,
    args: [userId],
  });
  const deduped = dedupeTransactions(rowsRes.rows as any[], await loadInsertPasses(db, userId)).filter((row) => !isPending(row));
  const ctx = await loadClassificationContext(userId);
  const groups = new Map<string, {
    normalized_key: string;
    display_name: string;
    category: string;
    default_category: string | null;
    counterparty_id: number | null;
    kind: string | null;
    tx_count: number;
    total_amount: number;
    last_seen: string;
    uncategorized: boolean;
  }>();

  for (const row of deduped) {
    const cls = classifyDbRow(row, ctx);
    const ck = cls.counterparty_key;
    if (!groups.has(ck)) {
      const cp = ctx.counterparties.get(ck) || ctx.counterparties.get(cls.normalized_key);
      groups.set(ck, {
        normalized_key: ck,
        display_name: cp?.display_name || cls.display_name,
        category: cls.category,
        default_category: cp?.default_category || null,
        counterparty_id: cp?.id ?? null,
        kind: cp?.kind ?? inferKind(cls.category),
        tx_count: 0,
        total_amount: 0,
        last_seen: String(row.date || '').slice(0, 10),
        uncategorized: cls.category === UNCATEGORIZED_CATEGORY,
      });
    }
    const g = groups.get(ck)!;
    g.tx_count++;
    g.total_amount += Math.abs(Number(row.amount) || 0);
    if (String(row.date || '').slice(0, 10) > g.last_seen) g.last_seen = String(row.date).slice(0, 10);
  }

  let list = [...groups.values()].map((g) => ({
    ...g,
    total_amount: Math.round(g.total_amount * 100) / 100,
  }));
  if (opts.uncategorized) list = list.filter((g) => g.uncategorized);
  list.sort((a, b) => b.tx_count - a.tx_count || b.total_amount - a.total_amount);
  return list;
}

export async function upsertUserRule(
  userId: number,
  input: {
    pattern: string;
    match_type?: string;
    category: string;
    scope?: string;
    priority?: number;
    asset_id?: number | null;
  },
): Promise<CategoryRuleRow> {
  const matchType = (input.match_type || 'contains').toLowerCase();
  const scope = input.scope || 'all';
  const priority = Number.isFinite(Number(input.priority)) ? Number(input.priority) : 100;
  const hasAsset = input.asset_id !== undefined;
  const assetId = hasAsset && input.asset_id !== null ? Number(input.asset_id) : null;
  const existing = await db.execute({
    sql: `SELECT * FROM category_rules
          WHERE user_id = ? AND pattern = ? AND match_type = ? AND scope = ? AND source = 'user'`,
    args: [userId, input.pattern, matchType, scope],
  });
  if (existing.rows.length > 0) {
    const id = Number((existing.rows[0] as any).id);
    if (hasAsset) {
      await db.execute({
        sql: 'UPDATE category_rules SET category = ?, priority = ?, asset_id = ? WHERE id = ?',
        args: [input.category, priority, assetId, id],
      });
    } else {
      await db.execute({
        sql: 'UPDATE category_rules SET category = ?, priority = ? WHERE id = ?',
        args: [input.category, priority, id],
      });
    }
    const updated = await db.execute({ sql: 'SELECT * FROM category_rules WHERE id = ?', args: [id] });
    return updated.rows[0] as any as CategoryRuleRow;
  }
  const ins = await db.execute({
    sql: `INSERT INTO category_rules (user_id, pattern, match_type, category, scope, priority, source, asset_id)
          VALUES (?, ?, ?, ?, ?, ?, 'user', ?)`,
    args: [userId, input.pattern, matchType, input.category, scope, priority, assetId],
  });
  const created = await db.execute({
    sql: 'SELECT * FROM category_rules WHERE id = ?',
    args: [Number(ins.lastInsertRowid)],
  });
  return created.rows[0] as any as CategoryRuleRow;
}

export function validCadence(cadence: string): cadence is Cadence {
  return Object.prototype.hasOwnProperty.call(CADENCE_RANGES, cadence);
}
