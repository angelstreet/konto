/**
 * What the model can do: read the user's own data, and suggest a change.
 *
 * No tool here writes anything. The `suggest_*` tools check the suggestion and
 * hand it to the browser as a form; the write happens in actions.ts, on the
 * user's own request. There is no delete, bank sync, credential or SQL tool.
 * Account numbers and saved tenant names are hidden from every result (privacy.ts).
 */
import { randomUUID } from 'crypto';
import db from '../db.js';
import { getCryptoEurPrices, getFiatEurRates, accountBalanceEur } from '../shared.js';
import { netWorthEur } from '../money.js';
import { sanitizeLoanRaw } from '../loanDetails.js';
import { fetchClassifiedTransactions } from '../classificationService.js';
import { HIDDEN, hidePrivate } from './privacy.js';
import { getTaxArticle, searchTaxCode } from '../tax/taxCode.js';
import { getGuidance, searchGuidance } from '../tax/guidance.js';
import { lawTools, runLawTool, type LawScope } from '../law/assistant.js';
import { ASSET_FIELDS, ASSET_TYPES, assetFieldsSchema, isIsoDate, validateAssetValues } from './assetFields.js';

export interface ToolDefinition {
  name: string;
  description: string;
  input_schema: { type: 'object'; properties: Record<string, unknown>; required?: string[]; additionalProperties: false };
}

export interface Suggestion {
  id: string;
  kind: 'asset_update' | 'asset_create' | 'document_filing';
  asset_id?: number;
  asset_type?: string;
  asset_name?: string;
  company_id?: number;
  company_name?: string;
  filename?: string;
  changes: Record<string, string | number>;
  before: Record<string, string | number | null>;
  reason: string;
}

export interface ToolContext {
  userId: number;
  /** Name of the PDF attached to the conversation, if any. */
  pdfName: string | null;
  suggest: (s: Suggestion) => void;
}

/** A message the model can act on. Any other failure is reported without detail. */
class ToolError extends Error {}

const MAX_TRANSACTIONS = 100;
const REASON = { type: 'string', description: 'One short sentence for the user: where the values come from.' };

const TAX_DATE = { type: 'string', description: 'YYYY-MM-DD. Set it when the question is about another day or year than today, past or future, such as 2027-01-01 for "in 2027".' };
const PART = { type: 'integer', minimum: 1, description: 'Part to read, 1 by default' };

function tool(name: string, description: string, properties: Record<string, unknown> = {}, required: string[] = []): ToolDefinition {
  return { name, description, input_schema: { type: 'object', properties, required, additionalProperties: false } };
}

const LAW: LawScope = { topics: ['accounting', 'housing', 'labour'], countries: ['fr', 'ch'] };

