import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, test } from 'vitest';

const SRC = resolve(import.meta.dirname, '../../frontend/src');
// Emoji, flags, dingbats (✓ ✕), ⚠, ▶ and ₿: each system draws them its own way.
const EMOJI = /[\u{1F000}-\u{1FAFF}\u2139\u20BF\u25A0-\u27BF\u2B00-\u2BFF\uFE0F]/u;

test('the interface uses Lucide icons, never emoji', () => {
  const found = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
    // The demo data copies the API, which still sends an emoji per category; the interface does not show it.
    .filter(file => /\.(tsx?|json|css)$/.test(file) && file !== 'sandbox.ts')
    .flatMap(file => readFileSync(join(SRC, file), 'utf8').split('\n')
      .flatMap((line, i) => (EMOJI.test(line) ? [`${file}:${i + 1} ${line.trim()}`] : [])));
  expect(found).toEqual([]);
});

test('every transaction category has its own icon', () => {
  const names = [...readFileSync(resolve(SRC, '../../backend/src/categorizer.ts'), 'utf8')
    .matchAll(/^ {2}'([^']+)': \{ icon:/gm)].map(m => m[1]).filter(name => name !== 'autre');
  const registry = readFileSync(join(SRC, 'lib/icons.ts'), 'utf8');
  expect(names.length).toBeGreaterThan(20);
  expect(names.filter(name => !registry.includes(`'${name}':`))).toEqual([]);
});
