import { Hono } from 'hono';
import db from '../db.js';
import { serverError } from '../serverError.js';
import { countableClause } from '../transactions/countable.js';
import { loadInsertPasses } from '../transactions/insertPasses.js';
import { sanitizeLoanRaw, LEGACY_GUESS_SOURCES } from '../loanDetails.js';
import { encrypt, decrypt } from '../crypto.js';
import { getUserId, decryptBankConn, decryptCoinbaseConn, decryptBinanceConn, decryptDriveConn,
         POWENS_CLIENT_ID, POWENS_CLIENT_SECRET, POWENS_DOMAIN, POWENS_API, REDIRECT_URI,
         classifyAccountType, classifyAccountSubtype, classifyAccountUsage, extractPowensBankMeta,
         refreshPowensToken, getDriveAccessToken, sha256, generateApiKey,
         calcInvestmentDiff, calcInvDiff, getCryptoEurPrices, updateCryptoBalanceNative,
         getFiatEurRates, accountBalanceEur } from '../shared.js';
import { netWorthEur } from '../money.js';
import { ownsAccount, ownsCompany } from '../ownership.js';
import { parseSmoobuCredentials, smoobuFetch } from '../smoobu-client.js';
import { estimatePropertyPrice } from '../services/propertyEstimation.js';
import { createPatrimoineSnapshot, refreshTodaySnapshot, MAX_PLAUSIBLE_EUR } from '../services/snapshots.js';
import { assetClassBaselineQuery, assetClassHistoryQuery, scopedHistoryQuery } from '../services/patrimoineHistory.js';
import { fetchClassifiedTransactions, getPersistedRecurringSeries } from '../classificationService.js';
import { categoryMeta } from '../categorizer.js';
import {
  round2,
  resolveCashflowPeriod,
  monthsForAllPeriod,
  summarizeTransactions,
  annualize,
  monthlyAverage,
  computeRoi,
  computeCostOfOwnership,
  acquisitionCost,
  isMortgageTransaction,
  manualMonthlyAmount,
} from '../services/assetCashflow.js';
import { buildAssetCashflowSummary } from '../services/assetCashflowSummary.js';
import { matchPropertyRoiCosts } from '../propertyRoiCosts.js';
import { matchBookingsForUser, BookingMatchError, getBookingMatchStatus, triggerBookingMatchIfStale } from '../services/bookingMatch.js';

const router = new Hono();


// ========== ASSETS ==========

router.get('/api/assets', async (c) => {
  const userId = await getUserId(c);
  const type = c.req.query('type');
  const usage = c.req.query('usage');
  const companyId = c.req.query('company_id');
  let where = 'a.user_id = ?';
  const params: any[] = [userId];
  if (type) { where += ' AND a.type = ?'; params.push(type); }
  if (usage === 'personal') { where += " AND (a.usage = 'personal' OR a.usage IS NULL) AND a.company_id IS NULL"; }
  else if (usage === 'professional') { where += " AND (a.usage = 'professional' OR a.company_id IS NOT NULL)"; }
  if (companyId) { where += ' AND a.company_id = ?'; params.push(companyId); }

  const result = await db.execute({
    sql: `SELECT a.*, ba.name as loan_name, ba.balance as loan_balance FROM assets a LEFT JOIN bank_accounts ba ON ba.id = a.linked_loan_account_id AND ba.user_id = a.user_id WHERE ${where} ORDER BY a.created_at DESC`,
    args: params
  });
  const assets = result.rows as any[];

  for (const asset of assets) {
    const costsResult = await db.execute({ sql: 'SELECT * FROM asset_costs WHERE asset_id = ? ORDER BY id', args: [asset.id] });
    asset.costs = costsResult.rows;
    const revenuesResult = await db.execute({ sql: 'SELECT * FROM asset_revenues WHERE asset_id = ? ORDER BY id', args: [asset.id] });
    asset.revenues = revenuesResult.rows;
    asset.monthly_costs = (asset.costs as any[]).reduce((sum: number, c: any) => sum + (c.frequency === 'yearly' ? c.amount / 12 : c.frequency === 'one_time' ? 0 : c.amount), 0);
    // monthly_rent is the primary rent income for long-term rentals; revenues[] are additional streams
    const rentRevenue = asset.property_usage === 'rented_long' && asset.monthly_rent ? Number(asset.monthly_rent) : 0;
    const revenuesFromArray = (asset.revenues as any[]).reduce((sum: number, r: any) => sum + (r.frequency === 'yearly' ? r.amount / 12 : r.frequency === 'one_time' ? 0 : r.amount), 0);
    asset.monthly_revenues = rentRevenue + revenuesFromArray;
    const totalAcquisition = asset.purchase_price ? asset.purchase_price + (asset.notary_fees || 0) + (asset.travaux || 0) : null;
    asset.pnl = asset.current_value && totalAcquisition ? asset.current_value - totalAcquisition : null;
    asset.pnl_percent = asset.pnl != null && totalAcquisition ? (asset.pnl / totalAcquisition) * 100 : null;
  }

  return c.json(assets);
});

// Portfolio-level cashflow rollup for /assets, split into Personal, Pro and
// All buckets. Registered before /api/assets/:id so it can never be swallowed
// as an asset id.
router.get('/api/assets/cashflow/summary', async (c) => {
  const userId = await getUserId(c);

  const rawPeriod = c.req.query('period') || '12m';
  if (rawPeriod !== '12m' && rawPeriod !== 'ytd' && rawPeriod !== 'all') {
    return c.json({ error: 'invalid period' }, 400);
  }
  const period = resolveCashflowPeriod(rawPeriod);
  if (!period) return c.json({ error: 'invalid period' }, 400);

  const assetType = c.req.query('asset_type') || 'real_estate';
  if (assetType !== 'real_estate' && assetType !== 'all') {
    return c.json({ error: 'invalid asset_type' }, 400);
  }

  const assetsRes = await db.execute({
    sql: assetType === 'real_estate'
      ? "SELECT * FROM assets WHERE user_id = ? AND type = 'real_estate'"
      : 'SELECT * FROM assets WHERE user_id = ?',
    args: [userId],
  });
  const assets = assetsRes.rows as any[];

  // Classified transactions are fetched once for the period, then grouped by
  // resolved asset_id; each transaction counts for at most one asset.
  const query: any = {};
  if (period.from) query.from = period.from;
  if (period.to) query.to = period.to;
  const userTransactions = await fetchClassifiedTransactions(userId, query);

  // Linked loan schedule (monthly payment + insurance), user-scoped, reported
  // separately and never added into actual outflows / net / ROI.
  const loanIds = [...new Set(
    assets
      .map((a) => (a.linked_loan_account_id != null ? Number(a.linked_loan_account_id) : null))
      .filter((id): id is number => id != null && Number.isFinite(id)),
  )];
  const loansByAccount: Record<number, number> = {};
  if (loanIds.length > 0) {
    const placeholders = loanIds.map(() => '?').join(', ');
    const loanRes = await db.execute({
      sql: `SELECT ba.id, ld.monthly_payment, ld.insurance_monthly
            FROM bank_accounts ba
            JOIN loan_details ld ON ld.bank_account_id = ba.id AND ld.user_id = ba.user_id
            WHERE ba.user_id = ? AND ba.type = 'loan' AND ba.id IN (${placeholders})`,
      args: [userId, ...loanIds],
    });
    for (const row of loanRes.rows as any[]) {
      loansByAccount[Number(row.id)] =
        (Number(row.monthly_payment) || 0) + (Number(row.insurance_monthly) || 0);
    }
  }

  const summaryTxById = new Map<number, any>();
  for (const tx of userTransactions) summaryTxById.set(Number(tx.id), tx);
  const overrideTxIds = new Set<number>();
  for (const tx of userTransactions) {
    if ((tx as any).asset_override_present != null) overrideTxIds.add(Number(tx.id));
  }
  const bookingAllocations: any[] = [];
  try {
    const linkRes = await db.execute({
      sql: `SELECT transaction_id, asset_id, SUM(allocated_amount) AS amount
            FROM booking_transaction_links
            WHERE user_id = ?
            GROUP BY transaction_id, asset_id`,
      args: [userId],
    });
    for (const row of linkRes.rows as any[]) {
      const txId = Number(row.transaction_id);
      if (overrideTxIds.has(txId)) continue; // manual link/unlink wins
      const tx = summaryTxById.get(txId);
      if (!tx) continue;
      bookingAllocations.push({
        transaction_id: txId,
        asset_id: Number(row.asset_id),
        amount: Number(row.amount) || 0,
        date: tx.date,
        label: tx.label,
        category: tx.category,
        bank_account_id: tx.bank_account_id,
      });
    }
  } catch {
    // booking table missing before migration: no allocations yet
  }

  const summary = buildAssetCashflowSummary({
    assets,
    transactions: userTransactions as any,
    bookingAllocations,
    loansByAccount,
    period,
  });

  return c.json({
    period: { key: period.key, from: period.from, to: period.to, months: summary.months },
    asset_type: assetType,
    all: summary.all,
    personal: summary.personal,
    professional: summary.professional,
  });
});

// Match Smoobu bookings to rental bank credits for the current user. Triggered
// by the asset card / manual call and after bank sync. Smoobu errors are
// surfaced to the caller (502 with the upstream message), never swallowed.
router.post('/api/assets/match-bookings', async (c) => {
  const userId = await getUserId(c);
  let body: any = {};
  try {
    const parsed = await c.req.json();
    if (parsed && typeof parsed === 'object') body = parsed;
  } catch {
    // Empty or non-JSON body: fall back to query params / defaults.
  }
  const from = typeof body.from === 'string' ? body.from : c.req.query('from') || undefined;
  const to = typeof body.to === 'string' ? body.to : c.req.query('to') || undefined;
  try {
    const result = await matchBookingsForUser(userId, { from, to });
    return c.json(result);
  } catch (err: any) {
    if (err instanceof BookingMatchError) {
      const status = err.status as 400 | 409 | 500 | 502;
      return c.json({
        error: err.message,
        code: err.code,
        ...(err.smoobuStatus != null ? { smoobu_status: err.smoobuStatus } : {}),
      }, status);
    }
    console.error('[match-bookings] unexpected error:', err?.message || err);
    return c.json({ error: 'Booking matching failed', code: 'booking_match_error' }, 500);
  }
});

router.get('/api/assets/:id', async (c) => {
  const userId = await getUserId(c);
  const result = await db.execute({ sql: 'SELECT * FROM assets WHERE id = ? AND user_id = ?', args: [c.req.param('id'), userId] });
  if (result.rows.length === 0) return c.json({ error: 'Not found' }, 404);
  const asset = result.rows[0] as any;
  const costs = await db.execute({ sql: 'SELECT * FROM asset_costs WHERE asset_id = ?', args: [asset.id] });
  asset.costs = costs.rows;
  const revenues = await db.execute({ sql: 'SELECT * FROM asset_revenues WHERE asset_id = ?', args: [asset.id] });
  asset.revenues = revenues.rows;
  return c.json(asset);
});

