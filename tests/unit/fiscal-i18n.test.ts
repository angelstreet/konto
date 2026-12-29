import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import en from '../../frontend/src/i18n/en.json';
import fr from '../../frontend/src/i18n/fr.json';
import { ELIGIBILITY_KEYS } from '../../frontend/src/lib/fiscalEligibility';

const api = readFileSync('backend/src/routes/fiscal.ts', 'utf8');
const demo = readFileSync('frontend/src/demo/routes.ts', 'utf8');
const enText = en as Record<string, string>;
const frText = fr as Record<string, string>;

describe('fiscal page translations', () => {
  it.each(Object.entries(ELIGIBILITY_KEYS))('translates %s, matching the API and demo texts', (name, keys) => {
    for (const source of [api, demo]) expect(source).toContain(name);
    for (const key of Object.values(keys)) {
      expect(api).toContain(enText[key]);
      expect(demo).toContain(enText[key]);
      expect(frText[key]).toBeTruthy();
      expect(frText[key]).not.toBe(enText[key]);
    }
  });

  it('covers every aid the API can return', () => {
    const names = [...api.matchAll(/eligibilities\.push\(\{ name: (["'])(.*?)\1/g)].map(m => m[2]);
    expect(names.sort()).toEqual(Object.keys(ELIGIBILITY_KEYS).sort());
  });

  it('translates every import error code', () => {
    const codes = [...api.matchAll(/code: '(\w+)'/g)].map(m => m[1]);
    for (const code of [...codes, 'unreadable_pdf', 'no_text', 'unknown_company']) {
      expect(frText[`fiscal_docs_error_${code}`], code).toBeTruthy();
      expect(enText[`fiscal_docs_error_${code}`], code).toBeTruthy();
    }
  });
});
