import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';

process.env.TURSO_DATABASE_URL = ':memory:';
process.env.DB_ENCRYPTION_KEY = 'ab'.repeat(32);
delete process.env.CLERK_SECRET_KEY;

const KEY = 'sk-test-0123456789-WXYZ';
let db: any;
let app: Hono;
let tools: typeof import('../../backend/src/assistant/tools');
let me = 0;
let other = 0;
let mine = 0;
let theirs = 0;
/** Set to act as an API key or as another signed-in user. */
let caller: { apiKeyUserId?: number; clerkUserId?: string } = {};

type Reply = { status?: number; json?: unknown; sse?: any[] };
let replies: Reply[] = [];
let sent: { url: string; body: any }[] = [];

function sse(events: any[]) {
  return events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('');
}

/** One streamed Claude answer: some text, some tool calls. */
function claude(text: string, calls: { name: string; input: unknown }[] = [], stop = calls.length ? 'tool_use' : 'end_turn'): Reply {
  const blocks = [
    ...(text ? [[{ type: 'text', text: '' }, { type: 'text_delta', text }]] : []),
    ...calls.map((c, i) => [{ type: 'tool_use', id: `toolu_${i}`, name: c.name, input: {} }, { type: 'input_json_delta', partial_json: JSON.stringify(c.input) }]),
  ];
  return { sse: [
    { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-6', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } },
    ...blocks.flatMap(([start, delta], index) => [
      { type: 'content_block_start', index, content_block: start },
      { type: 'content_block_delta', index, delta },
      { type: 'content_block_stop', index },
    ]),
    { type: 'message_delta', delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 5 } },
    { type: 'message_stop' },
  ] };
}

const call = (method: string, path: string, body?: unknown) => app.request(path, {
  method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
});
const ask = async (text: string, extra = {}) => {
  const res = await call('POST', '/api/assistant/chat', { messages: [{ role: 'user', text }], ...extra });
  const raw = await res.text();
  return { status: res.status, events: raw.trim().split('\n').map((l) => JSON.parse(l)) };
};
const connect = async (provider = 'anthropic') => {
  replies = provider === 'anthropic'
    ? [{ json: { data: [{ id: 'claude-opus-5-6', display_name: 'Claude Opus 5.6', type: 'model' }], has_more: false } }]
    : [{ json: { data: [{ id: 'gpt-x', capabilities: { completion_chat: true, function_calling: true } }] } }];
  const res = await call('PUT', '/api/assistant/settings', { provider, api_key: KEY });
  expect(res.status).toBe(200);
  if (provider !== 'anthropic') await call('PUT', '/api/assistant/settings', { model: 'gpt-x' });
  sent = [];
  return res;
};
const assetRow = async (id: number) => (await db.execute({ sql: 'SELECT * FROM assets WHERE id = ?', args: [id] })).rows[0];
const run = (name: string, input: unknown = {}, pdfName: string | null = null) => {
  const suggestions: any[] = [];
  return tools.runTool(name, input, { userId: me, pdfName, suggest: (s) => suggestions.push(s) }).then((r) => ({ ...r, suggestions }));
};

beforeAll(async () => {
  const database = await import('../../backend/src/db');
  db = database.default;
  await database.initDatabase();
  await database.migrateDatabase();
  tools = await import('../../backend/src/assistant/tools');
  const { getUserId } = await import('../../backend/src/shared');
  const routes = (await import('../../backend/src/routes/assistant')).default;
  app = new Hono();
  app.use('*', async (c: any, next) => { Object.assign(c, caller); await next(); });
  app.get('/whoami', async (c) => c.json(await getUserId(c)));
  app.route('', routes);
  me = await (await app.request('/whoami')).json() as number;
  other = Number((await db.execute({ sql: "INSERT INTO users (email, name) VALUES ('other@example.test', 'Other')", args: [] })).lastInsertRowid);
}, 60_000);