export const TOOLS: ToolDefinition[] = [
  tool('get_overview', 'Net worth in EUR and what it is made of: accounts, assets, loans. Use it for any question about totals.'),
  tool('list_accounts', 'Every bank, savings, investment and crypto account except loans, with its balance in EUR.'),
  tool('list_assets', 'Every asset (property, vehicle, valuable, other) with its id, values, costs and revenues. Call it before suggesting a change to an asset.'),
  tool('list_loans', 'Every loan: remaining amount in EUR (negative), monthly payment, rate, dates.'),
  tool('list_investments', 'The positions held inside investment accounts. Their value is already part of the account balances, so never add them to a total.'),
  tool('list_companies', "The user's companies, with the year-end documents already filed for each."),
  tool(
    'search_transactions',
    `Search transactions. Returns totals over every match, by currency and category, and the ${MAX_TRANSACTIONS} most recent matches at most. Use the totals instead of adding rows up. Transfers between the user's own accounts are included.`,
    {
      text: { type: 'string', description: 'Part of the label, such as a shop name' },
      from: { type: 'string', description: 'First day, YYYY-MM-DD' },
      to: { type: 'string', description: 'Last day, YYYY-MM-DD' },
      category: { type: 'string', description: 'Exact category name, as seen in earlier results' },
      direction: { type: 'string', enum: ['in', 'out'] },
      limit: { type: 'integer', minimum: 0, maximum: MAX_TRANSACTIONS, description: 'Rows to return, 25 by default' },
    },
  ),
  tool(
    'search_tax_code',
    "Search French tax law as in force on a day, today by default: the Code général des impôts (CGI) and the Code des impositions sur les biens et services (CIBS), which holds VAT from 2027. Returns the articles to read first on common topics, then the best matches with an excerpt. An excerpt is not enough to answer: read the article with get_tax_article.",
    { query: { type: 'string', description: 'Tax terms in French, such as "location meublée amortissement"' }, date: TAX_DATE },
    ['query'],
  ),
  tool(
    'get_tax_article',
    'The full text of one article of the CGI or the CIBS, with the date it came into force. Long articles come in parts.',
    { article: { type: 'string', description: 'Article number, such as "219", "150-0 A" or "L. 233-9"' }, date: TAX_DATE, part: PART },
    ['article'],
  ),
  tool(
    'search_tax_guidance',
    "Search the French tax office's published explanations (BOFiP), often clearer than the law and with examples. The words go to a government website: send general tax terms only, never a name, an address or an amount.",
    { query: { type: 'string', description: 'Two to four tax terms in French. Every word must match, so use few.' } },
    ['query'],
  ),
  tool(
    'get_tax_guidance',
    'The text of one BOFiP page. Long pages come in parts.',
    { reference: { type: 'string', description: 'Reference from search_tax_guidance, such as "BOI-BIC-CHAMP-40-20"' }, part: PART },
    ['reference'],
  ),
  ...lawTools(LAW).map((t) => tool(t.name, t.description, t.properties, t.required)),
  tool(
    'suggest_asset_update',
    'Show the user a pre-filled form with new values for one asset. This changes nothing: the user reviews the form and saves it, or not.',
    { asset_id: { type: 'integer' }, changes: assetFieldsSchema(), reason: REASON },
    ['asset_id', 'changes', 'reason'],
  ),
  tool(
    'suggest_new_asset',
    'Show the user a pre-filled form for a new asset. This creates nothing: the user reviews the form and saves it, or not. Include at least a name.',
    { type: { type: 'string', enum: ASSET_TYPES }, fields: assetFieldsSchema(), reason: REASON },
    ['type', 'fields', 'reason'],
  ),
  tool(
    'suggest_document_filing',
    "Offer to file the attached PDF with one of the user's companies. Only for a company's year-end documents (annual accounts, minutes, management report). The user confirms it.",
    { company_id: { type: 'integer' }, reason: REASON },
    ['company_id', 'reason'],
  ),
];

const round = (n: unknown) => Math.round((Number(n) || 0) * 100) / 100;
const roundOrNull = (n: unknown) => (n === null || n === undefined ? null : round(n));
const day = (d: unknown) => (d ? String(d).slice(0, 10) : null);

async function toEuro() {
  const [prices, rates] = await Promise.all([getCryptoEurPrices(), getFiatEurRates()]);
  return (account: any) => accountBalanceEur(account, prices, rates);
}

async function query(sql: string, args: any[]): Promise<any[]> {
  return (await db.execute({ sql, args })).rows as any[];
}

async function getOverview(userId: number) {
  const [accounts, assets, eur] = await Promise.all([
    query('SELECT type, balance, balance_native, currency FROM bank_accounts WHERE user_id = ? AND hidden = 0', [userId]),
    query('SELECT type, current_value, purchase_price FROM assets WHERE user_id = ?', [userId]),
    toEuro(),
  ]);
  const byType: Record<string, number> = {};
  let accountsEur = 0;
  let loansEur = 0;
  for (const a of accounts) {
    const value = eur(a);
    if (a.type === 'loan') { loansEur += value; continue; }
    accountsEur += value;
    const type = a.type || 'checking';
    byType[type] = (byType[type] || 0) + value;
  }
  const assetsByType: Record<string, number> = {};
  let assetsGross = 0;
  for (const a of assets) {
    const value = Number(a.current_value || a.purchase_price || 0);
    assetsGross += value;
    assetsByType[a.type] = (assetsByType[a.type] || 0) + value;
  }
  const rounded = (o: Record<string, number>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, round(v)]));
  return {
    currency: 'EUR',
    net_worth: round(netWorthEur({ accountsEur, assetsGross, loansEur })),
    accounts_total: round(accountsEur),
    accounts_by_type: rounded(byType),
    assets_total: round(assetsGross),
    assets_by_type: rounded(assetsByType),
    loans_total: round(loansEur),
  };
}

async function listAccounts(userId: number) {
  const [rows, eur] = await Promise.all([
    query(`SELECT COALESCE(custom_name, name) AS name, bank_name, balance, balance_native, currency, type, usage
           FROM bank_accounts WHERE user_id = ? AND hidden = 0 AND type != 'loan' ORDER BY type, name`, [userId]),
    toEuro(),
  ]);
  return {
    accounts: rows.map((r) => ({
      name: r.name, bank: r.bank_name || null, type: r.type || 'checking', usage: r.usage || 'personal',
      balance_eur: round(eur(r)), currency: r.currency || 'EUR',
    })),
  };
}