// Actual income, outcome, cashflow and ROI for one asset, from linked bank
// transactions. Manual estimates and the linked loan stay separate lines and
// are never added into the actual totals.
router.get('/api/assets/:id/cashflow', async (c) => {
  const userId = await getUserId(c);
  const assetId = parseInt(c.req.param('id'), 10);
  if (!Number.isFinite(assetId)) return c.json({ error: 'Invalid id' }, 400);

  const assetRes = await db.execute({
    sql: 'SELECT * FROM assets WHERE id = ? AND user_id = ?',
    args: [assetId, userId],
  });
  if (assetRes.rows.length === 0) return c.json({ error: 'Not found' }, 404);
  const asset = assetRes.rows[0] as any;

  const period = resolveCashflowPeriod(c.req.query('period'));
  if (!period) return c.json({ error: 'invalid period' }, 400);

  const now = new Date();

  // Smoobu-linked assets: auto-run matching in the background when data is
  // missing or older than 24h (non-blocking), and report its status/failure.
  let matchTrigger: { started: boolean; refreshing: boolean } = { started: false, refreshing: false };
  if (asset.kozy_property_id && String(asset.kozy_property_id).trim()) {
    try {
      matchTrigger = await triggerBookingMatchIfStale(userId, 'asset-cashflow');
    } catch (err: any) {
      console.error('[booking-match] trigger failed:', err?.message || err);
    }
  }
  const matchStatus = await getBookingMatchStatus(userId);

  // Deduped, classified transactions for the period; each row resolves at most
  // one asset (explicit tx link → user rule → recurring series), so a
  // transaction is counted exactly once even if linked several ways.
  const query: any = {};
  if (period.from) query.from = period.from;
  if (period.to) query.to = period.to;
  const userTransactions = await fetchClassifiedTransactions(userId, query);
  const linkedRaw = userTransactions.filter(
    (tx) => tx.asset_id != null && Number(tx.asset_id) === assetId,
  );

  // Booking-matched payouts. A credit can carry bookings of several assets
  // (transactions.asset_id stays NULL) or one booking can be split over two
  // credits; booking_transaction_links gives this asset's allocated share.
  const bookingLinksRes = await db.execute({
    sql: `SELECT transaction_id, smoobu_booking_id, channel, allocated_amount, method
          FROM booking_transaction_links
          WHERE user_id = ? AND asset_id = ?`,
    args: [userId, assetId],
  });
  const userTxById = new Map<number, any>();
  for (const tx of userTransactions) userTxById.set(Number(tx.id), tx);
  const allocationsByTx = new Map<number, { amount: number; bookings: Set<string>; channels: Set<string> }>();
  for (const row of bookingLinksRes.rows as any[]) {
    const txId = Number(row.transaction_id);
    const tx = userTxById.get(txId);
    if (!tx) continue; // outside the selected period (or not a visible tx)
    // A manual asset link/unlink overrides matcher allocations immediately.
    if ((tx as any).asset_override_present != null) continue;
    if (tx.asset_id != null && Number(tx.asset_id) !== assetId) continue;
    let alloc = allocationsByTx.get(txId);
    if (!alloc) {
      alloc = { amount: 0, bookings: new Set(), channels: new Set() };
      allocationsByTx.set(txId, alloc);
    }
    alloc.amount += Number(row.allocated_amount) || 0;
    alloc.bookings.add(String(row.smoobu_booking_id));
    if (row.channel) alloc.channels.add(String(row.channel));
  }
  const linkedById = new Map<number, any>();
  for (const tx of linkedRaw) linkedById.set(Number(tx.id), { ...tx });
  for (const [txId, alloc] of allocationsByTx) {
    const existing = linkedById.get(txId);
    const base = existing
      ? existing
      : { ...userTxById.get(txId), asset_id: assetId, asset_name: asset.name, asset_source: 'booking' };
    const allocated = round2(alloc.amount);
    base.amount = allocated;
    base.allocated_amount = allocated;
    base.booking_match_count = alloc.bookings.size;
    base.booking_channels = [...alloc.channels];
    base.is_booking_payout = true;
    linkedById.set(txId, base);
  }
  const linkedEntries = [...linkedById.values()].sort(
    (a, b) => String(b.date || '').localeCompare(String(a.date || '')) || Number(b.id) - Number(a.id),
  );

  // Match progress for the selected period: distinct bookings by departure.
  const bookingMatchFilter = period.from && period.to
    ? 'AND departure >= ? AND departure <= ?'
    : '';
  const bookingMatchArgs: any[] = [userId, assetId];
  if (period.from && period.to) bookingMatchArgs.push(period.from, period.to);
  const bookingMatchRes = await db.execute({
    sql: `SELECT COUNT(*) AS total,
                 COALESCE(SUM(CASE WHEN matched = 1 THEN 1 ELSE 0 END), 0) AS matched
          FROM smoobu_bookings
          WHERE user_id = ? AND asset_id = ? ${bookingMatchFilter}`,
    args: bookingMatchArgs,
  });
  const bookingMatchRow = bookingMatchRes.rows[0] as any;
  const bookingMatch = {
    matched_bookings: Number(bookingMatchRow?.matched) || 0,
    total_bookings: Number(bookingMatchRow?.total) || 0,
    last_run_at: matchStatus.last_run_at,
    last_error: matchStatus.last_status === 'error' ? matchStatus.last_error : null,
    refreshing: matchTrigger.started || matchTrigger.refreshing || matchStatus.running,
    stale: matchStatus.stale,
  };

  const recurring = await getPersistedRecurringSeries(userId);
  const seriesByKey = new Map<string, any>();
  for (const s of recurring) {
    seriesByKey.set(`${s.bank_account_id}|${s.counterparty_key}`, s);
  }

  const linkedTransactions = linkedEntries.map((tx) => {
    const series = seriesByKey.get(`${tx.bank_account_id}|${tx.counterparty_key}`);
    const mortgage = isMortgageTransaction(tx, asset.linked_loan_account_id);
    return {
      ...tx,
      is_recurring: !!series,
      recurring_id: series ? series.id : null,
      recurring_name: series ? series.display_name : null,
      recurring_cadence: series ? series.cadence : null,
      is_mortgage: mortgage,
    };
  });

  const months = period.months ?? monthsForAllPeriod(linkedTransactions, now);
  const totals = summarizeTransactions(linkedTransactions);
  const annualizedIncome = annualize(totals.income, months);
  const annualizedOutcome = annualize(totals.outcome, months);
  const annualizedNet = round2(annualizedIncome - annualizedOutcome);
  const monthlyIncome = monthlyAverage(totals.income, months);
  const monthlyOutcome = monthlyAverage(totals.outcome, months);
  const monthlyNet = round2(monthlyIncome - monthlyOutcome);

  const roi = computeRoi({
    type: asset.type,
    current_value: asset.current_value,
    purchase_price: asset.purchase_price,
    notary_fees: asset.notary_fees,
    travaux: asset.travaux,
    annualizedNetCashflow: annualizedNet,
  });
  const costOfOwnership = computeCostOfOwnership(totals, {
    income: annualizedIncome,
    outcome: annualizedOutcome,
    net_cashflow: annualizedNet,
    count: totals.count,
  });

  // Breakdown by category
  const categoryBuckets = new Map<string, { category: string; icon: string; color: string; income: number; outcome: number; count: number }>();
  for (const tx of linkedTransactions) {
    const category = tx.category || 'autre';
    if (!categoryBuckets.has(category)) {
      const meta = categoryMeta(category);
      categoryBuckets.set(category, { category, icon: meta.icon, color: meta.color, income: 0, outcome: 0, count: 0 });
    }
    const bucket = categoryBuckets.get(category)!;
    const amount = Number(tx.amount) || 0;
    if (amount >= 0) bucket.income += amount;
    else bucket.outcome += Math.abs(amount);
    bucket.count += 1;
  }
  const byCategory = [...categoryBuckets.values()]
    .map((b) => ({
      ...b,
      income: round2(b.income),
      outcome: round2(b.outcome),
      net: round2(b.income - b.outcome),
    }))
    .sort((a, b) => (b.income + b.outcome) - (a.income + a.outcome));

  // Breakdown by recurring series (linked transactions that belong to a series)
  const seriesBuckets = new Map<number, { recurring_id: number; display_name: string; cadence: string; income: number; outcome: number; count: number }>();
  for (const tx of linkedTransactions) {
    if (tx.recurring_id == null) continue;
    const id = Number(tx.recurring_id);
    if (!seriesBuckets.has(id)) {
      seriesBuckets.set(id, {
        recurring_id: id,
        display_name: tx.recurring_name || '—',
        cadence: tx.recurring_cadence || 'monthly',
        income: 0,
        outcome: 0,
        count: 0,
      });
    }
    const bucket = seriesBuckets.get(id)!;
    const amount = Number(tx.amount) || 0;
    if (amount >= 0) bucket.income += amount;
    else bucket.outcome += Math.abs(amount);
    bucket.count += 1;
  }
  const byRecurring = [...seriesBuckets.values()]
    .map((b) => ({
      ...b,
      income: round2(b.income),
      outcome: round2(b.outcome),
      net: round2(b.income - b.outcome),
    }))
    .sort((a, b) => (b.income + b.outcome) - (a.income + a.outcome));

  // Linked recurring series (explicitly linked to this asset)
  const linkedRecurring = recurring
    .filter((s) => s.asset_id != null && Number(s.asset_id) === assetId)
    .map((s) => {
      const bucket = seriesBuckets.get(s.id);
      return {
        id: s.id,
        display_name: s.display_name,
        counterparty_key: s.counterparty_key,
        account_name: s.account_name,
        cadence: s.cadence,
        expected_amount: s.expected_amount,
        amount_varies: s.amount_varies,
        monthly_amount: s.monthly_amount,
        yearly_amount: s.yearly_amount,
        status: s.status,
        user_confirmed: s.user_confirmed,
        usage: s.usage,
        category: s.category,
        icon: s.icon,
        color: s.color,
        asset_id: s.asset_id,
        asset_name: s.asset_name,
        period_income: bucket ? round2(bucket.income) : 0,
        period_outcome: bucket ? round2(bucket.outcome) : 0,
        period_net: bucket ? round2(bucket.income - bucket.outcome) : 0,
        period_count: bucket ? bucket.count : 0,
      };
    });

  const transactions = linkedTransactions.map((tx) => ({
    id: tx.id,
    date: tx.date,
    amount: Number(tx.amount) || 0,
    label: tx.label || '',
    category: tx.category || 'autre',
    icon: tx.icon,
    color: tx.color,
    display_name: tx.display_name,
    bank_account_id: tx.bank_account_id,
    account_name: (tx as any).account_custom_name || (tx as any).account_name || null,
    asset_id: tx.asset_id,
    asset_name: tx.asset_name,
    asset_source: tx.asset_source,
    is_recurring: tx.is_recurring,
    recurring_id: tx.recurring_id,
    recurring_name: tx.recurring_name,
    recurring_cadence: tx.recurring_cadence,
    is_mortgage: tx.is_mortgage,
    is_booking_payout: !!tx.is_booking_payout,
    booking_match_count: tx.booking_match_count || 0,
    booking_channels: tx.booking_channels || [],
    allocated_amount: tx.allocated_amount != null ? Number(tx.allocated_amount) : undefined,
  }));

  // Manual estimates, kept apart from the actual totals
  const costsRes = await db.execute({ sql: 'SELECT * FROM asset_costs WHERE asset_id = ? ORDER BY id', args: [assetId] });
  const revenuesRes = await db.execute({ sql: 'SELECT * FROM asset_revenues WHERE asset_id = ? ORDER BY id', args: [assetId] });
  const manualCosts = costsRes.rows as any[];
  const manualRevenues = revenuesRes.rows as any[];
  const manualMonthlyCosts = manualCosts.reduce((sum, r) => sum + manualMonthlyAmount(r.amount, r.frequency), 0);
  const monthlyRent = asset.property_usage === 'rented_long' && asset.monthly_rent ? Number(asset.monthly_rent) : 0;
  const manualMonthlyRevenues = monthlyRent + manualRevenues.reduce((sum, r) => sum + manualMonthlyAmount(r.amount, r.frequency), 0);
  const manual = {
    included_in_actual_totals: false,
    costs: manualCosts.map((r) => ({ id: r.id, label: r.label, amount: Number(r.amount), frequency: r.frequency, category: r.category ?? null })),
    revenues: manualRevenues.map((r) => ({ id: r.id, label: r.label, amount: Number(r.amount), frequency: r.frequency })),
    monthly_rent: round2(monthlyRent),
    monthly_costs: round2(manualMonthlyCosts),
    monthly_revenues: round2(manualMonthlyRevenues),
    monthly_net: round2(manualMonthlyRevenues - manualMonthlyCosts),
    annual_costs: round2(manualMonthlyCosts * 12),
    annual_revenues: round2(manualMonthlyRevenues * 12),
    annual_net: round2((manualMonthlyRevenues - manualMonthlyCosts) * 12),
  };

  // Linked loan (shown separately, never added on top of linked mortgage transactions)
  const mortgageTransactions = linkedTransactions.filter((tx) => tx.is_mortgage);
  const mortgageTotal = round2(mortgageTransactions.reduce((sum, tx) => sum + Math.abs(Math.min(Number(tx.amount) || 0, 0)), 0));
  let loan: any = {
    linked: false,
    included_in_actual_totals: false,
    mortgage_transaction_count: mortgageTransactions.length,
    mortgage_transactions_total: mortgageTotal,
    overlaps_linked_mortgage_transactions: mortgageTransactions.length > 0,
  };
  if (asset.linked_loan_account_id) {
    const loanRes = await db.execute({
      sql: `SELECT ba.id, ba.name, ba.balance, ld.interest_rate, ld.monthly_payment, ld.insurance_monthly,
                   ld.duration_months, ld.source
            FROM bank_accounts ba
            LEFT JOIN loan_details ld ON ld.bank_account_id = ba.id AND ld.user_id = ba.user_id
            WHERE ba.id = ? AND ba.user_id = ? AND ba.type = 'loan' LIMIT 1`,
      args: [asset.linked_loan_account_id, userId],
    });
    const row = sanitizeLoanRaw(loanRes.rows[0] as any);
    if (row) {
      const monthlyPayment = Number(row.monthly_payment) || 0;
      const insurance = Number(row.insurance_monthly) || 0;
      const monthlyTotal = round2(monthlyPayment + insurance);
      loan = {
        ...loan,
        linked: true,
        account_id: Number(row.id),
        name: row.name,
        balance: Math.abs(Math.min(Number(row.balance) || 0, 0)),
        interest_rate: row.interest_rate != null ? Number(row.interest_rate) : null,
        monthly_payment: round2(monthlyPayment),
        insurance_monthly: round2(insurance),
        monthly_total: monthlyTotal,
        annualized_total: round2(monthlyTotal * 12),
      };
    } else {
      loan = { ...loan, linked: true, account_id: Number(asset.linked_loan_account_id), name: null, unavailable: true };
    }
  }

  const breakdown = { by_category: byCategory, by_recurring: byRecurring };

  return c.json({
    asset: {
      id: assetId,
      name: asset.name,
      type: asset.type,
      current_value: asset.current_value != null ? Number(asset.current_value) : null,
      purchase_price: asset.purchase_price != null ? Number(asset.purchase_price) : null,
      notary_fees: asset.notary_fees != null ? Number(asset.notary_fees) : null,
      travaux: asset.travaux != null ? Number(asset.travaux) : null,
      acquisition_cost: acquisitionCost(asset) || null,
    },
    period: { key: period.key, from: period.from, to: period.to, months },
    actual: {
      income: totals.income,
      outcome: totals.outcome,
      net_cashflow: totals.net_cashflow,
      monthly_income: monthlyIncome,
      monthly_outcome: monthlyOutcome,
      monthly_net_cashflow: monthlyNet,
      annualized_income: annualizedIncome,
      annualized_outcome: annualizedOutcome,
      annualized_net_cashflow: annualizedNet,
      transaction_count: totals.count,
      actual_roi: roi.ratio,
      actual_roi_percent: roi.percent,
      by_category: byCategory,
      by_recurring: byRecurring,
    },
    // Top-level conveniences for the common fields
    income: totals.income,
    outcome: totals.outcome,
    net_cashflow: totals.net_cashflow,
    actual_income: totals.income,
    actual_outcome: totals.outcome,
    monthly: { income: monthlyIncome, outcome: monthlyOutcome, net_cashflow: monthlyNet },
    annualized: { income: annualizedIncome, outcome: annualizedOutcome, net_cashflow: annualizedNet },
    actual_roi: roi.ratio,
    actual_roi_percent: roi.percent,
    actual_yield: roi.ratio,
    actual_yield_percent: roi.percent,
    roi,
    cost_of_ownership: costOfOwnership,
    net_cost_of_ownership: costOfOwnership.net_cost_of_ownership,
    total_outcome: totals.outcome,
    total_income: totals.income,
    breakdown,
    transactions,
    booking_match: bookingMatch,
    recurring: linkedRecurring,
    manual,
    loan,
  });
});