beforeEach(async () => {
  caller = {};
  replies = [];
  sent = [];
  vi.stubGlobal('fetch', async (input: any, init: any) => {
    const url = String(input?.url ?? input);
    if (!/anthropic|openai|mistral|openrouter/.test(url)) return new Response('{}', { status: 503 });
    sent.push({ url, body: init?.body ? JSON.parse(init.body) : null });
    const r = replies.shift() ?? { status: 500, json: {} };
    return r.sse
      ? new Response(sse(r.sse), { headers: { 'Content-Type': 'text/event-stream' } })
      : new Response(JSON.stringify(r.json), { status: r.status ?? 200, headers: { 'Content-Type': 'application/json' } });
  });
  for (const t of ['ai_settings', 'transactions', 'fiscal_documents', 'assets', 'bank_accounts', 'companies']) await db.execute(`DELETE FROM ${t}`);
  const add = async (user: number, name: string) => Number((await db.execute({
    sql: "INSERT INTO assets (user_id, type, name, current_value, address, citycode, tenant_name) VALUES (?, 'real_estate', ?, 1000, 'Old street', '00000', 'Secret Tenant')", args: [user, name],
  })).lastInsertRowid);
  mine = await add(me, 'My flat');
  theirs = await add(other, 'Their flat');
});
afterEach(() => vi.unstubAllGlobals());

describe('provider key', () => {
  it('is encrypted at rest and never returned', async () => {
    const saved = await connect();
    const answers = [await saved.text(), await (await call('GET', '/api/assistant/settings')).text()];
    for (const a of answers) {
      expect(a).not.toContain(KEY);
      expect(JSON.parse(a)).toMatchObject({ configured: true, provider: 'anthropic', model: 'claude-opus-5-6', key_hint: 'WXYZ' });
    }
    const row = (await db.execute('SELECT api_key FROM ai_settings')).rows[0];
    expect(row.api_key).not.toContain(KEY);
  });

  it('is not saved when the provider refuses it, and the refusal does not look like a sign-out', async () => {
    replies = [{ status: 401, json: { type: 'error', error: { type: 'authentication_error', message: 'bad' } } }];
    const res = await call('PUT', '/api/assistant/settings', { provider: 'anthropic', api_key: KEY });
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ error: 'invalid_key' });
    expect((await db.execute('SELECT * FROM ai_settings')).rows).toHaveLength(0);
  });

  it('only goes to a known provider', async () => {
    const res = await call('PUT', '/api/assistant/settings', { provider: 'https://evil.test', api_key: KEY });
    expect(res.status).toBe(400);
    expect(sent).toHaveLength(0);
  });

  it('cannot be used or read by an API key caller, or by the shared token', async () => {
    await connect();
    caller = { apiKeyUserId: me };
    for (const [m, p] of [['GET', 'settings'], ['POST', 'chat'], ['POST', 'actions']]) {
      expect((await call(m, `/api/assistant/${p}`, m === 'GET' ? undefined : {})).status).toBe(403);
    }
    caller = {};
    process.env.CLERK_SECRET_KEY = 'x';
    try { expect((await call('GET', '/api/assistant/settings')).status).toBe(403); } finally { delete process.env.CLERK_SECRET_KEY; }
  });
});

