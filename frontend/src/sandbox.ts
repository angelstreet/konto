// Sandbox mode — intercepts API calls and returns mock data
// All edits stored in localStorage, never hits real backend

import { answerDemoQuestion } from './demo/assistant';
import { routeDemoInsights } from './demo/insights';
import { demoAssetHistory } from './demo/assetHistory';
import { CRYPTO_EUR, generateDemoData, isoDate } from './demo/data';
import { accountsIn, demoTotals, euroBalance, routeDemoRequest } from './demo/routes';

const SANDBOX_KEY = 'konto_sandbox';
const INVOICE_COMPANY_KEY = 'konto_invoices_company';
const PREVIOUS_COMPANY_KEY = 'konto_sandbox_previous_company';
const SANDBOX_DATA_KEY = 'konto_sandbox_data';
// Raise this when the demo data changes shape: visitors who already have a copy get the new one.
const SANDBOX_DATA_VERSION = 4;
const SANDBOX_PROFILE = {
  id: 1,
  email: 'sandbox@konto.demo',
  name: 'Sandbox User',
  phone: '+33 6 00 00 00 00',
  address: 'Adresse de demonstration',
  created_at: '2025-12-15 10:30:00',
};

export function isSandbox(): boolean {
  return localStorage.getItem(SANDBOX_KEY) === 'true';
}

export function enableSandbox() {
  if (!isSandbox()) {
    // The invoice page opens on a demo company; the visitor's own choice comes back when they leave.
    localStorage.setItem(PREVIOUS_COMPANY_KEY, localStorage.getItem(INVOICE_COMPANY_KEY) ?? '');
    localStorage.setItem(INVOICE_COMPANY_KEY, '2');
  }
  localStorage.setItem(SANDBOX_KEY, 'true');
  localStorage.setItem('konto_auth', 'true');
  localStorage.setItem('konto_hide_amounts', 'false');
  // Install the fetch interceptor after enabling sandbox
  installSandboxInterceptor();
}

export function disableSandbox() {
  if (isSandbox()) {
    const previous = localStorage.getItem(PREVIOUS_COMPANY_KEY);
    if (previous) localStorage.setItem(INVOICE_COMPANY_KEY, previous);
    else localStorage.removeItem(INVOICE_COMPANY_KEY);
    localStorage.removeItem(PREVIOUS_COMPANY_KEY);
  }
  localStorage.removeItem(SANDBOX_KEY);
  localStorage.removeItem(SANDBOX_DATA_KEY);
}

function getSandboxData(): any {
  try {
    const data = JSON.parse(localStorage.getItem(SANDBOX_DATA_KEY) || '{}');
    // The story runs up to today, so it is rebuilt after an update and on a new day.
    if (data.version === SANDBOX_DATA_VERSION && data.day === isoDate(new Date())) return data;
  } catch { /* unreadable copy: start again */ }
  return generateMockData();
}

export function generateMockData(): any {
  return { version: SANDBOX_DATA_VERSION, day: isoDate(new Date()), ...generateDemoData(), profile: { ...SANDBOX_PROFILE } };
}

function saveSandboxData(data: any) {
  try {
    localStorage.setItem(SANDBOX_DATA_KEY, JSON.stringify(data));
  } catch { /* storage is full: the demo still works, without keeping edits */ }
}

function sanitizeSandboxProfile(profile: any) {
  return {
    ...SANDBOX_PROFILE,
    ...(profile || {}),
    id: SANDBOX_PROFILE.id,
    email: SANDBOX_PROFILE.email,
    created_at: SANDBOX_PROFILE.created_at,
  };
}

// Mock fetch interceptor
const originalFetch = window.fetch;