router.post('/api/assets', async (c) => {
  const userId = await getUserId(c);
  const body = await c.req.json() as any;
  if (body.linked_loan_account_id && !(await ownsAccount(userId, body.linked_loan_account_id))) return c.json({ error: 'Unknown loan account' }, 400);
  const result = await db.execute({
    sql: `INSERT INTO assets (user_id, type, name, purchase_price, notary_fees, travaux, purchase_date, current_value, current_value_date, photo_url, linked_loan_account_id, notes, address, citycode, latitude, longitude, surface, property_type, estimated_value, estimated_price_m2, estimation_date, property_usage, monthly_rent, tenant_name, kozy_property_id, usage, company_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [userId, body.type, body.name, body.purchase_price || null, body.notary_fees || null, body.travaux || null, body.purchase_date || null, body.current_value || null, body.current_value_date || null, body.photo_url || null, body.linked_loan_account_id || null, body.notes || null, body.address || null, body.citycode || null, body.latitude || null, body.longitude || null, body.surface || null, body.property_type || null, body.estimated_value || null, body.estimated_price_m2 || null, body.estimated_value ? new Date().toISOString() : null, body.property_usage || 'principal', body.monthly_rent || null, body.tenant_name || null, body.kozy_property_id || null, body.usage || 'personal', body.company_id || null]
  });

  const newId = Number(result.lastInsertRowid);
  if (body.costs?.length) {
    for (const cost of body.costs) {
      await db.execute({ sql: 'INSERT INTO asset_costs (asset_id, label, amount, frequency, category) VALUES (?, ?, ?, ?, ?)', args: [newId, cost.label, cost.amount, cost.frequency || 'monthly', cost.category || null] });
    }
  }
  if (body.revenues?.length) {
    for (const rev of body.revenues) {
      await db.execute({ sql: 'INSERT INTO asset_revenues (asset_id, label, amount, frequency) VALUES (?, ?, ?, ?)', args: [newId, rev.label, rev.amount, rev.frequency || 'monthly'] });
    }
  }

  return c.json({ id: newId });
});

router.patch('/api/assets/:id', async (c) => {
  const userId = await getUserId(c);
  const id = c.req.param('id');
  const body = await c.req.json() as any;

  const owned = await db.execute({ sql: 'SELECT id, linked_loan_account_id FROM assets WHERE id = ? AND user_id = ?', args: [id, userId] });
  if (owned.rows.length === 0) return c.json({ error: 'Not found' }, 404);

  // Saving a form sends the stored link back unchanged: only a new link needs checking.
  if (body.linked_loan_account_id && Number(body.linked_loan_account_id) !== Number(owned.rows[0].linked_loan_account_id)
      && !(await ownsAccount(userId, body.linked_loan_account_id))) return c.json({ error: 'Unknown loan account' }, 400);

  const fields = ['type', 'name', 'purchase_price', 'notary_fees', 'travaux', 'purchase_date', 'current_value', 'current_value_date', 'photo_url', 'linked_loan_account_id', 'notes', 'address', 'citycode', 'latitude', 'longitude', 'surface', 'property_type', 'estimated_value', 'estimated_price_m2', 'estimation_date', 'property_usage', 'monthly_rent', 'tenant_name', 'kozy_property_id', 'usage', 'company_id'];
  const updates: string[] = [];
  const values: any[] = [];
  for (const f of fields) {
    if (f in body) { updates.push(`${f} = ?`); values.push(body[f]); }
  }
  if (updates.length) {
    await db.execute({ sql: `UPDATE assets SET ${updates.join(', ')} WHERE id = ? AND user_id = ?`, args: [...values, id, userId] });
  }

  if (body.costs) {
    await db.execute({ sql: 'DELETE FROM asset_costs WHERE asset_id = ?', args: [id] });
    for (const cost of body.costs) {
      await db.execute({ sql: 'INSERT INTO asset_costs (asset_id, label, amount, frequency, category) VALUES (?, ?, ?, ?, ?)', args: [id, cost.label, cost.amount, cost.frequency || 'monthly', cost.category || null] });
    }
  }

  if (body.revenues) {
    await db.execute({ sql: 'DELETE FROM asset_revenues WHERE asset_id = ?', args: [id] });
    for (const rev of body.revenues) {
      await db.execute({ sql: 'INSERT INTO asset_revenues (asset_id, label, amount, frequency) VALUES (?, ?, ?, ?)', args: [id, rev.label, rev.amount, rev.frequency || 'monthly'] });
    }
  }

  return c.json({ ok: true });
});

router.delete('/api/assets/:id', async (c) => {
  const userId = await getUserId(c);
  const id = c.req.param('id');
  const owned = await db.execute({ sql: 'SELECT id FROM assets WHERE id = ? AND user_id = ?', args: [id, userId] });
  if (owned.rows.length === 0) return c.json({ error: 'Not found' }, 404);
  // Unlink references before deleting (FK ON DELETE SET NULL also covers this).
  await db.execute({ sql: 'UPDATE transactions SET asset_id = NULL WHERE asset_id = ?', args: [id] });
  await db.execute({ sql: 'UPDATE recurring_series SET asset_id = NULL WHERE asset_id = ?', args: [id] });
  await db.execute({ sql: 'UPDATE category_rules SET asset_id = NULL WHERE asset_id = ?', args: [id] });
  await db.execute({ sql: 'DELETE FROM asset_costs WHERE asset_id = ?', args: [id] });
  await db.execute({ sql: 'DELETE FROM asset_revenues WHERE asset_id = ?', args: [id] });
  await db.execute({ sql: 'DELETE FROM assets WHERE id = ? AND user_id = ?', args: [id, userId] });
  return c.json({ ok: true });
});

// ========== MANUAL ACCOUNTS ==========

router.post('/api/accounts/manual', async (c) => {
  const userId = await getUserId(c);
  const body = await c.req.json() as any;
  if (!body.name) return c.json({ error: 'Name is required' }, 400);
  if (body.company_id && !(await ownsCompany(userId, body.company_id))) return c.json({ error: 'Unknown company' }, 400);

  const result = await db.execute({
    sql: `INSERT INTO bank_accounts (user_id, company_id, provider, name, custom_name, bank_name, balance, type, usage, subtype, currency, last_sync) VALUES (?, ?, 'manual', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [userId, body.company_id || null, body.name, body.custom_name || null, body.bank_name || body.provider_name || null, body.balance || 0, body.type || 'checking', body.usage || 'personal', classifyAccountSubtype(body.type || 'checking', 'manual', body.name), body.currency || 'EUR', new Date().toISOString()]
  });
  const account = await db.execute({ sql: 'SELECT * FROM bank_accounts WHERE id = ?', args: [Number(result.lastInsertRowid)] });
  return c.json(account.rows[0]);
});

router.post('/api/accounts/:id/update-balance', async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json() as any;
  if (body.balance === undefined) return c.json({ error: 'Balance required' }, 400);
  const userId = await getUserId(c);
  const updated = await db.execute({ sql: 'UPDATE bank_accounts SET balance = ?, last_sync = ? WHERE id = ? AND user_id = ?', args: [body.balance, new Date().toISOString(), id, userId] });
  if (updated.rowsAffected === 0) return c.json({ error: 'Not found' }, 404);
  const account = await db.execute({ sql: 'SELECT * FROM bank_accounts WHERE id = ?', args: [id] });
  return c.json(account.rows[0]);
});


// ========== PROPERTY ESTIMATION ==========

router.get('/api/estimation/geocode', async (c) => {
  const q = c.req.query('q');
  if (!q) return c.json({ error: 'Address query required' }, 400);
  try {
    const res = await fetch(`https://api-adresse.data.gouv.fr/search/?q=${encodeURIComponent(q)}&limit=5`);
    const data = await res.json() as any;
    return c.json((data.features || []).map((f: any) => ({
      label: f.properties.label, city: f.properties.city, postcode: f.properties.postcode,
      citycode: f.properties.citycode, lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0],
    })));
  } catch (err: any) {
    return serverError(c, 'patrimoine', err);
  }
});

router.get('/api/estimation/price', async (c) => {
  const citycode = c.req.query('citycode');
  const lat = parseFloat(c.req.query('lat') || '0');
  const lon = parseFloat(c.req.query('lon') || '0');
  const surface = parseFloat(c.req.query('surface') || '0');
  const propertyType = c.req.query('type') || 'Appartement';

  if (!citycode) return c.json({ error: 'citycode (INSEE) required' }, 400);
  if (!surface) return c.json({ error: 'surface (m²) required' }, 400);

  try {
    const result = await estimatePropertyPrice({ citycode, lat, lon, surface, propertyType });
    if (!result) return c.json({ error: 'No sales data found for this commune', estimation: null });
    return c.json(result);
  } catch (err: any) {
    return serverError(c, 'patrimoine', err);
  }
});