describe('tools', () => {
  it('offers no tool that saves, deletes or syncs', () => {
    expect(tools.TOOLS.every((t) => /^(get|list|search|suggest)_/.test(t.name))).toBe(true);
  });

  it('never changes the database, whatever the model sends', async () => {
    const snapshot = async () => JSON.stringify([(await db.execute('SELECT * FROM assets')).rows, (await db.execute('SELECT * FROM companies')).rows]);
    const before = await snapshot();
    for (const t of tools.TOOLS) {
      for (const input of [{}, null, 'x', { asset_id: mine, changes: { current_value: 5 }, type: 'other', fields: { name: 'New' }, company_id: 1, reason: 'r', text: "'; DROP TABLE assets; --" }]) {
        await run(t.name, input, 'a.pdf');
      }
    }
    expect(await snapshot()).toBe(before);
  });

  it("reads only the user's own data, without private identifiers", async () => {
    await db.execute({ sql: "INSERT INTO bank_accounts (user_id, name, type, balance, currency, iban, account_number) VALUES (?, 'Mine', 'checking', 10, 'EUR', 'FR00SECRETIBAN', 'SECRETNUM')", args: [me] });
    await db.execute({ sql: "INSERT INTO bank_accounts (user_id, name, type, balance, currency) VALUES (?, 'Theirs', 'checking', 99, 'EUR')", args: [other] });
    let all = '';
    for (const t of tools.TOOLS.filter((x) => !/^suggest|_tax_|_law|chart_of_accounts/.test(x.name))) {
      const r = await run(t.name);
      expect(r.isError, `${t.name}: ${r.content}`).toBe(false);
      all += r.content;
    }
    expect(all).toContain('Mine');
    expect(all).not.toMatch(/Their|SECRET|Secret Tenant/);
  });

  it('looks up labour, housing and accounting law', async () => {
    const deposit = JSON.parse((await run('search_law', { topic: 'housing', query: 'dépôt de garantie' })).content);
    expect(deposit.guide.flatMap((g: any) => g.read_first)).toContainEqual(expect.objectContaining({ text: 'loi-89-462', num: '22' }));
    expect(JSON.parse((await run('get_law_article', { text: 'loi-89-462', article: '22' })).content)).toMatchObject({ in_force: true });
    expect(JSON.parse((await run('search_law', { topic: 'labour', query: 'délai de congé', country: 'ch' })).content).guide.length).toBeGreaterThan(0);
    expect(JSON.parse((await run('search_chart_of_accounts', { query: '615' })).content).accounts.map((a: any) => a.account)).toContain('615');
    expect(await run('search_law', { topic: 'family', query: 'mariage' })).toMatchObject({ isError: true });
    expect(await run('get_law_article', { text: 'loi-89-462', article: '9999' })).toMatchObject({ isError: true });
    expect(await run('get_law_article', { text: '../../.env', article: '1' })).toMatchObject({ isError: true });
  });

  it('answers tax questions from the law, untouched by the filter for private data', async () => {
    await db.execute({ sql: "UPDATE assets SET tenant_name = 'Impôt Taux' WHERE id = ?", args: [mine] });
    const article = JSON.parse((await run('get_tax_article', { article: '219' })).content);
    expect(article).toMatchObject({ article: '219', in_force: true });
    expect(article.text).toMatch(/imp[ôo]t/i);
    expect(article.text).not.toContain('[hidden]');
    expect(JSON.parse((await run('search_tax_code', { query: 'dividendes' })).content).results.length).toBeGreaterThan(0);
    const limits = JSON.parse((await run('get_tax_article', { article: 'L. 233-9', date: '2027-01-01' })).content);
    expect(limits).toMatchObject({ in_force: true, on: '2027-01-01', text: expect.stringContaining('37 500') });
    expect(await run('search_tax_code', { query: 'TVA', date: '2027' })).toMatchObject({ isError: true });
    expect(await run('get_tax_article', { article: '99999' })).toMatchObject({ isError: true });
    // The test network answers 503 here.
    expect(await run('search_tax_guidance', { query: 'dividendes' })).toMatchObject({ isError: true, content: expect.stringContaining('did not answer') });
  });

  it('leaves out documents that came from Google Drive', async () => {
    const company = Number((await db.execute({ sql: "INSERT INTO companies (user_id, name) VALUES (?, 'ACME')", args: [me] })).lastInsertRowid);
    for (const source of ['upload', 'drive']) {
      await db.execute({ sql: "INSERT INTO fiscal_documents (user_id, company_id, fiscal_year, doc_type, source, filename, extracted) VALUES (?, ?, 2025, ?, ?, ?, '{}')", args: [me, company, source, source, `${source}.pdf`] });
    }
    const { content } = await run('list_companies');
    expect(content).toContain('upload.pdf');
    expect(content).not.toContain('drive.pdf');
  });

  it('totals transactions by currency over every match, not just the rows returned', async () => {
    for (const [name, currency] of [['A', 'EUR'], ['B', 'CHF']]) {
      const account = Number((await db.execute({ sql: "INSERT INTO bank_accounts (user_id, name, type, balance, currency) VALUES (?, ?, 'checking', 0, ?)", args: [me, name, currency] })).lastInsertRowid);
      for (let i = 0; i < 3; i++) await db.execute({ sql: "INSERT INTO transactions (bank_account_id, date, amount, label) VALUES (?, ?, -10, 'SHOP')", args: [account, `2026-03-${29 + i}`] });
    }
    const r = JSON.parse((await run('search_transactions', { text: 'SHOP', to: '2026-03-31', limit: 1 })).content);
    expect(r.matches).toBe(6);
    expect(r.transactions).toHaveLength(1);
    expect(r.totals_by_currency.EUR.out).toBe(-30);
    expect(r.totals_by_currency.CHF.out).toBe(-30);
  });

  it("refuses another user's asset, unknown fields and bad values", async () => {
    for (const input of [
      { asset_id: theirs, changes: { current_value: 1 } },
      { asset_id: mine, changes: { user_id: 2 } },
      { asset_id: mine, changes: { linked_loan_account_id: 2 } },
      { asset_id: mine, changes: { constructor: 'x' } },
      { asset_id: mine, changes: { current_value: -1 } },
      { asset_id: mine, changes: { current_value: '12' } },
      { asset_id: mine, changes: { purchase_date: '2026-02-31' } },
      { asset_id: mine, changes: {} },
    ]) {
      const r = await run('suggest_asset_update', input);
      expect(r.isError, JSON.stringify(input)).toBe(true);
      expect(r.suggestions).toHaveLength(0);
    }
  });

  it('hides account numbers and saved tenant names inside labels and notes, but not amounts or dates', async () => {
    const account = Number((await db.execute({ sql: "INSERT INTO bank_accounts (user_id, name, type, balance, currency) VALUES (?, 'A', 'checking', 1234567890, 'EUR')", args: [me] })).lastInsertRowid);
    const labels = ['VIR TENANT SECRET LOYER', 'VIR FR76 1234 5678 9012 3456 7890 123 X', 'PRLV DE89370400440532013000', 'COMPTE 00012345678', 'CARREFOUR PARIS 12'];
    for (const label of labels) await db.execute({ sql: "INSERT INTO transactions (bank_account_id, date, amount, label) VALUES (?, '2026-03-30', -10, ?)", args: [account, label] });
    const { content } = await run('search_transactions');
    expect(content).not.toMatch(/TENANT|SECRET|7890|370400|12345678/);
    expect(content).toContain('CARREFOUR PARIS 12');
    expect(content).toContain('2026-03-30');
    expect((await run('list_accounts')).content).toContain('1234567890');
  });

  it('refuses to fill a form with a hidden value', async () => {
    const r = await run('suggest_asset_update', { asset_id: mine, changes: { notes: 'Rent from [hidden]' } });
    expect(r.isError).toBe(true);
    expect(r.suggestions).toHaveLength(0);
  });

  it('files a PDF only when one is attached', async () => {
    const company = Number((await db.execute({ sql: "INSERT INTO companies (user_id, name) VALUES (?, 'ACME')", args: [me] })).lastInsertRowid);
    expect((await run('suggest_document_filing', { company_id: company })).isError).toBe(true);
    expect((await run('suggest_document_filing', { company_id: company }, 'a.pdf')).suggestions[0]).toMatchObject({ company_name: 'ACME', filename: 'a.pdf' });
  });
});

