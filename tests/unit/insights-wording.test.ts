import { describe, expect, it } from 'vitest';
import { userPrompt } from '../../backend/src/insights/prompt';
import { buildStatements } from '../../backend/src/insights/statements';
import { TEMPLATES, PLACEHOLDERS } from '../../backend/src/insights/templates';
import type { Figures, Statement } from '../../backend/src/insights/types';
import { isSafeText, parseLines } from '../../backend/src/insights/validate';
import { wordStatements, type AskProvider } from '../../backend/src/insights/wording';
import { ProviderError } from '../../backend/src/assistant/providers';

const spending: Statement = { id: 'spending', direction: 'down', placeholders: ['spending_total', 'spending_change'] };
const good = 'Vous avez dépensé {{spending_total}}, un recul de {{spending_change}}.';
const answering = (text: string): AskProvider => async (_s, _u, answer) => {
  answer.text = text;
  answer.model = 'test-model';
  answer.usage.push({ input: 600, output: 200, total: 800, model: 'test-model' });
};

const metric = (direction: 'up' | 'down' | 'stable') => ({ current: 123456, previous: 100000, change: 23456, percent: 23.5, direction });
const figures: Figures = {
  net_worth: metric('up'), spending: metric('down'), rental: metric('stable'), portfolio: null,
  unusual: [{ transaction_id: 4242, date: '2026-12-08', amount: 4500, category: 'santé', label: 'CLINIQUE DU PARC', usual: 60 }],
  warnings: { stale_accounts: 0, unmatched_bookings: 0 },
};

describe('placeholder validation', () => {
  it('accepts wording that only surrounds the expected placeholders', () => {
    expect(isSafeText(good, spending)).toBe(true);
  });
  it.each([
    ['a stray digit', `${good} Soit 3 fois.`],
    ['a number in words', 'Dépenses de {{spending_total}}, moins {{spending_change}}, près de mille.'],
    ['a currency symbol', 'Dépenses de {{spending_total}} €, moins {{spending_change}}.'],
    ['an unknown placeholder', 'Dépenses de {{spending_total}}, moins {{spending_change}} chez {{merchant}}.'],
    ['a missing placeholder', 'Vos dépenses sont de {{spending_total}}.'],
    ['a repeated placeholder', '{{spending_total}} {{spending_total}} {{spending_change}}'],
    ['the opposite direction', 'Dépenses en hausse : {{spending_total}}, {{spending_change}}.'],
    ['a second line', 'Dépenses : {{spending_total}}\n{{spending_change}}'],
    ['a link', 'Voir https://example.test {{spending_total}} {{spending_change}}'],
  ])('rejects %s', (_name, text) => {
    expect(isSafeText(text, spending)).toBe(false);
  });
  it('rejects the whole answer when a line is missing or unfit', () => {
    expect(parseLines(JSON.stringify({ lines: [{ id: 'spending', text: good }] }), [spending])).toHaveLength(1);
    expect(parseLines('```json\n{"lines":[]}\n```', [spending])).toBeNull();
    expect(parseLines('Voici vos analyses.', [spending])).toBeNull();
  });
  it('holds for every fixed template', () => {
    for (const [id, byDirection] of Object.entries(PLACEHOLDERS)) {
      for (const [direction, placeholders] of Object.entries(byDirection)) {
        const text = TEMPLATES[id as Statement['id']][direction as Statement['direction']]!;
        expect([...text.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1])).toEqual(placeholders);
      }
    }
  });
});

describe('statements and prompt', () => {
  it('gives three to five lines', () => {
    expect(buildStatements(figures).map((s) => s.id)).toEqual(['net_worth', 'spending', 'rental', 'unusual']);
    const empty: Figures = { net_worth: null, spending: null, rental: null, portfolio: null, unusual: [], warnings: figures.warnings };
    expect(buildStatements(empty)).toHaveLength(3);
    expect(buildStatements({ ...figures, portfolio: metric('up') })).toHaveLength(5);
  });
  it('tells the provider no amount, label or name', () => {
    const prompt = userPrompt(buildStatements(figures), ['Camille Testard']);
    expect(prompt).not.toMatch(/\d|CLINIQUE|santé|Testard/);
    expect(prompt).toContain('{{net_worth_change}}');
  });
});

describe('fallback', () => {
  it('keeps the model’s wording, its usage and time', async () => {
    const out = await wordStatements([spending], [], answering(JSON.stringify({ lines: [{ id: 'spending', text: good }] })));
    expect(out).toMatchObject({ source: 'ai', fallback_reason: null, model: 'test-model', usage: { input: 600, output: 200, total: 800 } });
    expect(out.lines[0].text).toBe(good);
    expect(out.duration_ms).toBeGreaterThanOrEqual(0);
  });
  it('falls back to templates on a rejected answer, still counting the tokens', async () => {
    const out = await wordStatements([spending], [], answering('{"lines":[{"id":"spending","text":"Vous avez dépensé 12 euros."}]}'));
    expect(out).toMatchObject({ source: 'template', fallback_reason: 'rejected', usage: { total: 800 } });
    expect(out.lines[0].text).toBe(TEMPLATES.spending.down);
  });
  it('falls back on a provider error or a timeout, without inventing tokens', async () => {
    for (const [error, reason] of [[new ProviderError('rate_limited', 429), 'rate_limited'], [new DOMException('slow', 'TimeoutError'), 'timeout']] as const) {
      const out = await wordStatements([spending], [], async () => { throw error; });
      expect(out).toMatchObject({ source: 'template', fallback_reason: reason, usage: { input: null, output: null, total: null } });
    }
  });
  it('does not call the provider when there is nothing to word', async () => {
    let called = false;
    const out = await wordStatements([{ id: 'spending', direction: 'none', placeholders: [] }], [], async () => { called = true; });
    expect(called).toBe(false);
    expect(out).toMatchObject({ source: 'template', duration_ms: null });
  });
});
