import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';

process.env.TURSO_DATABASE_URL = ':memory:';
process.env.DB_ENCRYPTION_KEY = 'cd'.repeat(32);
delete process.env.CLERK_SECRET_KEY;

const KEY = 'sk-test-0123456789-WXYZ';
const MONTH = new Date().toISOString().slice(0, 7);
let db: any;
let app: Hono;
let me = 0;
let other = 0;
let theirs = 0;
let mine = 0;
let caller: { apiKeyUserId?: number } = {};
let sent: { url: string; body: any }[] = [];
let reply: (body: any) => Response;

const call = (method: string, path: string, body?: unknown) => app.request(path, {
  method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
});
const insert = async (sql: string, args: unknown[]) => Number((await db.execute({ sql, args })).lastInsertRowid);
const connect = async () => {
  const { encrypt } = await import('../../backend/src/crypto');
  await db.execute({
    sql: "INSERT OR REPLACE INTO ai_settings (user_id, provider, model, api_key, key_hint) VALUES (?, 'mistral', 'test-small', ?, 'WXYZ')",
    args: [me, encrypt(KEY)],
  });
};

beforeAll(async () => {
  const database = await import('../../backend/src/db');
  db = database.default;
  await database.initDatabase();
  await database.migrateDatabase();
  const { getUserId } = await import('../../backend/src/shared');
  const routes = (await import('../../backend/src/routes/insights')).default;
  app = new Hono();
  app.use('*', async (c: any, next) => { Object.assign(c, caller); await next(); });
  app.get('/whoami', async (c) => c.json(await getUserId(c)));
  app.route('', routes);
  me = await (await app.request('/whoami')).json() as number;
  other = await insert("INSERT INTO users (email, name) VALUES ('other@example.test', 'Other')", []);
  for (const [user, set] of [[me, (id: number) => { mine = id; }], [other, (id: number) => { theirs = id; }]] as const) {
    const account = await insert("INSERT INTO bank_accounts (user_id, name, type, usage) VALUES (?, 'Compte Test', 'checking', 'personal')", [user]);
    set(await insert("INSERT INTO transactions (bank_account_id, date, amount, label) VALUES (?, ?, -42, 'CARTE BOUTIQUE TEST')", [account, `${MONTH}-01`]));
  }
}, 60_000);

beforeEach(async () => {
  caller = {};
  sent = [];
  await db.execute('DELETE FROM ai_settings');
  await db.execute('DELETE FROM ai_insights');
  reply = () => Response.json({
    model: 'test-small-1',
    choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ lines: [{ id: 'spending', text: 'Dépenses : {{spending_total}}, plus {{spending_change}}.' }] }) } }],
    usage: { prompt_tokens: 612, completion_tokens: 200, total_tokens: 812 },
  });
  vi.stubGlobal('fetch', async (input: any, init: any) => {
    const url = String(input?.url ?? input);
    // Exchange rates are not what is under test.
    if (!url.startsWith('https://api.mistral.ai/')) return new Response('', { status: 503 });
    sent.push({ url, body: JSON.parse(init.body) });
    return reply(sent.at(-1)!.body);
  });
});
afterEach(() => vi.unstubAllGlobals());

const generate = (body: unknown = { scope: 'all', month: MONTH }) => call('POST', '/api/insights', body);
const list = async () => (await (await call('GET', `/api/insights?scope=all&month=${MONTH}`)).json() as any).generations;

describe('without a linked key', () => {
  it('says so, calls no provider and stores nothing', async () => {
    const res = await generate();
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'not_configured' });
    expect(sent).toEqual([]);
    expect(await list()).toEqual([]);
  });
});

describe('generating', () => {
  it('runs only when asked, and stores time, tokens and model', async () => {
    await connect();
    await list();
    expect(sent).toEqual([]);
    const res = await generate();
    const { generation } = await res.json() as any;
    expect(sent).toHaveLength(1);
    expect(sent[0].body.tools).toBeUndefined();
    expect(JSON.stringify(sent[0].body.messages)).not.toMatch(/BOUTIQUE|Compte Test|42/);
    expect(generation).toMatchObject({ source: 'ai', provider: 'mistral', model: 'test-small-1', usage: { input: 612, output: 200, total: 812 } });
    expect(generation.lines.length).toBeGreaterThanOrEqual(3);
    expect(await list()).toEqual([expect.objectContaining({ id: generation.id, created_at: generation.created_at, usage: generation.usage })]);
  });

  it('keeps the key out of the answer when the provider fails', async () => {
    await connect();
    reply = () => new Response(`invalid key ${KEY}`, { status: 401 });
    const text = await (await generate()).text();
    expect(text).not.toContain(KEY);
    expect(JSON.parse(text).generation).toMatchObject({ source: 'template', fallback_reason: 'invalid_key', usage: { total: null } });
  });

  it('covers one company over a whole year, against the year before', async () => {
    await connect();
    const company = await insert("INSERT INTO companies (user_id, name) VALUES (?, 'Societe Test')", [me]);
    const account = await insert("INSERT INTO bank_accounts (user_id, company_id, name, type, usage) VALUES (?, ?, 'Compte Pro', 'checking', 'professional')", [me, company]);
    const year = Number(MONTH.slice(0, 4));
    for (const [date, amount] of [[`${year}-01-01`, -300], [`${year - 1}-01-01`, -200]]) {
      await insert("INSERT INTO transactions (bank_account_id, date, amount, label) VALUES (?, ?, ?, 'CARTE FOURNITURE')", [account, date, amount]);
    }
    const { generation } = await (await generate({ scope: company, month: String(year) })).json() as any;
    expect(generation).toMatchObject({ scope: company, month: String(year), figures: { spending: { current: 300, previous: 200 } } });
    const stored = await (await call('GET', `/api/insights?scope=${company}&month=${year}`)).json() as any;
    expect(stored.generations).toEqual([expect.objectContaining({ id: generation.id, scope: company })]);
    expect(await list()).toEqual([]);
  });

  it('refuses a company of another user', async () => {
    await connect();
    const company = await insert("INSERT INTO companies (user_id, name) VALUES (?, 'Autre Societe')", [other]);
    expect((await generate({ scope: company, month: MONTH })).status).toBe(404);
    expect(sent).toEqual([]);
  });

  it('refuses bad input and API keys', async () => {
    await connect();
    for (const body of [{ scope: 'x', month: MONTH }, { scope: 'holding', month: MONTH }, { scope: 0, month: MONTH }, { scope: 'all', month: '2999' }, { scope: 'all', month: '2999-01' }, {}]) expect((await generate(body)).status).toBe(400);
    caller = { apiKeyUserId: me };
    expect((await generate()).status).toBe(403);
    expect(sent).toEqual([]);
  });

  it('shows a user nothing of another’s', async () => {
    await connect();
    await generate();
    await db.execute({ sql: 'UPDATE ai_insights SET user_id = ?', args: [other] });
    expect(await list()).toEqual([]);
  });
});

describe('dismissing a flag', () => {
  it('is stored for the owner of the transaction only', async () => {
    const dismiss = (transaction_id: unknown) => call('POST', '/api/insights/dismissals', { transaction_id });
    expect((await dismiss(theirs)).status).toBe(404);
    expect((await dismiss('1 OR 1=1')).status).toBe(400);
    expect((await dismiss(mine)).status).toBe(200);
    const rows = (await db.execute('SELECT user_id, transaction_id FROM ai_insight_dismissals')).rows;
    expect(rows.map((r: any) => [r.user_id, r.transaction_id])).toEqual([[me, mine]]);
  });
});