describe('confirmed changes', () => {
  const update = (body: object) => call('POST', '/api/assistant/actions', { kind: 'asset_update', asset_id: mine, ...body });

  it('saves what the user confirmed', async () => {
    await db.execute({ sql: 'UPDATE assets SET estimated_value = 9 WHERE id = ?', args: [mine] });
    const res = await update({ changes: { current_value: 2000, address: 'New street' }, before: { current_value: 1000, address: 'Old street' } });
    expect(res.status).toBe(200);
    expect(await assetRow(mine)).toMatchObject({ current_value: 2000, address: 'New street', citycode: null, estimated_value: null, name: 'My flat', tenant_name: 'Secret Tenant' });
    expect((await assetRow(mine)).current_value_date).toMatch(/^\d{4}-\d\d-\d\d$/);
  });

  it('refuses a stale form, a missing previous value, and an asset of someone else', async () => {
    expect((await update({ changes: { current_value: 2000 }, before: { current_value: 1 } })).status).toBe(409);
    expect((await update({ changes: { current_value: 2000 } })).status).toBe(400);
    expect((await update({ asset_id: theirs, changes: { current_value: 2000 }, before: { current_value: 1000 } })).status).toBe(404);
    expect((await update({ changes: { user_id: other }, before: { user_id: me } })).status).toBe(400);
    expect((await assetRow(mine)).current_value).toBe(1000);
    expect((await assetRow(theirs)).current_value).toBe(1000);
  });

  it('creates an asset for the signed-in user', async () => {
    const res = await call('POST', '/api/assistant/actions', { kind: 'asset_create', asset_type: 'vehicle', changes: { name: 'Car', current_value: 500 } });
    const { asset_id } = await res.json() as any;
    expect(await assetRow(asset_id)).toMatchObject({ user_id: me, type: 'vehicle', name: 'Car', current_value: 500 });
    expect((await call('POST', '/api/assistant/actions', { kind: 'asset_create', asset_type: 'vehicle', changes: { name: 'Car', surface: 5 } })).status).toBe(400);
    expect((await call('POST', '/api/assistant/actions', { kind: 'asset_delete', asset_id: mine })).status).toBe(400);
  });
});