async function listAssets(userId: number) {
  const [assets, costs, revenues] = await Promise.all([
    query(`SELECT id, type, ${Object.keys(ASSET_FIELDS).join(', ')}, estimated_value, estimation_date FROM assets WHERE user_id = ? ORDER BY id`, [userId]),
    query('SELECT c.asset_id, c.label, c.amount, c.frequency FROM asset_costs c JOIN assets a ON a.id = c.asset_id WHERE a.user_id = ?', [userId]),
    query('SELECT r.asset_id, r.label, r.amount, r.frequency FROM asset_revenues r JOIN assets a ON a.id = r.asset_id WHERE a.user_id = ?', [userId]),
  ]);
  const of = (rows: any[], id: any) => rows.filter((r) => Number(r.asset_id) === Number(id))
    .map((r) => ({ label: r.label, amount: round(r.amount), frequency: r.frequency }));
  return {
    currency: 'EUR',
    assets: assets.map((a) => ({
      ...Object.fromEntries(Object.entries(a).filter(([, v]) => v !== null && v !== '')),
      costs: of(costs, a.id),
      revenues: of(revenues, a.id),
    })),
  };
}

async function listLoans(userId: number) {
  const [rows, eur] = await Promise.all([
    query(`SELECT ba.id, COALESCE(ba.custom_name, ba.name) AS name, ba.balance, ba.balance_native, ba.currency, ba.bank_name,
                  ld.monthly_payment, ld.interest_rate, ld.start_date, ld.end_date, ld.duration_months,
                  ld.installments_paid, ld.insurance_monthly, ld.source
           FROM bank_accounts ba LEFT JOIN loan_details ld ON ld.bank_account_id = ba.id AND ld.user_id = ba.user_id
           WHERE ba.user_id = ? AND ba.type = 'loan' AND ba.hidden = 0 ORDER BY ba.balance`, [userId]),
    toEuro(),
  ]);
  return {
    loans: rows.map((raw) => {
      const remaining = round(eur(raw));
      const r: any = sanitizeLoanRaw(raw);
      return {
        name: r.name, bank: r.bank_name || null, remaining_eur: remaining,
        monthly_payment: roundOrNull(r.monthly_payment), insurance_monthly: roundOrNull(r.insurance_monthly),
        rate_percent: r.interest_rate ?? null, start_date: r.start_date || null, end_date: r.end_date || null,
      };
    }),
  };
}

async function listInvestments(userId: number) {
  const rows = await query(
    `SELECT i.label, i.isin_code, i.quantity, i.valuation, ba.currency, COALESCE(ba.custom_name, ba.name) AS account
     FROM investments i JOIN bank_accounts ba ON ba.id = i.bank_account_id
     WHERE ba.user_id = ? AND ba.hidden = 0 ORDER BY i.valuation DESC LIMIT 200`, [userId]);
  return {
    positions: rows.map((r) => ({
      label: r.label, isin: r.isin_code || null, account: r.account, quantity: r.quantity ?? null,
      value: round(r.valuation), account_currency: r.currency || 'EUR',
    })),
  };
}

async function listCompanies(userId: number) {
  const [companies, documents] = await Promise.all([
    query('SELECT id, name, siren, legal_form FROM companies WHERE user_id = ? ORDER BY name', [userId]),
    // Documents read from Google Drive stay out: Google user data may not go to a third party.
    query("SELECT company_id, fiscal_year, doc_type, filename FROM fiscal_documents WHERE user_id = ? AND source = 'upload' ORDER BY fiscal_year DESC", [userId]),
  ]);
  return {
    companies: companies.map((c) => ({
      id: Number(c.id), name: c.name, siren: c.siren || null, legal_form: c.legal_form || null,
      documents: documents.filter((d) => Number(d.company_id) === Number(c.id))
        .map((d) => ({ year: d.fiscal_year, type: d.doc_type, filename: d.filename })),
    })),
  };
}

function optionalText(input: any, key: string, max = 200): string | null {
  const v = input[key];
  if (v === undefined || v === null || v === '') return null;
  if (typeof v !== 'string' || v.length > max) throw new ToolError(`${key} must be text of at most ${max} characters`);
  return v.trim();
}

function optionalDate(input: any, key: string): string | null {
  const v = optionalText(input, key);
  if (v !== null && !isIsoDate(v)) throw new ToolError(`${key} must be a date written YYYY-MM-DD`);
  return v;
}

