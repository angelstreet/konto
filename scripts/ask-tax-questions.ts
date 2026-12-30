/**
 * Puts the 100 tax questions to a real model, with the assistant's own instructions and tools, and grades the answers.
 *
 *   npm run tax:ask -- --out /tmp/tax-answers            all of them (uses the signed-in Claude Code CLI, no API key)
 *   npm run tax:ask -- --out /tmp/tax-answers --only 3,17 --model claude-haiku-5-5
 *
 * An answer passes when it holds the expected values and names a right article. Values are matched as text, so read the
 * failures, and a sample of the passes: see docs/TAX-CODE.md.
 */
import { spawn } from 'child_process';
import { mkdirSync, writeFileSync } from 'fs';
import { createInterface } from 'readline';
import { fileURLToPath } from 'url';
import { join } from 'path';
import { articleKey } from '../backend/src/tax/taxCode';
import { lawProblems, plain, QUESTIONS, says, type TaxQuestion } from '../tests/tax/questions';

const self = fileURLToPath(import.meta.url);
const root = join(self, '../..');
const args = process.argv.slice(2);
const option = (name: string, fallback = '') => { const i = args.indexOf(`--${name}`); return i < 0 ? fallback : args[i + 1] ?? fallback; };

/** An MCP server over stdin/stdout that offers the assistant's real tools, on an empty in-memory database. */
async function serve() {
  process.env.TURSO_DATABASE_URL = ':memory:';
  process.env.DB_ENCRYPTION_KEY = 'ab'.repeat(32);
  // Stdout carries the protocol, so nothing else may write to it.
  console.log = console.info = console.error;
  await (await import('../backend/src/db')).prepareDatabase();
  const { TOOLS, runTool } = await import('../backend/src/assistant/tools');
  const tools = TOOLS.map(({ name, description, input_schema }) => ({ name, description, inputSchema: input_schema }));
  for await (const line of createInterface({ input: process.stdin })) {
    if (!line.trim()) continue;
    const { id, method, params } = JSON.parse(line);
    if (id === undefined) continue;
    let result: unknown = {};
    if (method === 'initialize') result = { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'konto', version: '1' } };
    if (method === 'tools/list') result = { tools };
    if (method === 'tools/call') {
      const r = await runTool(params.name, params.arguments, { userId: 1, pdfName: null, suggest: () => {} });
      result = { content: [{ type: 'text', text: r.content }], isError: r.isError };
    }
    process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, result })}\n`);
  }
}

interface Answer { id: number; q: string; topic: string; answer: string; calls: string[]; rounds: number; seconds: number; problems: string[]; unseen: string[] }

/** Percentages and amounts in the answer that are in no text the model read: worked out from it, or made up. For a person to check. */
function unseenFigures(q: TaxQuestion, answer: string, read: string): string[] {
  const figures = plain(answer).match(/(?<![\w.-])\d+(\.\d+)?%|(?<![\w.-])\d{3,}(\.\d+)?(?![\w-])/g) ?? [];
  return [...new Set(figures)].filter((f) => !/^(19|20)\d\d$/.test(f) && !says(`${q.q}\n${read}`, f));
}

/** "L. 231-21 à L. 231-24" cites the articles in between too. */
function withRanges(answer: string): string {
  return answer.replace(/(L\. ?\d+-)(\d+) (?:à|to) L\. ?\d+-(\d+)/g, (all, start, from, to) =>
    Number(to) - Number(from) > 20 ? all : Array.from({ length: Math.max(0, Number(to) - Number(from) + 1) }, (_, i) => `${start}${Number(from) + i}`).join(', '));
}

function grade(q: TaxQuestion, answer: string, calls: string[], unseen: string[]): string[] {
  const problems = q.say.filter((v) => !says(answer, v)).map((v) => `missing "${v}"`);
  // The law asked about is not in the copy, so a rate can only come from memory.
  if (q.trap) return [...problems, ...unseen.filter((f) => f.endsWith('%')).map((f) => `gives ${f} from memory`)];
  if (!calls.some((c) => c.includes('tax_'))) problems.push('did not look the rule up');
  const cited = articleKey(withRanges(answer));
  if (!q.articles.some((a) => cited.includes(articleKey(a)))) problems.push(`does not cite ${q.articles.join(' or ')}`);
  return problems;
}

function ask(q: TaxQuestion, model: string, systemPrompt: string): Promise<Answer> {
  const start = Date.now();
  const mcp = { mcpServers: { konto: { command: join(root, 'node_modules/.bin/tsx'), args: [self, '--serve'] } } };
  const child = spawn('claude', ['-p', '--model', model, '--effort', 'medium', '--system-prompt', systemPrompt, '--mcp-config', JSON.stringify(mcp),
    '--strict-mcp-config', '--setting-sources', '', '--settings', '{"disableAllHooks":true}', '--tools', '', '--allowedTools', 'mcp__konto', '--no-session-persistence',
    '--output-format', 'stream-json', '--verbose'], { cwd: '/tmp', stdio: ['pipe', 'pipe', 'pipe'], timeout: 240_000 });
  child.stdin.end(q.q);
  let out = '';
  let err = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { err += d; });
  return new Promise((resolve) => child.on('close', () => {
    const calls: string[] = [];
    let read = '';
    const rounds = new Set<string>();
    let answer = '';
    let failed = '';
    for (const line of out.split('\n')) {
      let e: any;
      try { e = JSON.parse(line); } catch { continue; }
      // What the tools returned.
      if (e.type === 'user' && Array.isArray(e.message.content)) read += JSON.stringify(e.message.content);
      if (e.type === 'assistant') for (const b of e.message.content) if (b.type === 'tool_use') {
        rounds.add(e.message.id);
        calls.push(`${b.name.replace('mcp__konto__', '')} ${JSON.stringify(b.input)}`);
      }
      if (e.type === 'result') { answer = e.result ?? ''; if (e.is_error) failed = answer || e.subtype; }
    }
    if (!answer && !failed) failed = err.slice(0, 200) || 'no answer';
    const unseen = unseenFigures(q, answer, read);
    resolve({ id: q.id, topic: q.topic, q: q.q, answer, calls, rounds: rounds.size, unseen, seconds: Math.round((Date.now() - start) / 1000),
      problems: failed ? [`run failed: ${failed}`] : grade(q, answer, calls, unseen) });
  }));
}

async function main() {
  const out = option('out');
  if (!out) throw new Error('Say where the answers go: --out <folder>');
  mkdirSync(out, { recursive: true });
  const { systemPrompt } = await import('../backend/src/assistant/prompt');
  const only = option('only').split(',').filter(Boolean).map(Number);
  const queue = QUESTIONS.filter((q) => !only.length || only.includes(q.id));
  const total = queue.length;
  // The model answers with today's law, the expected answers were read on an earlier day.
  const today = new Date().toISOString().slice(0, 10);
  for (const q of queue) {
    const changed = lawProblems(q, q.on && q.on > today ? q.on : today, today);
    if (changed.length) console.log(`The law has changed since question ${q.id} was written, so its grade means nothing: ${changed.join('; ')}`);
  }
  const answers: Answer[] = [];
  await Promise.all(Array.from({ length: Number(option('parallel', '8')) }, async () => {
    for (let q = queue.shift(); q; q = queue.shift()) {
      const a = await ask(q, option('model', 'claude-opus-5-6'), systemPrompt());
      answers.push(a);
      writeFileSync(join(out, 'answers.json'), JSON.stringify(answers.sort((x, y) => x.id - y.id), null, 1));
      console.log(`${a.problems.length ? 'FAIL' : 'ok  '} ${a.id} (${a.seconds}s, ${a.calls.length} lookups) ${a.problems.join('; ')}${a.unseen.length ? ` [not in the texts read: ${a.unseen.join(', ')}]` : ''}`);
    }
  }));
  console.log(`${answers.filter((a) => !a.problems.length).length} of ${total} passed`);
}

await (args.includes('--serve') ? serve() : main());
