import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { generateDemoData } from '../../frontend/src/demo/data';
import { routeDemoRequest } from '../../frontend/src/demo/routes';

const DAYS = [new Date(2026, 11, 29), new Date(2027, 0, 1), new Date(2028, 1, 29)];

function api(now: Date) {
  const data: any = generateDemoData(now);
  const call = (path: string, method = 'GET', input: any = {}, body?: any) => {
    const [route, query = ''] = path.split('?');
    return routeDemoRequest(route, query, method, input, body, data, now);
  };
  return { data, call };
}

describe.each(DAYS)('demo data on %s', now => {
  const year = now.getFullYear();

  test('is the same on every load and never in the future', () => {
    expect(generateDemoData(now)).toEqual(generateDemoData(now));
    const { data } = api(now);
    const today = `${year}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    expect(data.transactions.every((t: any) => t.date <= today)).toBe(true);
    expect(new Set(data.transactions.map((t: any) => t.id)).size).toBe(data.transactions.length);
  });

  test('personal tax: last year first, breakdown adds up, benefits shown', () => {
    const { call } = api(now);
    const rows = call('/fiscal').fiscalData;
    expect(rows[0].year).toBe(year - 1);
    expect(rows.map((r: any) => r.fiscal_residency)).toContain('CH');
    for (const r of rows) {
      const parts = r.breakdown_salaries + r.breakdown_lmnp + r.breakdown_dividendes + r.breakdown_revenus_fonciers;
      expect(parts).toBe(r.revenu_brut_global);
      expect(r.revenu_brut_global - r.deductions).toBe(r.revenu_imposable);
      expect(Math.abs((r.revenu_imposable * r.taux_moyen) / 100 - r.total_imposition)).toBeLessThan(5);
    }
    expect(call('/fiscal/eligibilities').eligibilities.length).toBeGreaterThan(0);
  });

  test.each([1, 2])('company %i: two years of documents, balanced accounts', companyId => {
    const { call } = api(now);
    const { documents } = call(`/fiscal/documents?company_id=${companyId}`);
    expect(documents).toHaveLength(10);
    const accounts = documents.filter((d: any) => d.doc_type === 'comptes_annuels');
    expect(accounts.map((d: any) => d.fiscal_year)).toEqual([year - 1, year - 2]);
    for (const { extracted: e } of accounts) {
      expect(e.checks.every((c: any) => c.ok)).toBe(true);
      expect(e.keyFigures.tresorerie.current).toBeGreaterThan(0);
      const profit = e.keyFigures.resultatExploitation.current + e.keyFigures.resultatFinancier.current - e.keyFigures.impotSocietes.current;
      expect(profit).toBe(e.keyFigures.resultatNet.current);
    }
    // What one year ends with is what the next one starts from.
    const [latest, before] = accounts.map((d: any) => d.extracted.keyFigures);
    expect(latest.resultatNet.previous).toBe(before.resultatNet.current);
    // Equity moves by the result, less the dividends paid from the year before.
    const paid = companyId === 1 ? 0 : 6000;
    expect(before.capitauxPropres.current + latest.resultatNet.current - paid).toBe(latest.capitauxPropres.current);
  });

  test('every feature has something to show', () => {
    const { call } = api(now);
    const filled: [string, (r: any) => unknown][] = [
      ['/recurring', r => r.series.length], ['/recurring?scope=personal', r => r.missed_count], ['/recurring?company_id=2', r => r.count],
      [`/budget/cashflow?from=${year - 1}-01-01&to=${year - 1}-12-31`, r => r.totalIncome && r.byMonth.length === 12],
      ['/analysis/categories?months=6', r => r.categories.length], ['/analytics', r => r.trends.length === 12],
      ['/analysis/cashflow', r => r.days.length], ['/trends?months=6&usage=personal', r => r.categories.length],
      ['/analysis/passive-income?usage=personal', r => r.monthly], ['/properties/roi?months=12', r => r.properties.length === 2],
      ['/properties/1/arbitrage', r => r.defaults.annual_cost], ['/assets/cashflow/summary?period=12m', r => r.all.actual_inflows && r.professional.asset_count],
      ['/assets/2/cashflow?period=12m', r => r.actual.income && r.loan.linked], [`/bilan/${year - 1}?usage=personal`, r => r.bilan.actif.total],
      [`/bilan/${year - 1}?company_id=2`, r => r.tva.nette], [`/bilan-pro/${year - 1}`, r => r.total.ca],
      [`/invoices/transactions?company_id=2&year=${year - 1}`, r => r.length], ['/invoices/stats?company_id=1', r => r.matched && r.unmatched],
      ['/invoices/files?company_id=2', r => r.some((i: any) => !i.transaction_id)], [`/payslips?year=${year - 1}`, r => r.payslips.length === 12],
      ['/income', r => r.entries.length], ['/drive/status', r => r.connected], ['/drive/folders', r => r.folders.length],
      ['/ranking?scope=country', r => r.user.net_worth && r.refs.income.median], ['/rates/current', r => r.rates.length],
      ['/fx-rates', r => r.rates.USD], ['/settings/api-keys', r => r.length], ['/categories', r => r.categories.length],
      ['/report/patrimoine', r => r.sections.length === 4 && r.grandTotal], ['/transactions?limit=25', r => r.transactions.length === 25],
    ];
    expect(filled.filter(([path, ok]) => !ok(call(path))).map(([path]) => path)).toEqual([]);
  });

  test('investments add up to their accounts, with uninvested cash shown apart', () => {
    const { data } = api(now);
    for (const id of [5, 6, 7, 10]) {
      const total = data.investments.filter((i: any) => i.bank_account_id === id).reduce((s: number, i: any) => s + i.valuation, 0);
      const balance = data.accounts.find((a: any) => a.id === id).balance;
      expect(total).toBeLessThanOrEqual(balance);
      expect(balance - total).toBeGreaterThanOrEqual(0);
    }
    // PEA Actions: securities valuation plus uninvested cash equals the account balance.
    const pea = data.investments.filter((i: any) => i.bank_account_id === 5);
    const peaSecurities = pea.reduce((s: number, i: any) => s + i.valuation, 0);
    const peaBalance = data.accounts.find((a: any) => a.id === 5).balance;
    expect(peaSecurities).toBe(17760);
    expect(Math.round((peaBalance - peaSecurities) * 100) / 100).toBe(660.55);
    expect(peaBalance).toBe(18420.55);
    for (const id of [6, 7, 10]) {
      const total = data.investments.filter((i: any) => i.bank_account_id === id).reduce((s: number, i: any) => s + i.valuation, 0);
      expect(Math.abs(total - data.accounts.find((a: any) => a.id === id).balance)).toBeLessThan(5);
    }
  });

  test('twelve-month views carry twelve full months', () => {
    const { call } = api(now);
    const roi = call('/properties/roi?months=12');
    expect(roi.properties.length).toBeGreaterThan(0);
    for (const p of roi.properties) {
      expect(Object.keys(p.revenueByMonth)).toHaveLength(12);
      expect(Object.keys(p.costsByMonth)).toHaveLength(12);
      const sorted = Object.keys(p.revenueByMonth).sort();
      expect(sorted[0] <= sorted[11]).toBe(true);
    }
    for (const scope of ['personal', 'professional']) {
      const t = call(`/trends?months=12&usage=${scope}`);
      expect(t.allMonths).toHaveLength(12);
      expect(t.categories.length).toBeGreaterThan(0);
      for (const c of t.categories) expect(c.months).toHaveLength(12);
    }
    const categories = call('/analysis/categories?months=12');
    expect(categories.categories.length + categories.uncategorized.count).toBeGreaterThan(0);
  });

  test('transaction category filter covers every category used in the demo', () => {
    const { data, call } = api(now);
    const listed = new Set(call('/categories').categories.map((c: any) => c.name));
    const used = new Set<string>();
    for (const t of data.transactions) {
      for (const name of [t.category, t.category_override]) if (name) used.add(name);
    }
    expect(used.size).toBeGreaterThan(0);
    expect([...used].filter(name => !listed.has(name))).toEqual([]);
  });
});

test('changes stay: tax year, document, category, invoice', () => {
  const { data, call } = api(DAYS[0]);
  const { fiscalData } = call('/fiscal', 'POST', { year: 2026, revenuBrutGlobal: 50000, revenuImposable: 45000, partsFiscales: 2, tauxMoyen: 5, breakdown: { salaries: 50000 } });
  expect(call('/fiscal').fiscalData[0]).toMatchObject({ id: fiscalData.id, year: 2026, total_imposition: 2250 });
  call(`/fiscal/${fiscalData.id}`, 'DELETE');
  expect(call('/fiscal').fiscalData[0].year).toBe(2025);

  const body = new FormData();
  body.set('file', new File(['x'], 'pv-assemblee-2024.pdf'));
  body.set('company_id', '2');
  expect(call('/fiscal/documents/upload', 'POST', {}, body).document).toMatchObject({ company_id: 2, doc_type: 'pv_assemblee', fiscal_year: 2024 });

  const tx = data.transactions.find((t: any) => t.category === 'alimentation');
  expect(call(`/transactions/${tx.id}/category`, 'PATCH', { category: 'loisirs' }).transaction.category).toBe('loisirs');

  const before = call('/invoices/stats?company_id=2');
  const free = call('/invoices/files?company_id=2').find((i: any) => !i.transaction_id);
  const open = call('/invoices/transactions?company_id=2&matched=false')[0];
  call('/invoices/link', 'POST', { invoice_id: free.id, transaction_id: open.id });
  expect(call('/invoices/stats?company_id=2').matched).toBe(before.matched + 1);
});

test('rules shared with the backend: one invoice each, CSV duplicates, report scope, loan in the property return', () => {
  const { data, call } = api(DAYS[0]);
  const taken = data.invoices.find((i: any) => i.transaction_id);
  const free = data.invoices.find((i: any) => !i.transaction_id);
  const { transaction_id } = taken;
  call('/invoices/link', 'POST', { invoice_id: free.id, transaction_id });
  expect(data.invoices.filter((i: any) => i.transaction_id === transaction_id).map((i: any) => i.id)).toEqual([free.id]);

  const rows = [{ date: '2026-12-02', amount: -1234.5, label: 'TEST' }, { date: '2026-12-02', amount: -1234.5, label: 'TEST' }];
  const result = call('/import/csv', 'POST', { account_id: 1, rows });
  expect(result).toMatchObject({ imported: 1, skipped: 1, total: 2 });
  expect(call('/import/csv/batches/1')).toMatchObject([{ batch_id: result.batch_id, count: 1 }]);
  expect(call(`/import/csv/${result.batch_id}`, 'DELETE')).toEqual({ deleted: 1 });

  expect(call('/report/patrimoine?scopes=pro').grandTotal).toBeGreaterThan(0);
  for (const p of call('/properties/roi?months=12').properties) {
    expect(p.costsBreakdown.map((c: any) => c.category)).toContain('Prêt immobilier');
    expect(p.net).toBeCloseTo(call(`/assets/${p.asset_id}/cashflow?period=12m`).actual.net_cashflow, 1);
  }

  call('/drive/disconnect?company_id=1', 'DELETE');
  expect(['/drive/status', '/drive/status?company_id=1', '/drive/status?company_id=2'].map(p => call(p).connected)).toEqual([true, false, true]);
});

test('company views never show another scope', () => {
  const { call } = api(DAYS[0]);
  const rows = call('/transactions?company_id=1&limit=500').transactions;
  expect(new Set(rows.map((t: any) => t.bank_account_id))).toEqual(new Set([14]));
  expect(call('/assets/cashflow/summary?company_id=1&usage=professional').professional.asset_count).toBe(1);
});

describe('stored copy', () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k),
    });
    vi.stubGlobal('window', { fetch: vi.fn(), location: { origin: 'http://localhost' } });
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

  test('a visitor with the old demo data gets the new one, then keeps their edits', async () => {
    store.set('konto_sandbox_data', JSON.stringify({ accounts: [{ id: 1, name: 'Old' }] }));
    const { enableSandbox } = await import('../../frontend/src/sandbox');
    enableSandbox();
    const get = (path: string, init?: RequestInit) => window.fetch(`/konto/api${path}`, init).then(r => r.json());
    expect((await get('/bank/accounts')).length).toBe(17);
    expect((await get('/fiscal')).fiscalData.length).toBe(6);
    await get('/fiscal/1', { method: 'DELETE' });
    enableSandbox();
    expect((await get('/fiscal')).fiscalData.length).toBe(5);
    expect((await get('/dashboard')).totals.net).toBeGreaterThan(100000);
    expect((await get('/assets')).length).toBe(5);
    expect((await get('/bank/accounts?company_id=2')).map((a: any) => a.id)).toEqual([17]);
    expect((await get('/investments?usage=professional')).investments).toEqual([]);
  });

  test('the assistant answers with the figures of the other pages and saves a confirmed change', async () => {
    const { enableSandbox } = await import('../../frontend/src/sandbox');
    enableSandbox();
    const get = (path: string) => window.fetch(`/konto/api${path}`).then(r => r.json());
    const post = (path: string, body: unknown) => window.fetch(`/konto/api${path}`, { method: 'POST', body: JSON.stringify(body) });
    const ask = async (text: string) => {
      const lines = (await (await post('/assistant/chat', { messages: [{ role: 'user', text }] })).text()).trim().split('\n').map(l => JSON.parse(l));
      expect(lines.at(-1)).toEqual({ type: 'done' });
      return { text: lines.filter(l => l.type === 'text').map(l => l.text).join(''), suggestion: lines.find(l => l.type === 'suggestion')?.suggestion };
    };
    const net = (await get('/dashboard')).totals.net;
    const euros = (locale: string) => new Intl.NumberFormat(locale, { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(net);
    expect((await ask('Quel est mon patrimoine net ?')).text).toContain(euros('fr'));
    expect((await ask('What is my net worth?')).text).toContain(euros('en'));
    for (const [question, word] of [['Combien ai-je dépensé le mois dernier ?', 'dépenses'], ['How much did I spend last month?', 'You spent'],
      ['Mes abonnements', 'récurrents'], ['How much tax did I pay?', 'average rate'], ['Bonjour', 'mode démo']]) {
      const { text } = await ask(question);
      expect(text).toContain(word);
      expect(text).not.toMatch(/NaN|undefined|null/);
    }
    const { suggestion: s } = await ask("(App note, suggestions so far: change to X: not answered yet)\n\nMettez à jour la valeur d'un bien");
    expect((await ask('Update the value of an asset')).suggestion.asset_id).toBe(s.asset_id);
    expect((await post('/assistant/actions', { kind: s.kind, asset_id: s.asset_id, changes: s.changes, before: s.before })).status).toBe(200);
    expect((await get('/assets')).find((a: any) => a.id === s.asset_id).current_value).toBe(s.changes.current_value);
    expect((await post('/assistant/actions', { kind: s.kind, asset_id: 999, changes: {} })).status).toBe(404);
  });

  test('dashboard history is identical after a reload', async () => {
    const { enableSandbox } = await import('../../frontend/src/sandbox');
    enableSandbox();
    const get = (path: string) => window.fetch(`/konto/api${path}`).then(r => r.json());
    const first = await get('/dashboard/history?range=1y&net=1');
    const dashboardFirst = await get('/dashboard');
    expect(first.history.length).toBeGreaterThan(300);
    enableSandbox();
    const second = await get('/dashboard/history?range=1y&net=1');
    expect(second).toEqual(first);
    expect(await get('/dashboard')).toEqual(dashboardFirst);
    // Crypto wallets are valued in euros on the dashboard, like on Accounts and Crypto.
    const crypto = dashboardFirst.financial.accountsByType.investment.filter((a: any) => a.subtype === 'crypto' || ['BTC', 'ETH', 'SOL'].includes(a.nativeCurrency));
    expect(crypto.reduce((s: number, a: any) => s + a.balance, 0)).toBeCloseTo(60908.6, 2);
    expect(crypto.find((a: any) => a.nativeCurrency === 'ETH').nativeBalance).toBe(3.21);
  });

  test("leaving the demo gives back the visitor's own invoice company", async () => {
    store.set('konto_invoices_company', '7');
    const { enableSandbox, disableSandbox } = await import('../../frontend/src/sandbox');
    enableSandbox();
    enableSandbox();
    expect(store.get('konto_invoices_company')).toBe('2');
    disableSandbox();
    disableSandbox();
    expect(store.get('konto_invoices_company')).toBe('7');
  });
});