async function searchTransactions(userId: number, input: any) {
  const direction = optionalText(input, 'direction');
  if (direction !== null && direction !== 'in' && direction !== 'out') throw new ToolError('direction must be in or out');
  const to = optionalDate(input, 'to');
  const category = optionalText(input, 'category')?.toLowerCase() ?? null;
  const limit = input.limit === undefined || input.limit === null ? 25 : input.limit;
  if (!Number.isInteger(limit) || limit < 0 || limit > MAX_TRANSACTIONS) throw new ToolError(`limit must be a whole number from 0 to ${MAX_TRANSACTIONS}`);

  let rows = await fetchClassifiedTransactions(userId, {
    search: optionalText(input, 'text'),
    from: optionalDate(input, 'from'),
    // Some rows carry a time after the date; keep the whole last day.
    to: to ? `${to}T23:59:59` : null,
    amountSign: direction === 'in' ? 'credit' : direction === 'out' ? 'debit' : null,
  }) as any[];
  if (category) rows = rows.filter((r) => String(r.category || '').toLowerCase() === category);

  // Amounts are in each account's own currency, so they are never added across currencies.
  const totals: Record<string, { in: number; out: number; count: number; by_category: Record<string, number> }> = {};
  for (const r of rows) {
    const t = (totals[r.account_currency || 'EUR'] ??= { in: 0, out: 0, count: 0, by_category: {} });
    const amount = Number(r.amount) || 0;
    t[amount < 0 ? 'out' : 'in'] += amount;
    t.count++;
    const c = r.category || 'autre';
    t.by_category[c] = (t.by_category[c] || 0) + amount;
  }
  return {
    matches: rows.length,
    totals_by_currency: Object.fromEntries(Object.entries(totals).map(([cur, t]) => [cur, {
      in: round(t.in), out: round(t.out), count: t.count,
      by_category: Object.fromEntries(Object.entries(t.by_category).sort((a, b) => a[1] - b[1]).map(([c, v]) => [c, round(v)])),
    }])),
    transactions: rows.slice(0, limit).map((r) => ({
      date: day(r.date), label: r.label, amount: Number(r.amount) || 0, currency: r.account_currency || 'EUR',
      category: r.category, account: r.account_custom_name || r.account_name,
    })),
  };
}

const SHOWN = { shown_to_user: true, saved: false, note: 'The user must review and confirm this in the app. Do not say it is done.' };

function reasonOf(input: any): string {
  return typeof input.reason === 'string' ? input.reason.trim().slice(0, 300) : '';
}

/** A form filled with a hidden value would overwrite the real one. */
function refuseHidden(values: Record<string, string | number>) {
  if (Object.values(values).some((v) => String(v).includes(HIDDEN))) {
    throw new ToolError(`${HIDDEN} stands for a value you cannot see. Leave that field out and tell the user to edit it in the app.`);
  }
}

async function suggestAssetUpdate(ctx: ToolContext, input: any) {
  if (!Number.isInteger(input.asset_id)) throw new ToolError('asset_id must be the id of an asset from list_assets');
  const [asset] = await query(
    `SELECT type, ${Object.keys(ASSET_FIELDS).join(', ')} FROM assets WHERE id = ? AND user_id = ?`, [input.asset_id, ctx.userId]);
  if (!asset) throw new ToolError('No asset has this id. Call list_assets.');
  const checked = validateAssetValues(input.changes, asset.type);
  if (!checked.ok) throw new ToolError(checked.error);
  refuseHidden(checked.values);
  const changes = Object.fromEntries(Object.entries(checked.values).filter(([f, v]) => asset[f] !== v));
  if (Object.keys(changes).length === 0) throw new ToolError('The asset already has these values.');
  ctx.suggest({
    id: randomUUID(), kind: 'asset_update', asset_id: input.asset_id, asset_type: asset.type, asset_name: asset.name,
    changes, before: Object.fromEntries(Object.keys(changes).map((f) => [f, asset[f] ?? null])), reason: reasonOf(input),
  });
  return SHOWN;
}

async function suggestNewAsset(ctx: ToolContext, input: any) {
  if (!ASSET_TYPES.includes(input.type)) throw new ToolError(`type must be one of ${ASSET_TYPES.join(', ')}`);
  const checked = validateAssetValues(input.fields, input.type);
  if (!checked.ok) throw new ToolError(checked.error);
  if (!checked.values.name) throw new ToolError('name is required');
  refuseHidden(checked.values);
  ctx.suggest({ id: randomUUID(), kind: 'asset_create', asset_type: input.type, changes: checked.values, before: {}, reason: reasonOf(input) });
  return SHOWN;
}