export function installSandboxInterceptor() {
  if (!isSandbox()) return;
  const existing = getSandboxData();
  existing.profile = sanitizeSandboxProfile(existing.profile);
  saveSandboxData(existing);

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const method = init?.method?.toUpperCase() || 'GET';
    const parsedUrl = new URL(url, window.location.origin);
    const sameOrigin = parsedUrl.origin === window.location.origin;

    // Intercept same-origin API calls for both base paths:
    // - /konto/api/* (default)
    // - /api/* (when app is served at root)
    const isKontoApi = parsedUrl.pathname === '/konto/api' || parsedUrl.pathname.startsWith('/konto/api/');
    const isRootApi = parsedUrl.pathname === '/api' || parsedUrl.pathname.startsWith('/api/');
    if (!sameOrigin || (!isKontoApi && !isRootApi)) {
      return originalFetch(input, init);
    }

    const apiPrefix = isKontoApi ? '/konto/api' : '/api';
    const path = `${parsedUrl.pathname.slice(apiPrefix.length)}${parsedUrl.search}`;
    const data = getSandboxData();

    // Route sandbox API calls
    const response = routeSandboxRequest(path, method, init?.body, data);
    if (response !== undefined) {
      saveSandboxData(data); // persist any mutations
      const envelope = response && typeof response === 'object' && response.__sandboxResponse === true
        ? response
        : null;
      if (envelope?.delayMs) await new Promise((resolve) => setTimeout(resolve, envelope.delayMs));
      if (envelope?.events) {
        return new Response(envelope.events.map((e: unknown) => `${JSON.stringify(e)}\n`).join(''), {
          status: envelope.status, headers: { 'Content-Type': 'application/x-ndjson' },
        });
      }
      if (envelope?.html) {
        return new Response(envelope.html, { status: envelope.status, headers: { 'Content-Type': 'text/html' } });
      }
      return new Response(JSON.stringify(envelope ? envelope.body : response), {
        status: envelope ? envelope.status : 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // Fallback: return empty
    return new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
}

export function routeSandboxRequest(path: string, method: string, body: any, data: any): any {
  const parsed = body ? JSON.parse(typeof body === 'string' ? body : '{}') : {};
  const [route, query = ''] = path.split('?');

  const demo = routeDemoRequest(route, query, method, parsed, body, data);
  if (demo !== undefined) return demo;

  const insights = routeDemoInsights(route, query, method, parsed, data);
  if (insights !== undefined) return insights;

  // Health
  if (route === '/health') return { status: 'ok', mode: 'sandbox' };

  // Assistant: prepared answers, because a demo is no place to type a provider key
  if (route.startsWith('/assistant/')) {
    if (route === '/assistant/settings' && method === 'GET') return { configured: false, demo: true };
    if (route === '/assistant/chat' && method === 'POST') {
      const question = String(parsed.messages?.[parsed.messages.length - 1]?.text ?? '');
      // The app puts a note about earlier suggestions before the question.
      return { __sandboxResponse: true, status: 200, events: answerDemoQuestion(question.replace(/^\(App note,[^\n]*\)\n\n/, ''), data) };
    }
    if (route === '/assistant/actions' && method === 'POST' && parsed.kind === 'asset_update') {
      if (!(data.assets || []).some((a: any) => a.id === parsed.asset_id)) return { __sandboxResponse: true, status: 404, body: { error: 'not_found' } };
      return { ok: true, asset: routeSandboxRequest(`/assets/${parsed.asset_id}`, 'PATCH', JSON.stringify(parsed.changes || {}), data) };
    }
    return { __sandboxResponse: true, status: 409, body: { error: 'demo' } };
  }

  // Preferences
  if (route === '/preferences' && method === 'GET') {
    return data.preferences || { onboarded: 1, display_currency: 'EUR', crypto_display: 'native', kozy_enabled: 0 };
  }
  if (route === '/preferences' && method === 'PATCH') {
    data.preferences = { ...(data.preferences || { onboarded: 1, display_currency: 'EUR', crypto_display: 'native', kozy_enabled: 0 }), ...parsed };
    return data.preferences;
  }

  // Bank accounts
  if (route === '/bank/accounts' && method === 'GET') {
    // Wallets hold coins: give their value in euros too, as the backend does.
    return accountsIn(data, new URLSearchParams(query)).map((a: any) => (CRYPTO_EUR[a.currency]
      ? { ...a, subtype: a.subtype || 'crypto', balance_native: euroBalance(a) }
      : a));
  }
  if (route === '/bank/connections' && method === 'GET') return data.connections;
  if (route === '/investments' && method === 'GET') {
    const params = new URLSearchParams(query);
    const accountId = params.get('account_id');
    const inScope = new Set(accountsIn(data, params).map((a: any) => a.id));
    const all = (data.investments || []).filter((i: any) => inScope.has(i.bank_account_id));
    const investments = accountId
      ? all.filter((i: any) => i.bank_account_id === parseInt(accountId))
      : all;
    const total_valuation = investments.reduce((s: number, i: any) => s + Number(i.valuation || 0), 0);
    const total_diff = investments.reduce((s: number, i: any) => s + Number(i.diff || 0), 0);
    return { investments, total_valuation, total_diff };
  }

  // Dashboard
  if (route === '/dashboard' && method === 'GET') return buildDashboard(data, query);
  if (route.startsWith('/dashboard/history') && method === 'GET') {
    return buildDashboardHistory(data, query);
  }

  // Loans
  if (route === '/loans' && method === 'GET') return buildLoansPayload(data, query);
  if (route === '/loans/learn' && method === 'GET') {
    return {
      items: [
        { id: 'rate-negotiation', title: 'Negotiate your rate', summary: 'Compare at least 3 lenders and request a matching offer.' },
        { id: 'insurance-switch', title: 'Switch borrower insurance', summary: 'Delegating insurance often reduces total cost.' },
        { id: 'early-repayment', title: 'Use early repayments smartly', summary: 'Prioritize the most expensive loan first.' },
      ],
    };
  }
  if (route === '/loans/notifications' && method === 'GET') return { notifications: data.loan_notifications || [] };
  if (route === '/loans/export.csv' && method === 'GET') {
    const payload = buildLoansPayload(data, query);
    const lines = ['loan_id,name,provider,remaining,monthly_payment,interest_rate,end_date'];
    for (const loan of payload.loans) {
      lines.push([
        loan.loan_id,
        loan.name,
        loan.provider || '',
        loan.remaining,
        loan.monthly_payment ?? '',
        loan.interest_rate ?? '',
        loan.end_date ?? '',
      ].join(','));
    }
    return lines.join('\n');
  }
  if (route.match(/^\/loans\/\d+\/enrich$/) && method === 'POST') {
    // Demo mode has no PDF parser: fail loudly instead of pretending the import succeeded.
    return { __sandboxResponse: true, status: 501, body: { error: 'sandbox_enrich_unavailable' } };
  }
  if (route.match(/^\/loans\/\d+$/) && method === 'GET') {
    return buildLoanDetailPayload(data, parseInt(route.split('/').pop() || '0', 10));
  }
  if (route === '/loans' && method === 'POST') {
    const nextId = Math.max(0, ...(data.accounts || []).map((a: any) => Number(a.id || 0))) + 1;
    const remaining = Number(parsed.remaining || 0);
    const account = {
      id: nextId,
      provider: 'manual',
      provider_account_id: null,
      name: parsed.name || 'Nouveau prêt',
      custom_name: null,
      bank_name: parsed.provider_name || 'Manuel',
      account_number: null,
      iban: null,
      balance: -Math.abs(remaining),
      hidden: 0,
      type: 'loan',
      usage: parsed.usage || 'personal',
      currency: 'EUR',
      last_sync: new Date().toISOString(),
      blockchain_address: null,
      blockchain_network: null,
      company_id: parsed.company_id ?? null,
    };
    data.accounts = [...(data.accounts || []), account];
    const details = {
      bank_account_id: nextId,
      principal_amount: parsed.principal_amount ?? remaining,
      start_date: parsed.start_date ?? null,
      end_date: parsed.end_date ?? null,
      duration_months: parsed.duration_months ?? null,
      installments_paid: parsed.installments_paid ?? null,
      interest_rate: parsed.interest_rate ?? null,
      monthly_payment: parsed.monthly_payment ?? null,
      insurance_monthly: parsed.insurance_monthly ?? 0,
      fees_total: parsed.fees_total ?? 0,
      loan_type: parsed.loan_type || 'amortizing',
      source: 'manual',
    };
    data.loan_details = [...(data.loan_details || []), details];
    return { ok: true, loan_id: nextId };
  }
  if (route.match(/^\/loans\/\d+$/) && method === 'PATCH') {
    const id = parseInt(route.split('/').pop() || '0', 10);
    const idx = (data.accounts || []).findIndex((a: any) => a.id === id && a.type === 'loan');
    if (idx === -1) return { error: 'Loan not found' };
    const acc = data.accounts[idx];
    if (parsed.name !== undefined) acc.name = parsed.name;
    if (parsed.provider_name !== undefined) acc.bank_name = parsed.provider_name;
    if (parsed.remaining !== undefined) acc.balance = -Math.abs(Number(parsed.remaining || 0));
    if (parsed.usage !== undefined) acc.usage = parsed.usage;
    if (parsed.company_id !== undefined) acc.company_id = parsed.company_id;
    acc.last_sync = new Date().toISOString();
    data.accounts[idx] = acc;
    const detailsIdx = (data.loan_details || []).findIndex((d: any) => d.bank_account_id === id);
    const existingDetails = detailsIdx >= 0 ? data.loan_details[detailsIdx] : null;
    const pick = (key: string, fallback: any) =>
      parsed[key] !== undefined ? parsed[key] : (existingDetails?.[key] ?? fallback);
    const nextDetails = {
      bank_account_id: id,
      principal_amount: pick('principal_amount', null),
      start_date: pick('start_date', null),
      end_date: pick('end_date', null),
      duration_months: pick('duration_months', null),
      installments_paid: pick('installments_paid', null),
      interest_rate: pick('interest_rate', null),
      monthly_payment: pick('monthly_payment', null),
      insurance_monthly: pick('insurance_monthly', 0),
      fees_total: pick('fees_total', 0),
      loan_type: pick('loan_type', 'amortizing'),
      source: pick('source', 'manual'),
    };
    if (detailsIdx >= 0) data.loan_details[detailsIdx] = { ...existingDetails, ...nextDetails };
    else data.loan_details = [...(data.loan_details || []), nextDetails];
    return { ok: true };
  }
  if (route.match(/^\/loans\/\d+$/) && method === 'DELETE') {
    const id = parseInt(route.split('/').pop() || '0', 10);
    data.accounts = (data.accounts || []).map((a: any) => (a.id === id ? { ...a, hidden: 1 } : a));
    data.loan_details = (data.loan_details || []).filter((d: any) => d.bank_account_id !== id);
    return { ok: true };
  }

  // Companies
  if (route === '/companies' && method === 'GET') return data.companies;
  if (route.startsWith('/companies/search') && method === 'GET') return { results: [] }; // No real API in sandbox
  if (route.startsWith('/companies/info/')) return { error: 'Sandbox mode' };

  // Profile
  if (route === '/profile' && method === 'GET') {
    data.profile = sanitizeSandboxProfile(data.profile);
    return data.profile;
  }
  if (route === '/profile' && method === 'PUT') {
    data.profile = { ...sanitizeSandboxProfile(data.profile), ...parsed };
    data.profile.id = SANDBOX_PROFILE.id;
    data.profile.email = SANDBOX_PROFILE.email;
    data.profile.created_at = SANDBOX_PROFILE.created_at;
    return data.profile;
  }

  // Assets
  if (route === '/assets' && method === 'GET') {
    const params = new URLSearchParams(query);
    const type = params.get('type');
    const usage = params.get('usage');
    const companyId = params.get('company_id');
    let assets = data.assets || [];
    if (type) assets = assets.filter((a: any) => a.type === type);
    if (usage) assets = assets.filter((a: any) => (a.usage || 'personal') === usage);
    if (companyId) assets = assets.filter((a: any) => String(a.company_id || '') === companyId);
    return assets;
  }
  if (route === '/assets' && method === 'POST') {
    const newAsset = {
      id: Date.now(),
      user_id: 1,
      type: parsed.type || 'other',
      name: parsed.name || 'Nouvel actif',
      purchase_price: parsed.purchase_price ?? null,
      notary_fees: parsed.notary_fees ?? null,
      travaux: parsed.travaux ?? null,
      purchase_date: parsed.purchase_date ?? null,
      current_value: parsed.current_value ?? parsed.purchase_price ?? null,
      current_value_date: parsed.current_value_date ?? new Date().toISOString().split('T')[0],
      linked_loan_account_id: parsed.linked_loan_account_id ?? null,
      loan_name: null,
      loan_balance: null,
      notes: parsed.notes ?? null,
      address: parsed.address ?? null,
      citycode: parsed.citycode ?? null,
      latitude: parsed.latitude ?? null,
      longitude: parsed.longitude ?? null,
      surface: parsed.surface ?? null,
      property_type: parsed.property_type ?? null,
      estimated_value: parsed.estimated_value ?? null,
      estimated_price_m2: parsed.estimated_price_m2 ?? null,
      estimation_date: parsed.estimated_value ? new Date().toISOString().split('T')[0] : null,
      property_usage: parsed.property_usage ?? null,
      monthly_rent: parsed.monthly_rent ?? null,
      tenant_name: parsed.tenant_name ?? null,
      kozy_property_id: null,
      costs: parsed.costs || [],
      revenues: parsed.revenues || [],
      monthly_costs: (parsed.costs || []).reduce((s: number, c: any) => s + monthlyAmount(c), 0),
      monthly_revenues: (parsed.revenues || []).reduce((s: number, r: any) => s + monthlyAmount(r), 0),
      pnl: parsed.current_value && parsed.purchase_price ? Number(parsed.current_value) - Number(parsed.purchase_price) : null,
      pnl_percent: parsed.current_value && parsed.purchase_price && Number(parsed.purchase_price) > 0
        ? ((Number(parsed.current_value) - Number(parsed.purchase_price)) / Number(parsed.purchase_price)) * 100
        : null,
      usage: parsed.usage || 'personal',
      company_id: parsed.company_id ?? null,
    };
    data.assets = [...(data.assets || []), newAsset];
    return newAsset;
  }
  if (route.match(/^\/assets\/\d+$/) && method === 'PATCH') {
    const id = parseInt(route.split('/').pop()!);
    const idx = (data.assets || []).findIndex((a: any) => a.id === id);
    if (idx === -1) return { error: 'Asset not found' };
    const updated = { ...(data.assets[idx] || {}), ...parsed };
    updated.monthly_costs = (updated.costs || []).reduce((s: number, c: any) => s + monthlyAmount(c), 0);
    updated.monthly_revenues = (updated.revenues || []).reduce((s: number, r: any) => s + monthlyAmount(r), 0);
    if (updated.current_value != null && updated.purchase_price != null && Number(updated.purchase_price) > 0) {
      updated.pnl = Number(updated.current_value) - Number(updated.purchase_price);
      updated.pnl_percent = (updated.pnl / Number(updated.purchase_price)) * 100;
    }
    data.assets[idx] = updated;
    return updated;
  }
  if (route.match(/^\/assets\/\d+$/) && method === 'DELETE') {
    const id = parseInt(route.split('/').pop()!);
    data.assets = (data.assets || []).filter((a: any) => a.id !== id);
    return { ok: true };
  }

  // Account PATCH (edit)
  if (route.match(/\/bank\/accounts\/\d+$/) && method === 'PATCH') {
    const id = parseInt(route.split('/').pop()!);
    const acc = data.accounts.find((a: any) => a.id === id);
    if (acc) Object.assign(acc, parsed);
    return acc;
  }

  // Account DELETE
  if (route.match(/\/bank\/accounts\/\d+$/) && method === 'DELETE') {
    const id = parseInt(route.split('/').pop()!);
    data.accounts = data.accounts.filter((a: any) => a.id !== id);
    data.transactions = (data.transactions || []).filter((t: any) => t.bank_account_id !== id);
    return { ok: true };
  }

  // Manual account create
  if (route === '/accounts/manual' && method === 'POST') {
    const newAcc = { id: Date.now(), provider: 'manual', name: parsed.name, custom_name: null, bank_name: parsed.provider_name, balance: parsed.balance || 0, hidden: 0, type: parsed.type || 'checking', usage: 'personal', currency: parsed.currency || 'EUR', last_sync: new Date().toISOString(), blockchain_address: null, blockchain_network: null, account_number: null, iban: null, provider_account_id: null, company_id: null };
    data.accounts.push(newAcc);
    return newAcc;
  }

  // Blockchain wallet create
  if (route === '/accounts/blockchain' && method === 'POST') {
    const currency = parsed.network === 'bitcoin' ? 'BTC' : parsed.network === 'ethereum' ? 'ETH' : 'SOL';
    const mockBalance = parsed.network === 'bitcoin' ? 0.847 : parsed.network === 'ethereum' ? 3.21 : 42.5;
    const newAcc = { id: Date.now(), provider: 'blockchain', name: parsed.name || `${currency} Wallet`, custom_name: null, bank_name: null, balance: mockBalance, hidden: 0, type: 'investment', subtype: 'crypto', usage: 'personal', currency, last_sync: new Date().toISOString(), blockchain_address: parsed.address, blockchain_network: parsed.network, account_number: null, iban: null, provider_account_id: null, company_id: null };
    data.accounts.push(newAcc);
    return newAcc;
  }

  // Estimation geocode
  if (route.startsWith('/estimation/geocode')) {
    return [
      { label: '12 Rue de la République 93160 Noisy-le-Grand', citycode: '93051', lat: 48.8485, lon: 2.5521 },
      { label: '5 Avenue Aristide Briand 93160 Noisy-le-Grand', citycode: '93051', lat: 48.8440, lon: 2.5490 },
    ];
  }

  // Estimation price
  if (route.startsWith('/estimation/price')) {
    const params = new URLSearchParams(query);
    const surface = parseFloat(params.get('surface') || '60');
    const priceM2 = 3800 + (Math.abs(Math.round(surface * 10)) * 97) % 1200;
    return {
      estimation: { pricePerM2: priceM2, estimatedValue: Math.round(priceM2 * surface), range: { low: Math.round((priceM2 - 500) * surface), high: Math.round((priceM2 + 500) * surface) }, pricePerM2Range: { low: priceM2 - 500, median: priceM2, high: priceM2 + 500, mean: priceM2 + 50 } },
      comparables: [{ price: 245000, surface: 62, pricePerM2: 3952, date: '2024-06-15', type: 'Appartement', distance: 120 }],
      meta: { totalSales: 1847, sameTypeSales: 1203, comparablesUsed: 50, years: ['2024', '2023', '2022'], propertyType: 'Appartement', surface },
    };
  }

  // Connect URLs — redirect to alert in sandbox
  if (route === '/bank/connect-url' || /^\/bank\/reconnect-(connection-)?url\//.test(route)) return { url: '#sandbox-no-real-connection' };
  if (route === '/coinbase/connect-url') return { url: '#sandbox-no-real-connection' };

  // Export
  if (route === '/export') return { version: 1, exported_at: new Date().toISOString(), sandbox: true, ...data };

  // Sync endpoints — no-op in sandbox
  if (method === 'POST' && route.includes('sync')) return { synced: 0, sandbox: true };
  if (route.includes('/update-balance') && method === 'POST') {
    const id = parseInt(route.split('/')[2]);
    const acc = data.accounts.find((a: any) => a.id === id);
    if (acc) { acc.balance = parsed.balance; acc.last_sync = new Date().toISOString(); }
    return acc;
  }

  return {};
}

const monthlyAmount = (row: any) =>
  Number(row.amount || 0) / ({ quarterly: 3, yearly: 12, annual: 12 }[row.frequency as string] ?? 1);

function buildDashboard(data: any, query = '') {
  const { accounts, assets } = demoTotals(data, new URLSearchParams(query));
  const byType: Record<string, any[]> = { checking: [], savings: [], investment: [], loan: [] };
  for (const a of accounts) {
    const t = a.type || 'checking';
    if (!byType[t]) byType[t] = [];
    const positions = (data.investments || []).filter((i: any) => i.bank_account_id === a.id);
    const gain = positions.length ? Math.round(positions.reduce((s: number, i: any) => s + Number(i.diff || 0), 0)) : null;
    const balance = euroBalance(a);
    byType[t].push({
      id: a.id, name: a.custom_name || a.name, balance, type: t, subtype: a.subtype ?? null, currency: 'EUR', bankName: a.bank_name,
      nativeBalance: a.balance || 0, nativeCurrency: a.currency || 'EUR', gain,
      gainPercent: gain != null && balance !== gain ? Math.round((gain / (balance - gain)) * 1000) / 10 : null,
    });
  }
  const brut = [...byType.checking, ...byType.savings, ...byType.investment].reduce((s, a) => s + a.balance, 0);
  const loans = byType.loan.reduce((s, a) => s + a.balance, 0);
  const patrimoineBrut = assets.reduce((s: number, a: any) => s + (a.current_value || a.purchase_price || 0), 0);
  return {
    financial: { brutBalance: brut, netBalance: brut + loans, accountsByType: byType },
    patrimoine: {
      brutValue: patrimoineBrut, netValue: patrimoineBrut, count: assets.length,
      assets: assets.map((a: any) => ({
        id: a.id, type: a.type, name: a.name, currentValue: a.current_value || 0,
        loanBalance: accounts.find((l: any) => l.id === a.linked_loan_account_id)?.balance ?? 0,
        linkedLoanId: a.linked_loan_account_id ?? null, address: a.address ?? null, propertyUsage: a.property_usage ?? null,
        acquisitionCost: a.purchase_price ?? null, gain: a.pnl ?? null, gainPercent: a.pnl_percent ?? null,
      })),
    },
    totals: { brut: brut + patrimoineBrut, net: brut + loans + patrimoineBrut },
    accountCount: accounts.length, companyCount: (data.companies || []).length,
  };
}

function buildDashboardHistory(data: any, query: string) {
  const params = new URLSearchParams(query);
  const range = (params.get('range') || '6m').toLowerCase();
  const useNet = params.get('net') === '1';

  const daysByRange: Record<string, number> = {
    '1m': 30,
    '3m': 90,
    '6m': 180,
    '1y': 365,
    max: 730,
  };
  const days = daysByRange[range] ?? 180;
  if (params.get('asset_class')) return demoAssetHistory(data, params, days);

  const dashboard = buildDashboard(data, query);
  const targetValue = useNet ? Number(dashboard?.totals?.net || 0) : Number(dashboard?.totals?.brut || 0);

  // Build a smooth, realistic progression toward today's value.
  const startValue = Math.max(1000, targetValue * 0.84);
  const startTs = Date.now() - days * 24 * 60 * 60 * 1000;
  const history: { date: string; value: number }[] = [];

  for (let i = 0; i <= days; i++) {
    const progress = i / Math.max(1, days);
    const trend = startValue + (targetValue - startValue) * progress;
    const wave = Math.sin(i / 9) * targetValue * 0.006;
    const noise = Math.sin(i * 1.7) * targetValue * 0.00125;
    const value = Math.max(0, trend + wave + noise);
    const date = new Date(startTs + i * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    history.push({ date, value: Math.round(value) });
  }

  return {
    history,
    baselineDate: history.length > 0 ? history[0].date : null,
  };
}

function toLoanComputed(account: any, details: any) {
  const remaining = Math.abs(Math.min(Number(account.balance || 0), 0));
  const principal = Number(details?.principal_amount || remaining);
  const repaidCapital = Math.max(0, principal - remaining);
  const repaidPct = principal > 0 ? Math.round((repaidCapital / principal) * 100 * 100) / 100 : null;
  const durationMonths = details?.duration_months != null
    ? Number(details.duration_months)
    : (details?.start_date && details?.end_date)
      ? Math.max(1, (new Date(details.end_date).getFullYear() - new Date(details.start_date).getFullYear()) * 12
        + (new Date(details.end_date).getMonth() - new Date(details.start_date).getMonth()))
      : null;
  const installmentsPaid = details?.installments_paid != null
    ? Number(details.installments_paid)
    : (durationMonths && repaidPct != null ? Math.round(durationMonths * (repaidPct / 100)) : null);
  const installmentsLeft = durationMonths != null
    ? Math.max(0, durationMonths - Number(installmentsPaid || 0))
    : null;
  const monthlyPayment = details?.monthly_payment != null ? Number(details.monthly_payment) : null;
  const rate = details?.interest_rate != null ? Number(details.interest_rate) : null;
  const insurance = Number(details?.insurance_monthly || 0);
  const interestMonthly = monthlyPayment != null && rate != null ? Math.round((remaining * (rate / 100) / 12) * 100) / 100 : null;
  const capitalMonthly = monthlyPayment != null
    ? Math.max(0, Math.round((monthlyPayment - (interestMonthly || 0) - insurance) * 100) / 100)
    : null;

  return {
    loan_id: account.id,
    name: account.custom_name || account.name,
    provider: account.bank_name || null,
    remaining,
    principal_amount: principal,
    monthly_payment: monthlyPayment,
    interest_rate: rate,
    repaid_pct: repaidPct,
    start_date: details?.start_date || null,
    end_date: details?.end_date || null,
    duration_months: durationMonths,
    installments_paid: installmentsPaid,
    installments_paid_stored: details?.installments_paid != null && Number(details.installments_paid) > 0
      ? Number(details.installments_paid)
      : null,
    installments_left: installmentsLeft,
    monthly_breakdown: {
      capital: capitalMonthly,
      interest: interestMonthly,
      insurance,
    },
    usage: account.usage || 'personal',
    company_id: account.company_id || null,
  };
}

function buildLoansPayload(data: any, query = '') {
  const params = new URLSearchParams(query);
  const usage = params.get('usage');
  const companyId = params.get('company_id');

  let accounts = (data.accounts || []).filter((a: any) => a.type === 'loan' && !a.hidden);
  if (usage) accounts = accounts.filter((a: any) => a.usage === usage);
  if (companyId) accounts = accounts.filter((a: any) => String(a.company_id || '') === companyId);

  const byId = new Map((data.loan_details || []).map((d: any) => [Number(d.bank_account_id), d]));
  const loans = accounts.map((acc: any) => toLoanComputed(acc, byId.get(Number(acc.id))));
  const totalOutstanding = loans.reduce((s: number, l: any) => s + Number(l.remaining || 0), 0);
  const monthlyTotal = loans.reduce((s: number, l: any) => s + Number(l.monthly_payment || 0), 0);
  const monthlyCapital = loans.reduce((s: number, l: any) => s + Number(l.monthly_breakdown.capital || 0), 0);
  const monthlyInterest = loans.reduce((s: number, l: any) => s + Number(l.monthly_breakdown.interest || 0), 0);
  const monthlyInsurance = loans.reduce((s: number, l: any) => s + Number(l.monthly_breakdown.insurance || 0), 0);

  const weightedRateRows = loans.filter((l: any) => l.interest_rate != null && l.remaining > 0);
  const weightedRateDen = weightedRateRows.reduce((s: number, l: any) => s + l.remaining, 0);
  const avgRate = weightedRateDen > 0
    ? weightedRateRows.reduce((s: number, l: any) => s + l.remaining * l.interest_rate, 0) / weightedRateDen
    : null;

  const durationRows = loans.filter((l: any) => l.duration_months != null && l.remaining > 0);
  const durationDen = durationRows.reduce((s: number, l: any) => s + l.remaining, 0);
  const avgDuration = durationDen > 0
    ? durationRows.reduce((s: number, l: any) => s + l.remaining * l.duration_months, 0) / durationDen / 12
    : null;

  const distribution = loans.map((l: any) => ({
    loan_id: l.loan_id,
    name: l.name,
    remaining: l.remaining,
    share_pct: totalOutstanding > 0 ? Math.round((l.remaining / totalOutstanding) * 100) : 0,
  })).sort((a: any, b: any) => b.remaining - a.remaining);

  const startYear = new Date().getFullYear();
  const maxEndYear = loans
    .map((l: any) => (l.end_date ? new Date(l.end_date).getFullYear() : null))
    .filter((x: any) => x != null)
    .reduce((m: number, y: number) => Math.max(m, y), startYear + 20);
  const span = Math.max(2, maxEndYear - startYear);
  const timeline = Array.from({ length: span + 1 }, (_, i) => ({
    year: startYear + i,
    remaining: Math.max(0, Math.round(totalOutstanding * (1 - (i / span)))),
  }));

  return {
    date: new Date().toISOString().slice(0, 10),
    total_outstanding: Math.round(totalOutstanding * 100) / 100,
    currency: 'EUR',
    summary: {
      monthly_total: Math.round(monthlyTotal * 100) / 100,
      monthly_breakdown: {
        capital: Math.round(monthlyCapital * 100) / 100,
        interest: Math.round(monthlyInterest * 100) / 100,
        insurance: Math.round(monthlyInsurance * 100) / 100,
      },
      avg_duration_years: avgDuration != null ? Math.round(avgDuration * 10) / 10 : null,
      avg_rate: avgRate != null ? Math.round(avgRate * 100) / 100 : null,
      capacity_available: null,
    },
    distribution,
    timeline,
    loans,
    notifications: data.loan_notifications || [],
  };
}

function buildLoanDetailPayload(data: any, loanId: number) {
  const payload = buildLoansPayload(data, '');
  const loan = payload.loans.find((l: any) => Number(l.loan_id) === Number(loanId));
  if (!loan) return { error: 'Loan not found' };

  const installmentsPaid = Number(loan.installments_paid || 0);
  const installmentsLeft = Number(loan.installments_left || 0);
  const interestMonthly = Number(loan.monthly_breakdown.interest || 0);
  const insuranceMonthly = Number(loan.monthly_breakdown.insurance || 0);
  const repaidCapital = Math.max(0, Number(loan.principal_amount || 0) - Number(loan.remaining || 0));
  const repaidInterest = Math.round(installmentsPaid * interestMonthly * 100) / 100;
  const repaidInsurance = Math.round(installmentsPaid * insuranceMonthly * 100) / 100;
  const remainingToRepay = Math.round((Number(loan.monthly_payment || 0) * installmentsLeft) * 100) / 100;
  const totalInterestInsurance = Math.round((interestMonthly + insuranceMonthly) * (installmentsPaid + installmentsLeft) * 100) / 100;
  const totalCost = Math.round((Number(loan.principal_amount || 0) + totalInterestInsurance) * 100) / 100;

  const startYear = new Date().getFullYear();
  const endYear = loan.end_date ? new Date(loan.end_date).getFullYear() : startYear + 20;
  const span = Math.max(2, endYear - startYear);
  const timeline = Array.from({ length: span + 1 }, (_, i) => ({
    year: startYear + i,
    remaining: Math.max(0, Math.round(Number(loan.remaining || 0) * (1 - (i / span)))),
  }));

  const linked = (data.assets || [])
    .filter((a: any) => Number(a.linked_loan_account_id || 0) === Number(loanId))
    .map((a: any) => ({
      asset_id: a.id,
      name: a.name || a.address || 'Actif',
      usage: a.property_usage || null,
      allocation_pct: 100,
      allocation_amount: Number(a.current_value || a.purchase_price || 0),
      purchase_price: a.purchase_price ?? null,
      current_value: a.current_value ?? null,
      notary_fees: a.notary_fees ?? null,
      travaux: a.travaux ?? null,
      estimated_value: a.estimated_value ?? null,
      estimated_price_m2: a.estimated_price_m2 ?? null,
      address: a.address ?? null,
      surface: a.surface ?? null,
      property_type: a.property_type ?? null,
      purchase_date: a.purchase_date ?? null,
      monthly_rent: a.monthly_rent ?? null,
      pnl: a.pnl ?? null,
      pnl_percent: a.pnl_percent ?? null,
      costs: a.costs || [],
      revenues: a.revenues || [],
      monthly_costs: Number(a.monthly_costs || 0),
      monthly_revenues: Number(a.monthly_revenues || 0),
    }));

  return {
    loan: {
      loan_id: loan.loan_id,
      name: loan.name,
      type_label: 'Prêt amortissable (standard)',
      remaining: loan.remaining,
      monthly_payment: loan.monthly_payment,
      interest_rate: loan.interest_rate,
      repaid_pct: loan.repaid_pct,
      installments_paid: loan.installments_paid,
      installments_paid_stored: loan.installments_paid_stored ?? null,
      installments_left: loan.installments_left,
      start_date: loan.start_date,
      end_date: loan.end_date,
      duration_months: loan.duration_months,
    },
    monthly_breakdown: loan.monthly_breakdown,
    totals: {
      loan_cost: totalCost,
      capital_total: Number(loan.principal_amount || 0),
      interest_insurance_total: totalInterestInsurance,
      interest_total: Math.round(interestMonthly * (installmentsPaid + installmentsLeft) * 100) / 100,
      insurance_total: Math.round(insuranceMonthly * (installmentsPaid + installmentsLeft) * 100) / 100,
      fees_total: 0,
      repaid_total: Math.round((repaidCapital + repaidInterest + repaidInsurance) * 100) / 100,
      repaid_capital: Math.round(repaidCapital * 100) / 100,
      repaid_interest: repaidInterest,
      repaid_insurance: repaidInsurance,
      remaining_total: Number(loan.remaining || 0),
      remaining_to_repay: remainingToRepay,
      remaining_pct: Math.round((100 - Number(loan.repaid_pct || 0)) * 100) / 100,
    },
    timeline,
    linked_assets: linked,
  };
}