router.post('/api/estimation/refresh-all', async (c) => {
  const userId = await getUserId(c);
  try {
    const assetsResult = await db.execute({
      sql: `SELECT id, citycode, latitude, longitude, surface, property_type
            FROM assets
            WHERE user_id = ?
              AND type = 'real_estate'
              AND citycode IS NOT NULL
              AND surface IS NOT NULL
              AND surface > 0`,
      args: [userId],
    });

    let updated = 0;
    let skipped = 0;
    const errors: Array<{ assetId: number; error: string }> = [];

    for (const asset of assetsResult.rows as any[]) {
      try {
        const citycode = String(asset.citycode || '');
        const lat = Number(asset.latitude || 0);
        const lon = Number(asset.longitude || 0);
        const surface = Number(asset.surface || 0);
        const propertyType = String(asset.property_type || 'Appartement');

        if (!citycode || !surface) {
          skipped++;
          continue;
        }

        const result = await estimatePropertyPrice({ citycode, lat, lon, surface, propertyType });
        if (!result) {
          skipped++;
          continue;
        }

        await db.execute({
          sql: `UPDATE assets
                SET estimated_value = ?,
                    estimated_price_m2 = ?,
                    estimation_date = ?
                WHERE id = ?`,
          args: [
            result.estimation.estimatedValue,
            result.estimation.pricePerM2,
            new Date().toISOString(),
            asset.id,
          ],
        });
        updated++;
      } catch (err: any) {
        errors.push({ assetId: Number(asset.id), error: 'estimation failed' });
      }
    }

    return c.json({ ok: true, scanned: assetsResult.rows.length, updated, skipped, errors });
  } catch (err: any) {
    return serverError(c, 'patrimoine', err);
  }
});


// ========== DASHBOARD HISTORY ==========

/**
 * Helper function to create patrimoine snapshot for a user on a specific date
 * @param userId - The user ID
 * @param date - ISO date string (YYYY-MM-DD), defaults to today
 * @returns Object with snapshot data
 */
router.post('/api/dashboard/snapshot', async (c) => {
  const userId = await getUserId(c);
  const result = await createPatrimoineSnapshot(userId);
  return c.json(result);
});

/**
 * Baseline value per holding for a period, so the UI can show how each account
 * or asset moved over 1m / 3m / 6m / 1y rather than only since acquisition.
 *
 * The baseline is the last snapshot at or before the period start; when a
 * holding has no history that far back (recently added), the earliest snapshot
 * it does have is used instead, and the response says so via `from`.
 */
router.get('/api/holdings/variation', async (c) => {
  const userId = await getUserId(c);
  const range = c.req.query('range') || '1m';

  const DAYS: Record<string, number> = { '1w': 7, '1m': 30, '3m': 90, '6m': 180, '1y': 365 };
  const daysBack = DAYS[range];
  if (!daysBack) return c.json({ range, baselines: {}, unsupported: true });

  const fromDate = new Date(Date.now() - daysBack * 86400000).toISOString().split('T')[0];

  // Preferred baseline: the most recent snapshot at or before the period start.
  const atOrBefore = await db.execute({
    sql: `SELECT h.holding_key, h.value, h.date
          FROM holding_snapshots h
          WHERE h.user_id = ? AND h.date <= ? AND ABS(h.value) < ?
            AND h.date = (SELECT MAX(date) FROM holding_snapshots
                          WHERE user_id = h.user_id AND holding_key = h.holding_key AND date <= ? AND ABS(value) < ?)`,
    args: [userId, fromDate, MAX_PLAUSIBLE_EUR, fromDate, MAX_PLAUSIBLE_EUR],
  });

  // Fallback for holdings that only started being tracked inside the window.
  const after = await db.execute({
    sql: `SELECT h.holding_key, h.value, h.date
          FROM holding_snapshots h
          WHERE h.user_id = ? AND h.date > ? AND ABS(h.value) < ?
            AND h.date = (SELECT MIN(date) FROM holding_snapshots
                          WHERE user_id = h.user_id AND holding_key = h.holding_key AND date > ? AND ABS(value) < ?)`,
    args: [userId, fromDate, MAX_PLAUSIBLE_EUR, fromDate, MAX_PLAUSIBLE_EUR],
  });

  const baselines: Record<string, { value: number; date: string }> = {};
  for (const r of after.rows as any[]) baselines[r.holding_key] = { value: r.value, date: r.date };
  for (const r of atOrBefore.rows as any[]) baselines[r.holding_key] = { value: r.value, date: r.date };

  return c.json({ range, from: fromDate, baselines });
});

router.get('/api/dashboard/history', async (c) => {
  const userId = await getUserId(c);
  const range = c.req.query('range') || '6m';
  const category = c.req.query('category') || 'all';

  // Balances move during the day, so today's snapshot is rewritten on every read.
  await refreshTodaySnapshot(userId);

  let daysBack = 180;
  if (range === '1m') daysBack = 30;
  else if (range === '3m') daysBack = 90;
  else if (range === '1y') daysBack = 365;
  else if (range === 'max') daysBack = 3650;

  const fromDate = new Date(Date.now() - daysBack * 86400000).toISOString().split('T')[0];

  const isNet = c.req.query('net') === '1';
  // A day with a corrupted value is left out whole: summing the rest of that day
  // would draw a false dip.
  const saneDay = 'AND date NOT IN (SELECT date FROM patrimoine_snapshots WHERE user_id = ? AND ABS(total_value) >= ?)';
  const saneArgs = [userId, MAX_PLAUSIBLE_EUR];
  const usage = c.req.query('usage');
  const companyId = c.req.query('company_id');
  const excludeCrypto = c.req.query('exclude_crypto') === '1';
  const assetClass = c.req.query('asset_class');
  if (assetClass === 'crypto' || assetClass === 'funds') {
    const filter = { userId, usage, companyId, assetClass } as const;
    const today = new Date().toISOString().slice(0, 10);
    const [days, since] = await Promise.all([
      db.execute(assetClassHistoryQuery({ ...filter, fromDate })),
      db.execute(assetClassBaselineQuery({ ...filter, today })),
    ]);
    return c.json({ history: days.rows, range, category, baselineDate: (since.rows[0]?.baseline as string) || null });
  }
  let result;
  if (category === 'all' && (usage || companyId || excludeCrypto)) {
    result = await db.execute(scopedHistoryQuery({ userId, fromDate, net: isNet, usage, companyId, excludeCrypto }));
  } else if (category === 'all') {
    const excludeClause = isNet ? "AND category != 'total'" : "AND category NOT IN ('total', 'loan')";
    result = await db.execute({ sql: `SELECT date, SUM(total_value) as value FROM patrimoine_snapshots WHERE user_id = ? AND date >= ? ${excludeClause} ${saneDay} GROUP BY date ORDER BY date`, args: [userId, fromDate, ...saneArgs] });
  } else {
    result = await db.execute({ sql: `SELECT date, total_value as value FROM patrimoine_snapshots WHERE user_id = ? AND date >= ? AND category = ? ${saneDay} ORDER BY date`, args: [userId, fromDate, category, ...saneArgs] });
  }

  // Baseline date = when the current set of accounts/assets became complete
  // (date the most recently added account or asset was created)
  const baselineResult = await db.execute({
    sql: `SELECT MAX(d) as baseline FROM (
      SELECT MAX(DATE(created_at)) as d FROM bank_accounts WHERE user_id = ? AND hidden = 0
      UNION ALL
      SELECT MAX(DATE(created_at)) as d FROM assets WHERE user_id = ?
    )`,
    args: [userId, userId]
  });
  const baselineDate = (baselineResult.rows[0]?.baseline as string) || null;

  return c.json({ history: result.rows, range, category, baselineDate });
});

// ========== BUDGET / CASHFLOW ==========

router.get('/api/budget/cashflow', async (c) => {
  const userId = await getUserId(c);
  const from = c.req.query('from') || new Date(Date.now() - 30 * 86400000).toISOString().split('T')[0];
  const to = c.req.query('to') || new Date().toISOString().split('T')[0];
  const usage = c.req.query('usage');
  const company_id = c.req.query('company_id');

  const txs = await fetchClassifiedTransactions(userId, {
    usage,
    companyId: company_id,
    from,
    to,
  });

  let totalIncome = 0, totalExpense = 0;
  const byCategory: Record<string, { income: number; expense: number; count: number }> = {};
  const byMonth: Record<string, { income: number; expense: number }> = {};
  // Categories that are internal movements, not real income/expense
  const EXCLUDED_CATS = new Set(['virement', 'retrait']);

  for (const tx of txs) {
    const cat = tx.category || 'autre';
    if (!byCategory[cat]) byCategory[cat] = { income: 0, expense: 0, count: 0 };
    if (tx.amount >= 0) { byCategory[cat].income += tx.amount; }
    else { byCategory[cat].expense += Math.abs(tx.amount); }
    byCategory[cat].count++;

    // Exclude internal transfers from totals and monthly chart
    if (EXCLUDED_CATS.has(cat)) continue;

    if (tx.amount >= 0) totalIncome += tx.amount;
    else totalExpense += Math.abs(tx.amount);

    const month = tx.date?.substring(0, 7) || 'unknown';
    if (!byMonth[month]) byMonth[month] = { income: 0, expense: 0 };
    if (tx.amount >= 0) byMonth[month].income += tx.amount;
    else byMonth[month].expense += Math.abs(tx.amount);
  }

  return c.json({
    totalIncome, totalExpense, net: totalIncome - totalExpense, byCategory,
    byMonth: Object.entries(byMonth).map(([month, data]) => ({ month, ...data })), from, to,
  });
});


// ========== PDF PATRIMOINE REPORT ==========

function formatCurrencyFR(v: number) {
  return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 2 }).format(v || 0);
}