describe('conversation', () => {
  it('runs the tools Claude asks for and sends the results back', async () => {
    await connect();
    replies = [claude('Looking.', [{ name: 'list_assets', input: {} }, { name: 'suggest_asset_update', input: { asset_id: mine, changes: { current_value: 1500 }, reason: 'You said so' } }]), claude('Please review.')];
    const { events } = await ask('My flat is worth 1500');
    expect(events.map((e) => e.type).filter((t) => t !== 'text')).toEqual(['tool', 'tool', 'suggestion', 'done']);
    expect(events.find((e) => e.type === 'suggestion').suggestion).toMatchObject({ asset_id: mine, changes: { current_value: 1500 }, before: { current_value: 1000 } });
    const second = sent[1].body.messages;
    expect(second[1].role).toBe('assistant');
    expect(second[2].content.map((b: any) => [b.type, b.tool_use_id])).toEqual([['tool_result', 'toolu_0'], ['tool_result', 'toolu_1']]);
    expect((await assetRow(mine)).current_value).toBe(1000);
  });

  it('lists the effort levels of each model, saves the choice and uses it', async () => {
    await connect();
    const yes = { supported: true };
    const no = { supported: false };
    replies = [{ json: { data: [
      { id: 'claude-a', display_name: 'A', type: 'model', capabilities: { effort: { supported: true, low: yes, medium: yes, high: yes, xhigh: null, max: yes } } },
      { id: 'claude-b', display_name: 'B', type: 'model', capabilities: { effort: { supported: false, low: no, medium: no, high: no, xhigh: no, max: no } } },
      { id: 'claude-c', display_name: 'C', type: 'model', capabilities: null },
    ], has_more: false } }];
    const { models } = await (await call('GET', '/api/assistant/models')).json() as any;
    expect(models.map((m: any) => m.efforts)).toEqual([['low', 'medium', 'high', 'max'], undefined, undefined]);

    const effortSent = async () => {
      sent = [];
      replies = [claude('ok')];
      await ask('hi');
      return sent[0].body;
    };
    const choose = (body: unknown) => call('PUT', '/api/assistant/settings', body);
    expect((await effortSent()).output_config).toEqual({ effort: 'medium' });
    expect(await (await choose({ model: 'claude-opus-5-6', effort: 'max' })).json()).toMatchObject({ model: 'claude-opus-5-6', effort: 'max' });
    expect(await effortSent()).toMatchObject({ output_config: { effort: 'max' }, max_tokens: 64_000 });
    expect((await choose({ model: 'claude-opus-5-6', effort: 'huge' })).status).toBe(400);
    // Another model may not have that level.
    expect(await (await choose({ model: 'claude-haiku-4-5' })).json()).toMatchObject({ effort: null });
    expect((await effortSent()).output_config).toBeUndefined();
    // A page still showing the previous model.
    expect((await choose({ model: 'claude-opus-5-6', effort: 'max' })).status).toBe(409);
    await choose({ model: 'claude-haiku-4-5', effort: 'low' });
    expect(await (await choose({ model: 'claude-haiku-4-5', effort: null })).json()).toMatchObject({ effort: null });
  });

  it('does not run a tool call that was cut short', async () => {
    await connect();
    replies = [claude('', [{ name: 'suggest_asset_update', input: { asset_id: mine, changes: { current_value: 1 } } }], 'max_tokens')];
    expect((await ask('x')).events).toEqual([{ type: 'error', error: 'answer_too_long' }]);
  });

  it('stops a model that never stops calling tools', async () => {
    await connect();
    replies = Array.from({ length: 50 }, () => claude('', [{ name: 'list_loans', input: {} }]));
    const { events } = await ask('x');
    expect(events[events.length - 1]).toEqual({ type: 'error', error: 'too_long' });
    expect(sent.length).toBeLessThanOrEqual(10);
  });

  it('puts the PDF on the first message for Claude and refuses other files', async () => {
    await connect();
    replies = [claude('Read.')];
    const data = Buffer.from('%PDF-1.4 test').toString('base64');
    await ask('Read this', { pdf: { name: 'a.pdf', data } });
    expect(sent[0].body.messages[0].content[0]).toMatchObject({ type: 'document', source: { media_type: 'application/pdf', data } });
    const bad = await call('POST', '/api/assistant/chat', { messages: [{ role: 'user', text: 'x' }], pdf: { name: 'a.pdf', data: 'aGVsbG8=' } });
    expect(bad.status).toBe(400);
  });

  it('keeps the PDF on the message it came with', async () => {
    await connect();
    replies = [claude('Read.')];
    const pdf = { name: 'b.pdf', data: Buffer.from('%PDF-1.4 b').toString('base64') };
    await (await call('POST', '/api/assistant/chat', { messages: [{ role: 'user', text: 'one' }, { role: 'assistant', text: 'ok' }, { role: 'user', text: 'two', pdf: true }], pdf })).text();
    expect(sent[0].body.messages[0].content).toBe('one');
    expect(sent[0].body.messages[2].content[0].type).toBe('document');
  });

  it('drops what a declined model asked for once a fallback model takes over', async () => {
    await connect();
    const first = claude('', [{ name: 'list_loans', input: {} }, { name: 'list_assets', input: {} }]);
    const start = first.sse!.findIndex((e) => e.type === 'content_block_start' && e.index === 1);
    for (const e of first.sse!.slice(start)) if ('index' in e) e.index = 2;
    const handover = { type: 'fallback', from: { model: 'claude-opus-5-6' }, to: { model: 'claude-opus-5-5' } };
    first.sse!.splice(start, 0, { type: 'content_block_start', index: 1, content_block: handover }, { type: 'content_block_stop', index: 1 });
    replies = [first, claude('Done.')];
    const { events } = await ask('x');
    expect(events.filter((e) => e.type === 'tool')).toEqual([{ type: 'tool', name: 'list_assets' }]);
    const [, assistant, results] = sent[1].body.messages;
    expect(assistant.content.map((b: any) => b.type)).toEqual(['fallback', 'tool_use']);
    expect(results.content).toHaveLength(1);
  });

  it('reads an answer sent as a list of chunks', async () => {
    await connect('mistral');
    replies = [{ json: { choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: [{ type: 'thinking', thinking: [] }, { type: 'text', text: 'Hello' }] } }] } }];
    expect((await ask('x')).events).toEqual([{ type: 'text', text: 'Hello' }, { type: 'done' }]);
  });

  it('works with an OpenAI-style provider, and survives malformed arguments', async () => {
    await connect('openai');
    const toolCall = (id: string, name: string, args: string) => ({ id, type: 'function', function: { name, arguments: args } });
    replies = [
      { json: { choices: [{ finish_reason: 'tool_calls', message: { role: 'assistant', content: null, tool_calls: [toolCall('1', 'list_assets', '{}'), toolCall('2', 'list_loans', '{oops')] } }] } },
      { json: { choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'Done.' } }] } },
    ];
    const { events } = await ask('x');
    expect(events[events.length - 1]).toEqual({ type: 'done' });
    const results = sent[1].body.messages.filter((m: any) => m.role === 'tool');
    expect(results[0].content).toContain('My flat');
    expect(results[1].content).toMatch(/not valid JSON/);
  });

  it("reports provider problems by code, without the provider's text", async () => {
    await connect('openai');
    replies = [{ status: 401, json: { error: { message: `Incorrect API key provided: ${KEY}` } } }];
    const { events } = await ask('x');
    expect(events).toEqual([{ type: 'error', error: 'invalid_key' }]);
  });
});