async function suggestDocumentFiling(ctx: ToolContext, input: any) {
  if (!ctx.pdfName) throw new ToolError('No PDF is attached. Ask the user to attach one.');
  if (!Number.isInteger(input.company_id)) throw new ToolError('company_id must be the id of a company from list_companies');
  const [company] = await query('SELECT id, name FROM companies WHERE id = ? AND user_id = ?', [input.company_id, ctx.userId]);
  if (!company) throw new ToolError('No company has this id. Call list_companies.');
  ctx.suggest({
    id: randomUUID(), kind: 'document_filing', company_id: Number(company.id), company_name: company.name,
    filename: ctx.pdfName, changes: {}, before: {}, reason: reasonOf(input),
  });
  return SHOWN;
}

/** Public law, not user data: null when the tool is not one of these. */
function runOtherLaw(name: string, input: any): unknown | null {
  const found = runLawTool(LAW, name, input);
  if (found && 'error' in found) throw new ToolError(found.error);
  return found && found.result;
}

/** Same, for tax law. */
async function runTaxTool(name: string, input: any): Promise<unknown | null> {
  const text = (key: string) => {
    if (typeof input[key] !== 'string' || !input[key].trim()) throw new ToolError(`${key} is required`);
    return input[key].trim().slice(0, 200) as string;
  };
  const part = Number.isInteger(input.part) ? input.part : 1;
  if (input.date != null && !isIsoDate(input.date)) throw new ToolError('date must be YYYY-MM-DD');
  const on = input.date ?? undefined;
  switch (name) {
    case 'search_tax_code': return searchTaxCode(text('query'), { on });
    case 'get_tax_article': {
      const found = getTaxArticle(text('article'), { part, on });
      if (!found) throw new ToolError('Neither tax code has an article with this number. Use search_tax_code.');
      return found;
    }
    case 'search_tax_guidance':
    case 'get_tax_guidance': {
      const value = text(name === 'search_tax_guidance' ? 'query' : 'reference');
      let found;
      try {
        found = name === 'search_tax_guidance' ? await searchGuidance(value) : await getGuidance(value, part);
      } catch (e: any) {
        console.error(`[assistant] BOFiP failed: ${e?.message}`);
        throw new ToolError('The tax office website did not answer. Use the tax code, and tell the user the guidance could not be checked.');
      }
      if (!found) throw new ToolError('No page has this reference. Use search_tax_guidance.');
      return found;
    }
    default: return null;
  }
}

export interface ToolResult { content: string; isError: boolean }

/** Run one tool call. The user id always comes from the session, never from the model. */
export async function runTool(name: string, rawInput: unknown, ctx: ToolContext): Promise<ToolResult> {
  const input = rawInput && typeof rawInput === 'object' && !Array.isArray(rawInput) ? rawInput as any : {};
  try {
    // Hiding account numbers and tenant names would damage the text of the law.
    const law = runOtherLaw(name, input) ?? await runTaxTool(name, input);
    if (law) return { content: JSON.stringify(law), isError: false };
    let result: unknown;
    switch (name) {
      case 'get_overview': result = await getOverview(ctx.userId); break;
      case 'list_accounts': result = await listAccounts(ctx.userId); break;
      case 'list_assets': result = await listAssets(ctx.userId); break;
      case 'list_loans': result = await listLoans(ctx.userId); break;
      case 'list_investments': result = await listInvestments(ctx.userId); break;
      case 'list_companies': result = await listCompanies(ctx.userId); break;
      case 'search_transactions': result = await searchTransactions(ctx.userId, input); break;
      case 'suggest_asset_update': result = await suggestAssetUpdate(ctx, input); break;
      case 'suggest_new_asset': result = await suggestNewAsset(ctx, input); break;
      case 'suggest_document_filing': result = await suggestDocumentFiling(ctx, input); break;
      default: throw new ToolError('Unknown tool');
    }
    const tenants = await query("SELECT DISTINCT tenant_name FROM assets WHERE user_id = ? AND tenant_name IS NOT NULL", [ctx.userId]);
    return { content: JSON.stringify(hidePrivate(result, tenants.map((t) => String(t.tenant_name)))), isError: false };
  } catch (e: any) {
    if (e instanceof ToolError) return { content: e.message, isError: true };
    console.error(`[assistant] tool ${name} failed:`, e?.message);
    return { content: 'This data could not be read.', isError: true };
  }
}