function escapeHtml(s: string) {
  return String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function buildPatrimoineReportHtml(report: { sections: { title: string; items: { name: string; value: number }[]; total: number }[]; grandTotal: number; generatedAt: string }) {
  const dateLabel = report.generatedAt ? new Date(report.generatedAt).toLocaleDateString('fr-FR') : new Date().toLocaleDateString('fr-FR');
  const sectionsHtml = (report.sections || []).map((s) => `
    <h2>${escapeHtml(s.title)}</h2>
    <table>
      ${(s.items || []).map((i) => `<tr><td>${escapeHtml(i.name)}</td><td class="right">${formatCurrencyFR(Number(i.value) || 0)}</td></tr>`).join('')}
      <tr class="total-row"><td>Total ${escapeHtml(s.title)}</td><td class="right">${formatCurrencyFR(Number(s.total) || 0)}</td></tr>
    </table>
  `).join('');

  return `<!doctype html>
  <html><head><title>Déclaration de patrimoine - Konto</title>
  <meta charset="utf-8" />
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; padding: 40px; color: #111; }
    h1 { font-size: 22px; margin-bottom: 4px; }
    h2 { font-size: 16px; margin-top: 24px; border-bottom: 1px solid #ddd; padding-bottom: 4px; }
    .date { color: #888; font-size: 12px; margin-bottom: 24px; }
    table { width: 100%; border-collapse: collapse; margin-top: 8px; }
    td { padding: 6px 8px; border-bottom: 1px solid #eee; font-size: 13px; }
    .right { text-align: right; }
    .total-row td { font-weight: bold; border-top: 2px solid #333; }
    .grand-total { margin-top: 24px; font-size: 18px; font-weight: bold; text-align: right; }
  </style></head><body>
  <h1>Déclaration de patrimoine</h1>
  <div class="date">Généré le ${dateLabel} par Konto</div>
  ${sectionsHtml}
  <div class="grand-total">Total patrimoine : ${formatCurrencyFR(report.grandTotal || 0)}</div>
  </body></html>`;
}

router.get('/api/report/patrimoine', async (c) => {
  const categoriesParam = c.req.query('categories') || 'all';
  const scopesParam = c.req.query('scopes') || '';
  const userId = await getUserId(c);

  const accountsResult = await db.execute({ sql: 'SELECT * FROM bank_accounts WHERE hidden = 0 AND user_id = ?', args: [userId] });
  const assetsResult = await db.execute({
    sql: `SELECT a.*, ba.balance as loan_balance FROM assets a LEFT JOIN bank_accounts ba ON ba.id = a.linked_loan_account_id AND ba.user_id = a.user_id WHERE a.user_id = ?`,
    args: [userId]
  });

  let accounts = accountsResult.rows as any[];
  let assets = assetsResult.rows as any[];

  // Apply scope filtering if scopes parameter is provided
  if (scopesParam) {
    const scopes = scopesParam.split(',');
    const wantPersonal = scopes.includes('personal');
    const wantPro = scopes.includes('pro');
    const wantedCompanyIds = scopes.filter(s => s.startsWith('company_')).map(s => parseInt(s.replace('company_', ''), 10));

    accounts = accounts.filter((a: any) => {
      if (a.company_id && wantedCompanyIds.includes(a.company_id)) return true;
      if (a.usage === 'professional' && wantPro) return true;
      if (a.usage === 'personal' && wantPersonal) return true;
      if (!a.usage && wantPersonal) return true; // default to personal
      return false;
    });

    assets = assets.filter((a: any) => {
      if (a.company_id && wantedCompanyIds.includes(a.company_id)) return true;
      if (a.usage === 'professional' && wantPro) return true;
      if (a.usage === 'personal' && wantPersonal) return true;
      if (!a.usage && wantPersonal) return true;
      return false;
    });
  }
  const wantedCategories = categoriesParam === 'all' ? ['bank', 'immobilier', 'crypto', 'stocks'] : categoriesParam.split(',');
  const sections: { title: string; items: { name: string; value: number }[]; total: number }[] = [];

  const reportCryptoPrices = await getCryptoEurPrices();
  const reportFiatRates = await getFiatEurRates();

  if (wantedCategories.includes('bank')) {
    const items = accounts.filter(a => a.type === 'checking' || a.type === 'savings')
      .map(a => ({ name: a.custom_name || a.name, value: accountBalanceEur(a, reportCryptoPrices, reportFiatRates) }));
    if (items.length) sections.push({ title: 'Comptes bancaires', items, total: items.reduce((s, i) => s + i.value, 0) });
  }
  if (wantedCategories.includes('immobilier')) {
    const items = assets.filter(a => a.type === 'real_estate').map(a => ({ name: a.name, value: a.current_value || a.purchase_price || 0 }));
    if (items.length) sections.push({ title: 'Immobilier', items, total: items.reduce((s, i) => s + i.value, 0) });
  }
  if (wantedCategories.includes('crypto')) {
    const cryptoAccounts = accounts.filter(a => a.provider === 'blockchain' || a.provider === 'coinbase' || a.provider === 'binance');

    // Group by provider (Coinbase/Binance as single line), keep blockchain individual
    const providerTotals: Record<string, number> = {};
    const individualItems: { name: string; value: number }[] = [];
    for (const a of cryptoAccounts) {
      const value = accountBalanceEur(a, reportCryptoPrices, reportFiatRates);
      if (value < 0.01) continue;

      if (a.provider === 'coinbase' || a.provider === 'binance') {
        const label = a.provider === 'coinbase' ? 'Coinbase' : 'Binance';
        providerTotals[label] = (providerTotals[label] || 0) + value;
      } else {
        individualItems.push({ name: a.custom_name || a.name, value });
      }
    }

    const items = [
      ...Object.entries(providerTotals).map(([name, value]) => ({ name, value })),
      ...individualItems,
    ].sort((a, b) => b.value - a.value);

    if (items.length) sections.push({ title: 'Crypto', items, total: items.reduce((s, i) => s + i.value, 0) });
  }
  if (wantedCategories.includes('stocks')) {
    const items = accounts.filter(a => a.type === 'investment' && a.provider !== 'blockchain' && a.provider !== 'coinbase').map(a => ({ name: a.custom_name || a.name, value: a.balance || 0 }));
    if (items.length) sections.push({ title: 'Actions & Fonds', items, total: items.reduce((s, i) => s + i.value, 0) });
  }

  const payload = { sections, grandTotal: sections.reduce((s, sec) => s + sec.total, 0), generatedAt: new Date().toISOString() };
  const insert = await db.execute({
    sql: 'INSERT INTO patrimoine_reports (user_id, categories, scopes, payload_json) VALUES (?, ?, ?, ?)',
    args: [userId, categoriesParam, scopesParam, JSON.stringify(payload)]
  });

  return c.json({ ...payload, report_id: Number(insert.lastInsertRowid) || null });
});

router.get('/api/report/patrimoine/last', async (c) => {
  const userId = await getUserId(c);
  const result = await db.execute({
    sql: 'SELECT id, payload_json, created_at FROM patrimoine_reports WHERE user_id = ? ORDER BY id DESC LIMIT 1',
    args: [userId]
  });
  const row = (result.rows as any[])[0];
  if (!row) return c.json({ report: null });

  let payload: any = null;
  try {
    payload = JSON.parse(String(row.payload_json || '{}'));
  } catch {
    payload = null;
  }
  if (!payload) return c.json({ report: null });
  return c.json({ report: { ...payload, id: Number(row.id), createdAt: row.created_at } });
});

router.get('/api/report/patrimoine/last/html', async (c) => {
  const userId = await getUserId(c);
  const result = await db.execute({
    sql: 'SELECT payload_json FROM patrimoine_reports WHERE user_id = ? ORDER BY id DESC LIMIT 1',
    args: [userId]
  });
  const row = (result.rows as any[])[0];
  if (!row) return c.text('No report found', 404);

  let payload: any = null;
  try {
    payload = JSON.parse(String(row.payload_json || '{}'));
  } catch {
    payload = null;
  }
  if (!payload) return c.text('Invalid report payload', 500);
  return c.html(buildPatrimoineReportHtml(payload));
});


// ========== INCOME ENTRIES ==========

router.get('/api/income', async (c) => {
  const userId = await getUserId(c);
  const result = await db.execute({
    sql: `SELECT ie.*, co.name as company_name FROM income_entries ie LEFT JOIN companies co ON co.id = ie.company_id AND co.user_id = ie.user_id WHERE ie.user_id = ? ORDER BY ie.year DESC, ie.start_date DESC, ie.employer`,
    args: [userId]
  });
  return c.json({ entries: result.rows });
});

router.post('/api/income', async (c) => {
  const userId = await getUserId(c);
  const { year, employer, job_title, country, gross_annual, net_annual, start_date, end_date, company_id } = await c.req.json();
  if (!year || !employer || !gross_annual) return c.json({ error: 'Missing required fields' }, 400);
  if (company_id && !(await ownsCompany(userId, company_id))) return c.json({ error: 'Unknown company' }, 400);
  const result = await db.execute({
    sql: 'INSERT INTO income_entries (user_id, year, employer, job_title, country, gross_annual, net_annual, start_date, end_date, company_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    args: [userId, year, employer, job_title || null, country || 'FR', gross_annual, net_annual || null, start_date || null, end_date || null, company_id || null]
  });
  return c.json({ id: Number(result.lastInsertRowid), year, employer, job_title, country, gross_annual, net_annual, start_date, end_date, company_id });
});

router.put('/api/income/:id', async (c) => {
  const userId = await getUserId(c);
  const id = c.req.param('id');
  const { year, employer, job_title, country, gross_annual, net_annual, start_date, end_date, company_id } = await c.req.json();
  if (company_id && !(await ownsCompany(userId, company_id))) return c.json({ error: 'Unknown company' }, 400);
  const updated = await db.execute({
    sql: 'UPDATE income_entries SET year=?, employer=?, job_title=?, country=?, gross_annual=?, net_annual=?, start_date=?, end_date=?, company_id=? WHERE id=? AND user_id=?',
    args: [year, employer, job_title || null, country || 'FR', gross_annual, net_annual || null, start_date || null, end_date || null, company_id || null, id, userId]
  });
  if (updated.rowsAffected === 0) return c.json({ error: 'Not found' }, 404);
  return c.json({ success: true });
});

router.delete('/api/income/:id', async (c) => {
  const id = c.req.param('id');
  const userId = await getUserId(c);
  const deleted = await db.execute({ sql: 'DELETE FROM income_entries WHERE id = ? AND user_id = ?', args: [id, userId] });
  if (deleted.rowsAffected === 0) return c.json({ error: 'Not found' }, 404);
  return c.json({ success: true });
});


// ========== BILAN ANNUEL ==========

router.get('/api/bilan/:year', async (c) => {
  const year = parseInt(c.req.param('year'));
  const companyId = c.req.query('company_id');
  const usage = c.req.query('usage'); // 'personal' or 'professional'
  const userId = await getUserId(c);

  const startDate = `${year}-01-01`;
  const endDate = `${year + 1}-01-01`;

  // Base query filter
  let accountFilter = ' AND ba.user_id = ?';
  const baseArgs: any[] = [startDate, endDate, userId];
  if (companyId) {
    accountFilter += ' AND ba.company_id = ?';
    baseArgs.push(Number(companyId));
  }
  if (usage) {
    accountFilter += ' AND ba.usage = ?';
    baseArgs.push(usage);
  }
  const countable = await countableClause(db, userId);
  accountFilter += countable;

  // Chiffre d'affaires (income)
  const caRes = await db.execute({
    sql: `SELECT COALESCE(SUM(t.amount), 0) as total
          FROM transactions t JOIN bank_accounts ba ON t.bank_account_id = ba.id
          WHERE t.date >= ? AND t.date < ? ${accountFilter} AND t.amount > 0`,
    args: baseArgs
  });
  const ca = Number(caRes.rows[0]?.total || 0);

  // Charges (expenses) by category
  const chargesRes = await db.execute({
    sql: `SELECT COALESCE(t.category, 'Non catégorisé') as category,
          SUM(ABS(t.amount)) as total, COUNT(*) as count
          FROM transactions t JOIN bank_accounts ba ON t.bank_account_id = ba.id
          WHERE t.date >= ? AND t.date < ? ${accountFilter} AND t.amount < 0
          GROUP BY t.category ORDER BY total DESC`,
    args: [...baseArgs]
  });
  const charges = chargesRes.rows.map((r: any) => ({
    category: r.category,
    total: Math.round(Number(r.total) * 100) / 100,
    count: Number(r.count)
  }));
  const totalCharges = charges.reduce((s: number, c: any) => s + c.total, 0);

  // Résultat net
  const resultatNet = Math.round((ca - totalCharges) * 100) / 100;

  // TVA analysis
  const tvaRes = await db.execute({
    sql: `SELECT
          COALESCE(SUM(CASE WHEN t.amount > 0 THEN t.amount * 0.2 ELSE 0 END), 0) as tva_collectee,
          COALESCE(SUM(CASE WHEN t.amount < 0 THEN ABS(t.amount) * 0.2 ELSE 0 END), 0) as tva_deductible
          FROM transactions t JOIN bank_accounts ba ON t.bank_account_id = ba.id
          WHERE t.date >= ? AND t.date < ? ${accountFilter}`,
    args: [...baseArgs]
  });
  const tvaCollectee = Math.round(Number(tvaRes.rows[0]?.tva_collectee || 0) * 100) / 100;
  const tvaDeductible = Math.round(Number(tvaRes.rows[0]?.tva_deductible || 0) * 100) / 100;
  const tvaNette = Math.round((tvaCollectee - tvaDeductible) * 100) / 100;

  // Use invoice_cache TVA data if available
  const invoiceTvaRes = await db.execute({
    sql: `SELECT COALESCE(SUM(tva_amount), 0) as total_tva,
          COALESCE(SUM(amount_ht), 0) as total_ht
          FROM invoice_cache
          WHERE user_id = ? AND date >= ? AND date < ? AND tva_amount IS NOT NULL`,
    args: [userId, startDate, endDate]
  });
  const invoiceTva = Number(invoiceTvaRes.rows[0]?.total_tva || 0);
  const invoiceHt = Number(invoiceTvaRes.rows[0]?.total_ht || 0);

  // Monthly breakdown
  const monthlyBreakdown = [];
  for (let m = 1; m <= 12; m++) {
    const mStart = `${year}-${String(m).padStart(2, '0')}-01`;
    const mEnd = m === 12 ? `${year + 1}-01-01` : `${year}-${String(m + 1).padStart(2, '0')}-01`;
    const mArgs: any[] = [mStart, mEnd, userId];
    if (companyId) mArgs.push(Number(companyId));
    if (usage) mArgs.push(usage);

    const inc = await db.execute({
      sql: `SELECT COALESCE(SUM(t.amount), 0) as t FROM transactions t JOIN bank_accounts ba ON t.bank_account_id = ba.id WHERE t.date >= ? AND t.date < ? ${accountFilter} AND t.amount > 0`,
      args: mArgs
    });
    const exp = await db.execute({
      sql: `SELECT COALESCE(SUM(ABS(t.amount)), 0) as t FROM transactions t JOIN bank_accounts ba ON t.bank_account_id = ba.id WHERE t.date >= ? AND t.date < ? ${accountFilter} AND t.amount < 0`,
      args: mArgs
    });
    monthlyBreakdown.push({
      month: m,
      income: Math.round(Number(inc.rows[0]?.t || 0) * 100) / 100,
      expenses: Math.round(Number(exp.rows[0]?.t || 0) * 100) / 100,
    });
  }

  // Invoice matching stats for the year
  const invStats = await db.execute({
    sql: `SELECT COUNT(*) as total,
          SUM(CASE WHEN transaction_id IS NOT NULL THEN 1 ELSE 0 END) as matched
          FROM invoice_cache WHERE user_id = ? AND date >= ? AND date < ?`,
    args: [userId, startDate, endDate]
  });
  const invTotal = Number(invStats.rows[0]?.total || 0);
  const invMatched = Number(invStats.rows[0]?.matched || 0);

  // Account balances at year end (simplified bilan actif/passif)
  const accountsWhere = ['ba.user_id = ?'];
  const accountsArgs: any[] = [userId];
  if (companyId) { accountsWhere.push('ba.company_id = ?'); accountsArgs.push(Number(companyId)); }
  if (usage) { accountsWhere.push('ba.usage = ?'); accountsArgs.push(usage); }
  const accountsRes = await db.execute({
    sql: `SELECT ba.name, ba.type, ba.balance, ba.currency, ba.subtype, ba.balance_native
          FROM bank_accounts ba
          WHERE ${accountsWhere.join(' AND ')}
          ORDER BY ba.type, ba.name`,
    args: accountsArgs
  });

  // Balances are stored in each account's own currency; the bilan totals in EUR.
  const bilanCryptoPrices = await getCryptoEurPrices();
  const bilanFiatRates = await getFiatEurRates();
  const toEur = (a: any) => accountBalanceEur(a, bilanCryptoPrices, bilanFiatRates);

  const actif = accountsRes.rows
    .filter((a: any) => !['loan'].includes(a.type))
    .map((a: any) => ({ name: a.name, type: a.type, balance: toEur(a), currency: 'EUR' }));
  const passif = accountsRes.rows
    .filter((a: any) => ['loan'].includes(a.type))
    .map((a: any) => ({ name: a.name, type: a.type, balance: Math.abs(toEur(a)), currency: 'EUR' }));

  const totalActif = actif.reduce((s: number, a: any) => s + a.balance, 0);
  const totalPassif = passif.reduce((s: number, a: any) => s + a.balance, 0);

  return c.json({
    year,
    company_id: companyId ? Number(companyId) : null,
    compte_de_resultat: {
      chiffre_affaires: Math.round(ca * 100) / 100,
      charges: { total: Math.round(totalCharges * 100) / 100, details: charges },
      resultat_net: resultatNet,
    },
    tva: {
      collectee: tvaCollectee,
      deductible: tvaDeductible,
      nette: tvaNette,
      from_invoices: invoiceTva > 0 ? { tva: Math.round(invoiceTva * 100) / 100, ht: Math.round(invoiceHt * 100) / 100 } : null,
    },
    bilan: {
      actif: { items: actif, total: Math.round(totalActif * 100) / 100 },
      passif: { items: passif, total: Math.round(totalPassif * 100) / 100 },
      capitaux_propres: Math.round((totalActif - totalPassif) * 100) / 100,
    },
    monthly_breakdown: monthlyBreakdown,
    justificatifs: {
      total: invTotal,
      matched: invMatched,
      match_rate: invTotal > 0 ? Math.round((invMatched / invTotal) * 100) : null,
    },
  });
});

// ========== BILAN PRO (consolidated per-company) ==========

router.get('/api/bilan-pro/:year', async (c) => {
  const year = parseInt(c.req.param('year'));
  const userId = await getUserId(c);
  const startDate = `${year}-01-01`;
  const endDate = `${year + 1}-01-01`;

  // Get all companies for this user
  const companiesRes = await db.execute({
    sql: `SELECT id, name FROM companies WHERE user_id = ? ORDER BY name`,
    args: [userId],
  });

  const countable = await countableClause(db, userId);
  const summaries = await Promise.all(
    companiesRes.rows.map(async (company: any) => {
      const caRes = await db.execute({
        sql: `SELECT COALESCE(SUM(t.amount), 0) as total
              FROM transactions t JOIN bank_accounts ba ON t.bank_account_id = ba.id
              WHERE t.date >= ? AND t.date < ? AND ba.company_id = ? AND t.amount > 0${countable}`,
        args: [startDate, endDate, company.id],
      });
      const chargesRes = await db.execute({
        sql: `SELECT COALESCE(SUM(ABS(t.amount)), 0) as total
              FROM transactions t JOIN bank_accounts ba ON t.bank_account_id = ba.id
              WHERE t.date >= ? AND t.date < ? AND ba.company_id = ? AND t.amount < 0${countable}`,
        args: [startDate, endDate, company.id],
      });
      const ca = Math.round(Number(caRes.rows[0]?.total || 0) * 100) / 100;
      const charges = Math.round(Number(chargesRes.rows[0]?.total || 0) * 100) / 100;
      return {
        company_id: Number(company.id),
        name: String(company.name),
        ca,
        charges,
        resultat: Math.round((ca - charges) * 100) / 100,
      };
    })
  );

  const total = {
    ca: Math.round(summaries.reduce((s, c) => s + c.ca, 0) * 100) / 100,
    charges: Math.round(summaries.reduce((s, c) => s + c.charges, 0) * 100) / 100,
    resultat: Math.round(summaries.reduce((s, c) => s + c.resultat, 0) * 100) / 100,
  };

  // Monthly breakdown — consolidated across all company accounts
  const companyIds = companiesRes.rows.map((row: any) => Number(row.id));
  const monthly_breakdown = [];
  for (let m = 1; m <= 12; m++) {
    const mStart = `${year}-${String(m).padStart(2, '0')}-01`;
    const mEnd = m === 12 ? `${year + 1}-01-01` : `${year}-${String(m + 1).padStart(2, '0')}-01`;
    if (companyIds.length === 0) {
      monthly_breakdown.push({ month: m, income: 0, expenses: 0 });
      continue;
    }
    const placeholders = companyIds.map(() => '?').join(',');
    const incRes = await db.execute({
      sql: `SELECT COALESCE(SUM(t.amount), 0) as t FROM transactions t JOIN bank_accounts ba ON t.bank_account_id = ba.id WHERE t.date >= ? AND t.date < ? AND ba.company_id IN (${placeholders}) AND t.amount > 0${countable}`,
      args: [mStart, mEnd, ...companyIds],
    });
    const expRes = await db.execute({
      sql: `SELECT COALESCE(SUM(ABS(t.amount)), 0) as t FROM transactions t JOIN bank_accounts ba ON t.bank_account_id = ba.id WHERE t.date >= ? AND t.date < ? AND ba.company_id IN (${placeholders}) AND t.amount < 0${countable}`,
      args: [mStart, mEnd, ...companyIds],
    });
    monthly_breakdown.push({
      month: m,
      income: Math.round(Number(incRes.rows[0]?.t || 0) * 100) / 100,
      expenses: Math.round(Number(expRes.rows[0]?.t || 0) * 100) / 100,
    });
  }

  return c.json({ year, companies: summaries, total, monthly_breakdown });
});


// ========== KOZY INTEGRATION ==========

router.get('/api/kozy/properties', async (c) => {
  // Proxy to Kozy external API — in production this would use Clerk JWT
  // For now, fetch from Kozy backend directly
  const KOZY_API = process.env.KOZY_API_URL || 'http://127.0.0.1:5174';
  try {
    const res = await fetch(`${KOZY_API}/api/external/properties`, {
      headers: { 'Authorization': c.req.header('Authorization') || '' },
    });
    if (!res.ok) return c.json({ properties: [] });
    const data = await res.json();
    return c.json(data);
  } catch {
    return c.json({ properties: [] });
  }
});

// ========== PROPERTY ROI — Smoobu Revenue vs Bank Costs ==========



// Everything the sell-or-hold page needs for one property, in one call: the
// value, the acquisition, and above all the linked loan — read from
// loan_details so the user never retypes it. The arithmetic itself lives in
// frontend/src/lib/propertyArbitrage.ts; this only supplies the inputs.
router.get('/api/properties/:assetId/arbitrage', async (c) => {
  const userId = await getUserId(c);
  const assetId = Number(c.req.param('assetId'));
  if (!Number.isFinite(assetId)) return c.json({ error: 'Invalid asset id' }, 400);

  const assetRes = await db.execute({
    sql: `SELECT * FROM assets WHERE id = ? AND user_id = ? AND type = 'real_estate' LIMIT 1`,
    args: [assetId, userId],
  });
  if (assetRes.rows.length === 0) return c.json({ error: 'Property not found' }, 404);
  const asset = assetRes.rows[0] as any;

  const costsRes = await db.execute({ sql: 'SELECT * FROM asset_costs WHERE asset_id = ?', args: [assetId] });
  const revenuesRes = await db.execute({ sql: 'SELECT * FROM asset_revenues WHERE asset_id = ?', args: [assetId] });
  const perYear = (rows: any[]) => rows.reduce((sum, r) => {
    const amount = Number(r.amount) || 0;
    if (r.frequency === 'monthly') return sum + amount * 12;
    if (r.frequency === 'yearly') return sum + amount;
    return sum;   // one_time is not a recurring cost
  }, 0);

  const recordedCosts = perYear(costsRes.rows as any[]);
  const rentFromMonthly = asset.property_usage === 'rented_long' && asset.monthly_rent
    ? Number(asset.monthly_rent) * 12 : 0;
  const annualRent = rentFromMonthly + perYear(revenuesRes.rows as any[]);

  let loan: any = null;
  if (asset.linked_loan_account_id) {
    const loanRes = await db.execute({
      sql: `SELECT ba.id, ba.name, ba.balance, ld.interest_rate, ld.monthly_payment,
                   ld.insurance_monthly, ld.duration_months, ld.source
            FROM bank_accounts ba
            LEFT JOIN loan_details ld ON ld.bank_account_id = ba.id AND ld.user_id = ba.user_id
            WHERE ba.id = ? AND ba.user_id = ? AND ba.type = 'loan' LIMIT 1`,
      args: [asset.linked_loan_account_id, userId],
    });
    const row = sanitizeLoanRaw(loanRes.rows[0] as any);
    if (row) {
      // A loan's balance is stored negative; the page wants the capital owed.
      const balance = Math.abs(Math.min(Number(row.balance) || 0, 0));
      const payment = Number(row.monthly_payment) || 0;
      const duration = Number(row.duration_months) || 0;
      // `source = 'estimated'` rows were filled in from the balance alone: the
      // instalment is balance / duration with the interest ignored, so it runs
      // ~14 % under the real one and a schedule projected from it is fiction.
      // Treat it as unusable rather than project confidently from invented data.
      const estimated = LEGACY_GUESS_SOURCES.has(String(row.source || ''))
        || (duration > 0 && payment > 0 && Math.abs(payment - balance / duration) < 0.5);
      loan = {
        account_id: Number(row.id),
        name: row.name,
        balance,
        rate: Number(row.interest_rate) || 0,
        payment,
        insurance: Number(row.insurance_monthly) || 0,
        source: row.source || 'manual',
        estimated,
        // Without a real balance and instalment the schedule cannot be reprojected.
        incomplete: !(balance > 0 && payment > 0) || estimated,
      };
    }
  }

  const value = Number(asset.current_value) || Number(asset.estimated_value) || 0;
  const estimated = Number(asset.estimated_value) || null;

  const warnings: string[] = [];
  if (!asset.linked_loan_account_id) warnings.push('no_loan_linked');
  else if (loan?.estimated) warnings.push('loan_estimated');
  else if (loan?.incomplete) warnings.push('loan_details_missing');
  if (asset.property_usage !== 'principal' && annualRent === 0) warnings.push('no_rent_recorded');
  if (recordedCosts === 0) warnings.push('no_charges_recorded');
  if (value > 0 && estimated && Math.abs(value - estimated) / value > 0.2) warnings.push('value_far_from_estimate');

  return c.json({
    property: {
      id: assetId,
      name: asset.name,
      usage: asset.property_usage || 'principal',
      property_type: asset.property_type || null,
      surface: asset.surface ? Number(asset.surface) : null,
      value,
      value_source: asset.current_value ? 'declared' : 'estimated',
      estimated_value: estimated,
      purchase_price: Number(asset.purchase_price) || 0,
      notary_fees: Number(asset.notary_fees) || 0,
      works: Number(asset.travaux) || 0,
      purchase_date: asset.purchase_date || null,
      is_primary_residence: (asset.property_usage || 'principal') === 'principal',
    },
    loan,
    // Starting points for the page's editable cells.
    defaults: {
      annual_rent: Math.round(annualRent),
      annual_cost: Math.round(recordedCosts),
      selling_costs: Math.round(value * 0.04),
      // Ceiling on the sale price. French demographics make decades of
      // compounding growth a stretch, so the page offers acquisition + 30 %
      // as the point past which the user stops believing the curve.
      max_value: asset.purchase_price ? Math.round(Number(asset.purchase_price) * 1.3) : 0,
    },
    recorded: {
      annual_charges: Math.round(recordedCosts),
      annual_revenues: Math.round(annualRent),
      costs: (costsRes.rows as any[]).map(r => ({ label: r.label, amount: Number(r.amount), frequency: r.frequency })),
    },
    warnings,
  });
});

router.get('/api/properties/roi', async (c) => {
  const userId = await getUserId(c);
  const prefsRow = await db.execute({ sql: 'SELECT smoobu_api_key FROM user_preferences WHERE user_id = ?', args: [userId] });
  const encryptedKey = (prefsRow.rows[0] as any)?.smoobu_api_key;
  const storedKey = encryptedKey ? decrypt(encryptedKey) : null;
  const smoobuCreds = storedKey ? parseSmoobuCredentials(storedKey) : null;

  const yearParam = c.req.query('year');
  const now = new Date();
  const monthsParam = yearParam
    ? (parseInt(yearParam) === now.getFullYear() ? now.getMonth() + 1 : 12)
    : Math.max(1, parseInt(c.req.query('months') || '12'));
  let fromDate: Date, fromStr: string, toStr: string;
  if (yearParam) {
    const y = parseInt(yearParam);
    fromDate = new Date(y, 0, 1);
    fromStr = `${y}-01-01`;
    toStr = y === now.getFullYear() ? now.toISOString().split('T')[0] : `${y}-12-31`;
  } else {
    fromDate = new Date(now.getFullYear(), now.getMonth() - monthsParam + 1, 1);
    fromStr = fromDate.toISOString().split('T')[0];
    toStr = now.toISOString().split('T')[0];
  }
  const periodMonths = Array.from({ length: monthsParam }, (_, i) => {
    const d = new Date(fromDate.getFullYear(), fromDate.getMonth() + i, 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  });
  const fillMonths = (source: Record<string, number> = {}) =>
    Object.fromEntries(periodMonths.map(m => [m, Math.round((source[m] || 0) * 100) / 100]));

  // Fetch Smoobu apartments (skip if no API key)
  let apartments: any[] = [];
  let allBookings: any[] = [];
  if (smoobuCreds) {
    const aptRes = await smoobuFetch(smoobuCreds, '/api/apartments');
    const aptData = await aptRes.json() as any;
    apartments = aptData.apartments || [];

    // Fetch all bookings (paginated)
    let page = 1;
    let pageCount = 1;
    while (page <= pageCount) {
      const bkRes = await smoobuFetch(smoobuCreds, `/api/reservations?from=${fromStr}&to=${toStr}&pageSize=100&page=${page}`);
      const bkData = await bkRes.json() as any;
      allBookings.push(...(bkData.bookings || []));
      pageCount = bkData.page_count || 1;
      page++;
    }
  }

  // Calculate revenue per apartment per month
  const revenueByApt: Record<number, { total: number; byMonth: Record<string, number>; nights: number; bookingCount: number }> = {};
  for (const apt of apartments) {
    revenueByApt[apt.id] = { total: 0, byMonth: {}, nights: 0, bookingCount: 0 };
  }

  for (const b of allBookings) {
    if (b.type === 'cancellation') continue;
    const aptId = b.apartment?.id;
    if (!aptId || !revenueByApt[aptId]) continue;
    const price = b.price || 0;
    if (price <= 0) continue;
    const arrival = b.arrival;
    const departure = b.departure;
    const month = arrival?.substring(0, 7);
    if (!month) continue;
    const nights = Math.max(1, Math.round((new Date(departure).getTime() - new Date(arrival).getTime()) / 86400000));
    revenueByApt[aptId].total += price;
    revenueByApt[aptId].byMonth[month] = (revenueByApt[aptId].byMonth[month] || 0) + price;
    revenueByApt[aptId].nights += nights;
    revenueByApt[aptId].bookingCount++;
  }

  // Fetch bank transactions for cost matching (deduped read-side like /api/transactions)
  const txResult = await db.execute({
    sql: `SELECT t.id, t.bank_account_id, t.date, t.amount, t.label, t.tx_hash FROM transactions t
          LEFT JOIN bank_accounts ba ON ba.id = t.bank_account_id
          WHERE t.date >= ? AND t.amount < 0 AND ba.user_id = ?${await countableClause(db, userId)}`,
    args: [fromStr, userId]
  });

  // Match costs to properties. A mortgage direct debit is the same euro as the
  // instalment held in loan_details. Counting both charges the property twice,
  // so these are kept apart and only added when no loan is attributed to it.
  const costsByApt = matchPropertyRoiCosts(
    txResult.rows as any[], apartments, undefined, await loadInsertPasses(db, userId),
  );

  // Calculate occupancy rate (nights booked / total possible nights)
  const totalDays = Math.round((now.getTime() - fromDate.getTime()) / 86400000);

  // Build costs breakdown by category
  const buildCostsBreakdown = (matchedCosts: { label: string; amount: number; date: string }[]) => {
    const categories: Record<string, { amount: number; items: { label: string; amount: number; date: string }[] }> = {};
    
    for (const cost of matchedCosts) {
      const label = cost.label.toLowerCase();
      let category = 'Autres';
      
      // Categorize based on keywords
      if (label.includes('eau') || label.includes('water') || label.includes('vod')) {
        category = 'Eau';
      } else if (label.includes('electric') || label.includes('électric') || label.includes('enel') || label.includes('edf') || label.includes('esch')) {
        category = 'Électricité';
      } else if (label.includes('gaz') || label.includes('gas') || label.includes('energie')) {
        category = 'Gaz';
      } else if (label.includes('internet') || label.includes('fiber') || label.includes('fibre') || label.includes('wifi') || label.includes('orange') || label.includes('swisscom')) {
        category = 'Internet';
      } else if (label.includes('assurance') || label.includes('insurance') || label.includes('maison') || label.includes('habitation')) {
        category = 'Assurance';
      } else if (label.includes('taxe') || label.includes('impot') || label.includes('tax') || label.includes('foncier')) {
        category = 'Taxes';
      } else if (label.includes('nettoyage') || label.includes('cleaning') || label.includes('ménage')) {
        category = 'Ménage';
      } else if (label.includes('réparation') || label.includes('repair') || label.includes('maintenance') || label.includes('travaux')) {
        category = 'Réparations';
      }
      
      if (!categories[category]) {
        categories[category] = { amount: 0, items: [] };
      }
      categories[category].amount += cost.amount;
      categories[category].items.push(cost);
    }
    
    return Object.entries(categories)
      .map(([category, data]) => ({ category, amount: Math.round(data.amount * 100) / 100, items: data.items }))
      .sort((a, b) => b.amount - a.amount);
  };

  // Fetch ALL real_estate assets to enrich Smoobu properties with loans + manual charges
  const allAssetsRes = await db.execute({
    sql: `SELECT a.id, a.name, a.property_usage, a.linked_loan_account_id, a.monthly_rent,
                 a.kozy_property_id,
                 ld.monthly_payment as loan_monthly, ld.insurance_monthly as loan_insurance
          FROM assets a
          LEFT JOIN loan_details ld ON ld.bank_account_id = a.linked_loan_account_id AND ld.user_id = a.user_id
          WHERE a.type = 'real_estate' AND a.user_id = ?`,
    args: [userId],
  });
  const allAssets = allAssetsRes.rows as any[];

  // Fetch manual costs for all assets
  const allAssetIds = allAssets.map((a: any) => a.id);
  let allManualCosts: Record<number, { label: string; amount: number; frequency: string }[]> = {};
  if (allAssetIds.length > 0) {
    const ph = allAssetIds.map(() => '?').join(',');
    const mcRes = await db.execute({ sql: `SELECT asset_id, label, amount, frequency FROM asset_costs WHERE asset_id IN (${ph})`, args: allAssetIds });
    for (const r of mcRes.rows as any[]) (allManualCosts[r.asset_id] ||= []).push(r);
  }

  const toMonthly = (amount: number, freq: string) => freq === 'yearly' ? amount / 12 : freq === 'one_time' ? 0 : amount;

  // Match a Smoobu apartment to an asset: by the id recorded on the asset when
  // there is one, otherwise by name similarity. Names alone cannot do it — the
  // listings are marketing titles ("T2 Paris Disneyland Balcon Parking") that
  // need not resemble the asset's name, and Smoobu's own addresses do not
  // separate flats in the same building. Set kozy_property_id to settle it.
  const findAssetForApt = (aptName: string, aptId: number) => {
    const byId = allAssets.find((a: any) => a.kozy_property_id && String(a.kozy_property_id) === String(aptId));
    if (byId) return byId;
    const claimed = new Set(allAssets.filter((a: any) => a.kozy_property_id).map((a: any) => a.id));
    const lower = aptName.toLowerCase();
    return allAssets.find((a: any) => {
      if (claimed.has(a.id)) return false;   // already mapped to another listing
      const aLower = (a.name || '').toLowerCase();
      return lower.includes(aLower) || aLower.includes(lower) || lower.split(/\s+/).some((w: string) => w.length > 3 && aLower.includes(w));
    });
  };

  // Build response — enrich Smoobu properties with loans + manual charges
  const properties = apartments.map((apt: any) => {
    const rev = revenueByApt[apt.id] || { total: 0, byMonth: {}, nights: 0, bookingCount: 0 };
    const bucket = costsByApt[apt.id] || { total: 0, byMonth: {}, matched: [], loanRepaid: { total: 0, byMonth: {}, matched: [] } };
    const occupancyRate = totalDays > 0 ? Math.round((rev.nights / totalDays) * 100) : 0;

    // Find linked asset for loan + manual charges
    const linkedAsset = findAssetForApt(apt.name, apt.id);
    const loanMonthly = linkedAsset ? ((linkedAsset.loan_monthly || 0) + (linkedAsset.loan_insurance || 0)) : 0;
    const loanTotal = loanMonthly * monthsParam;
    // With a loan on the asset, its instalment is already counted above; the
    // matching direct debits would charge it a second time. With no loan, the
    // direct debits are the only trace of it, so they stay in the costs.
    const bankCosts = loanMonthly > 0 ? bucket : {
      total: bucket.total + bucket.loanRepaid.total,
      byMonth: Object.entries(bucket.loanRepaid.byMonth).reduce(
        (acc, [m, v]) => ({ ...acc, [m]: (acc[m] || 0) + v }), { ...bucket.byMonth } as Record<string, number>),
      matched: [...bucket.matched, ...bucket.loanRepaid.matched],
    };
    const manualCosts = linkedAsset ? (allManualCosts[linkedAsset.id] || []) : [];
    const chargesMonthly = manualCosts.reduce((s: number, c: any) => s + toMonthly(c.amount, c.frequency), 0);
    const chargesTotal = chargesMonthly * monthsParam;

    const totalCosts = bankCosts.total + loanTotal + chargesTotal;
    const net = rev.total - totalCosts;
    const monthlyRevenue = monthsParam > 0 ? Math.round(rev.total / monthsParam) : 0;
    const monthlyCostsVal = monthsParam > 0 ? Math.round(totalCosts / monthsParam) : 0;

    // Build costs breakdown
    const costsBreakdown = buildCostsBreakdown(bankCosts.matched);
    if (loanMonthly > 0) {
      costsBreakdown.unshift({ category: 'Prêt immobilier', amount: Math.round(loanTotal * 100) / 100, items: [{ label: `Mensualité (${Math.round(loanMonthly)}€/m)`, amount: Math.round(loanTotal * 100) / 100, date: fromStr }] });
    }
    for (const c of manualCosts) {
      const mAmt = toMonthly(c.amount, c.frequency);
      costsBreakdown.push({ category: c.label, amount: Math.round(mAmt * monthsParam * 100) / 100, items: [{ label: `${c.label} (${Math.round(mAmt)}€/m)`, amount: Math.round(mAmt * monthsParam * 100) / 100, date: fromStr }] });
    }

    return {
      id: apt.id,
      // Real estate asset behind this Smoobu apartment, when one matched — lets
      // the card link to the sell-or-hold page, which is keyed on assets.
      asset_id: linkedAsset ? Number(linkedAsset.id) : null,
      name: apt.name,
      revenue: Math.round(rev.total * 100) / 100,
      costs: Math.round(totalCosts * 100) / 100,
      net: Math.round(net * 100) / 100,
      monthlyRevenue,
      monthlyCosts: monthlyCostsVal,
      monthlyNet: monthlyRevenue - monthlyCostsVal,
      occupancyRate,
      nights: rev.nights,
      bookings: rev.bookingCount,
      revenueByMonth: fillMonths(rev.byMonth),
      costsByMonth: fillMonths(bankCosts.byMonth),
      matchedCosts: bankCosts.matched,
      costsBreakdown,
    };
  });

  // ── Long-term rental properties (from assets table) ──
  // An asset mapped to a Smoobu listing already has a row above, built from
  // real bookings; it must not also appear here from its monthly_rent.
  const longTermAssets = allAssets.filter((a: any) => a.property_usage === 'rented_long' && !a.kozy_property_id);

  // Fetch manual revenues for long-term assets
  let manualRevsByAsset: Record<number, { label: string; amount: number; frequency: string }[]> = {};
  const ltIds = longTermAssets.map((a: any) => a.id);
  if (ltIds.length > 0) {
    const ph = ltIds.map(() => '?').join(',');
    const revsRes = await db.execute({ sql: `SELECT asset_id, label, amount, frequency FROM asset_revenues WHERE asset_id IN (${ph})`, args: ltIds });
    for (const r of revsRes.rows as any[]) (manualRevsByAsset[r.asset_id] ||= []).push(r);
  }

  for (const asset of longTermAssets) {
    const rent = asset.monthly_rent || 0;
    const manualRevs = manualRevsByAsset[asset.id] || [];
    const extraRevMonthly = manualRevs.reduce((s: number, r: any) => s + toMonthly(r.amount, r.frequency), 0);
    const totalMonthlyRev = rent + extraRevMonthly;
    if (totalMonthlyRev <= 0) continue;

    const revenue = totalMonthlyRev * monthsParam;
    const loanMonthly = (asset.loan_monthly || 0) + (asset.loan_insurance || 0);

    // Manual charges → monthly total
    const manualCosts = allManualCosts[asset.id] || [];
    const chargesMonthly = manualCosts.reduce((s: number, c: any) => s + toMonthly(c.amount, c.frequency), 0);
    const totalMonthlyCost = loanMonthly + chargesMonthly;
    const totalCostsAsset = totalMonthlyCost * monthsParam;

    // Build monthly revenue/costs
    const revenueByMonth: Record<string, number> = {};
    const costsByMonth: Record<string, number> = {};
    for (let i = 0; i < monthsParam; i++) {
      const d = new Date(fromDate.getFullYear(), fromDate.getMonth() + i, 1);
      const m = d.toISOString().substring(0, 7);
      revenueByMonth[m] = totalMonthlyRev;
      costsByMonth[m] = totalMonthlyCost;
    }

    // Build costs breakdown
    const costsBreakdown: { category: string; amount: number; items: { label: string; amount: number; date: string }[] }[] = [];
    if (loanMonthly > 0) {
      costsBreakdown.push({ category: 'Prêt immobilier', amount: Math.round(loanMonthly * monthsParam * 100) / 100, items: [{ label: `Mensualité (${Math.round(loanMonthly)}€/m)`, amount: Math.round(loanMonthly * monthsParam * 100) / 100, date: fromStr }] });
    }
    for (const c of manualCosts) {
      const monthlyAmt = toMonthly(c.amount, c.frequency);
      const periodAmt = monthlyAmt * monthsParam;
      costsBreakdown.push({ category: c.label, amount: Math.round(periodAmt * 100) / 100, items: [{ label: `${c.label} (${Math.round(monthlyAmt)}€/m)`, amount: Math.round(periodAmt * 100) / 100, date: fromStr }] });
    }

    const net = revenue - totalCostsAsset;
    properties.push({
      id: -asset.id,
      asset_id: Number(asset.id),
      name: `${asset.name}${asset.tenant_name ? ` (${asset.tenant_name})` : ''}`,
      revenue: Math.round(revenue * 100) / 100,
      costs: Math.round(totalCostsAsset * 100) / 100,
      net: Math.round(net * 100) / 100,
      monthlyRevenue: Math.round(totalMonthlyRev * 100) / 100,
      monthlyCosts: Math.round(totalMonthlyCost * 100) / 100,
      monthlyNet: Math.round((totalMonthlyRev - totalMonthlyCost) * 100) / 100,
      occupancyRate: 100,
      nights: monthsParam * 30,
      bookings: monthsParam,
      revenueByMonth,
      costsByMonth,
      matchedCosts: [],
      costsBreakdown,
    });
  }

  const totalRevenue = properties.reduce((s: number, p: any) => s + p.revenue, 0);
  const totalCosts = properties.reduce((s: number, p: any) => s + p.costs, 0);

  return c.json({
    properties,
    summary: {
      totalRevenue: Math.round(totalRevenue * 100) / 100,
      totalCosts: Math.round(totalCosts * 100) / 100,
      totalNet: Math.round((totalRevenue - totalCosts) * 100) / 100,
      propertyCount: properties.length,
    },
    period: { from: fromStr, to: toStr, months: monthsParam },
  });
});

// ========== VISUAL REPORT PDF ==========

router.post('/api/export/visual-report', async (c) => {
  const userId = await getUserId(c);
  const body = await c.req.json<{ pdf: string }>();
  if (!body.pdf) return c.json({ error: 'pdf is required' }, 400);

  const pdfBuffer = Buffer.from(body.pdf, 'base64');

  // Delete old reports for this user, keep only the new one
  await db.execute({ sql: 'DELETE FROM visual_reports WHERE user_id = ?', args: [userId] });
  await db.execute({
    sql: 'INSERT INTO visual_reports (user_id, pdf_data) VALUES (?, ?)',
    args: [userId, pdfBuffer],
  });

  return c.json({ ok: true });
});

router.get('/api/export/visual-report', async (c) => {
  const userId = await getUserId(c);
  const result = await db.execute({
    sql: 'SELECT pdf_data, created_at FROM visual_reports WHERE user_id = ? ORDER BY id DESC LIMIT 1',
    args: [userId],
  });
  if (result.rows.length === 0) return c.json({ error: 'No report found' }, 404);

  const row = result.rows[0] as any;
  const pdfData = row.pdf_data;

  c.header('Content-Type', 'application/pdf');
  c.header('Content-Disposition', `inline; filename="konto-rapport-${row.created_at?.split(' ')[0] || 'latest'}.pdf"`);
  return c.body(pdfData);
});

router.get('/api/export/visual-report/check', async (c) => {
  const userId = await getUserId(c);
  const result = await db.execute({
    sql: 'SELECT created_at FROM visual_reports WHERE user_id = ? ORDER BY id DESC LIMIT 1',
    args: [userId],
  });
  return c.json({ exists: result.rows.length > 0, created_at: result.rows[0]?.created_at || null });
});

export default router;


// --- Dashboard summary ---
router.get('/api/dashboard', async (c) => {
  const userId = await getUserId(c);
  const usage = c.req.query('usage');
  const companyId = c.req.query('company_id');
  let accountWhere = 'hidden = 0 AND user_id = ?';
  const accountParams: any[] = [userId];
  if (usage === 'personal') { accountWhere += ' AND usage = ?'; accountParams.push('personal'); }
  else if (usage === 'professional') { accountWhere += ' AND usage = ?'; accountParams.push('professional'); }
  else if (companyId) { accountWhere += ' AND company_id = ?'; accountParams.push(companyId); }

  const accountsResult = await db.execute({ sql: `SELECT * FROM bank_accounts WHERE ${accountWhere}`, args: accountParams });
  const accounts = accountsResult.rows as any[];
  const companiesResult = await db.execute({ sql: 'SELECT COUNT(*) as count FROM companies WHERE user_id = ?', args: [userId] });
  const companyCount = (companiesResult.rows[0] as any)?.count || 0;

  // Convert crypto balances to EUR for the dashboard (cached 5min)
  const eurPrices = await getCryptoEurPrices();
  // Persist EUR values to DB so cold starts always have a valid amount
  updateCryptoBalanceNative(userId, eurPrices);

  const fiatRates = await getFiatEurRates();
  const accountsByType: Record<string, any[]> = { checking: [], savings: [], investment: [], loan: [] };
  for (const a of accounts) {
    const type = a.type || 'checking';
    if (!accountsByType[type]) accountsByType[type] = [];
    const cur = a.currency || 'EUR';
    const balanceEur = accountBalanceEur(a, eurPrices, fiatRates);
    accountsByType[type].push({
      id: a.id, name: a.custom_name || a.name, balance: balanceEur, type, subtype: a.subtype || null, currency: 'EUR',
      bankName: a.bank_name || a.provider_bank_name || null,
      nativeBalance: a.balance || 0,
      nativeCurrency: cur,
    });
  }

  // Per-account unrealised gain, aggregated from held positions (PEA, CTO, …).
  // Accounts without positions (plain current accounts) stay null so the UI leaves the cell blank.
  const investmentDiffs = new Map<number, { gain: number; cost: number }>();
  if (accounts.length > 0) {
    const invResult = await db.execute({
      sql: `SELECT i.bank_account_id, SUM(i.diff) AS gain, SUM(i.quantity * i.unit_price) AS cost
            FROM investments i
            WHERE i.bank_account_id IN (SELECT id FROM bank_accounts WHERE ${accountWhere})
              AND i.diff IS NOT NULL
            GROUP BY i.bank_account_id`,
      args: accountParams,
    });
    for (const r of invResult.rows as any[]) {
      investmentDiffs.set(Number(r.bank_account_id), { gain: r.gain || 0, cost: r.cost || 0 });
    }
  }
  for (const list of Object.values(accountsByType)) {
    for (const a of list as any[]) {
      const d = investmentDiffs.get(Number(a.id));
      a.gain = d ? d.gain : null;
      a.gainPercent = d && d.cost > 0 ? (d.gain / d.cost) * 100 : null;
    }
  }

  const brutBalance = [...accountsByType.checking, ...accountsByType.savings, ...accountsByType.investment]
    .reduce((sum: number, a: any) => sum + a.balance, 0);
  const loanTotal = accountsByType.loan.reduce((sum: number, a: any) => sum + a.balance, 0);
  const netBalance = brutBalance + loanTotal;

  let personalBalance = 0, proBalance = 0;
  for (const a of accounts) {
    if (a.type === 'loan') continue;
    // Same rule as brutBalance above: never sum a raw balance, it may be in BTC.
    const eur = accountBalanceEur(a, eurPrices, fiatRates);
    if (a.usage === 'professional') proBalance += eur;
    else personalBalance += eur;
  }

  let assetWhere = 'a.user_id = ?';
  const assetParams: any[] = [userId];
  if (usage === 'personal') { assetWhere += ' AND a.usage = ?'; assetParams.push('personal'); }
  else if (usage === 'professional') { assetWhere += ' AND a.usage = ?'; assetParams.push('professional'); }
  else if (companyId) { assetWhere += ' AND a.company_id = ?'; assetParams.push(companyId); }
  const assetsResult = await db.execute({
    sql: `SELECT a.id, a.type, a.name, a.current_value, a.purchase_price, a.notary_fees, a.travaux,
                 a.property_usage, a.address, ba.id as linked_loan_id, ba.balance as loan_balance
          FROM assets a LEFT JOIN bank_accounts ba ON ba.id = a.linked_loan_account_id AND ba.user_id = a.user_id WHERE ${assetWhere}`,
    args: assetParams
  });
  const assets = assetsResult.rows as any[];

  const patrimoineBrut = assets.reduce((sum: number, a: any) => sum + (a.current_value || a.purchase_price || 0), 0);
  const patrimoineLoans = assets.reduce((sum: number, a: any) => sum + (a.loan_balance || 0), 0);
  const patrimoineNet = patrimoineBrut + patrimoineLoans;

  return c.json({
    financial: { brutBalance, netBalance, accountsByType },
    patrimoine: {
      brutValue: patrimoineBrut, netValue: patrimoineNet, count: assets.length,
      assets: assets.map((a: any) => {
        const currentValue = a.current_value || a.purchase_price || 0;
        // Acquisition cost mirrors the asset detail view: price + notary fees + works.
        const acquisitionCost = a.purchase_price
          ? a.purchase_price + (a.notary_fees || 0) + (a.travaux || 0)
          : null;
        return {
          id: a.id, type: a.type, name: a.name, currentValue,
          loanBalance: a.loan_balance || 0,
          linkedLoanId: a.linked_loan_id ?? null,
          address: a.address || null,
          propertyUsage: a.property_usage || null,
          acquisitionCost,
          gain: acquisitionCost != null ? currentValue - acquisitionCost : null,
          gainPercent: acquisitionCost ? ((currentValue - acquisitionCost) / acquisitionCost) * 100 : null,
        };
      }),
    },
    totals: {
      brut: brutBalance + patrimoineBrut,
      net: netWorthEur({ accountsEur: brutBalance, assetsGross: patrimoineBrut, loansEur: loanTotal }),
    },
    accountCount: accounts.length, companyCount,
    distribution: { personal: personalBalance, pro: proBalance },
  });
});
