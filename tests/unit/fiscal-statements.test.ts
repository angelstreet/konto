import { describe, it, expect } from 'vitest';
import { joinStatements } from '../../frontend/src/lib/fiscalStatements';

const pair = (current: number) => ({ current, previous: 0 });
const statement = (keyFigures: Record<string, { current: number; previous: number }> | null, accounts: unknown[] = [], ok = true, forms: string[] = []) =>
  ({ accounts, keyFigures, tax: { forms }, checks: keyFigures ? [{ name: 'check', ok }] : [] });

describe('joinStatements', () => {
  it('joins a balance sheet and an income statement', () => {
    const joined = joinStatements([statement({ totalBilan: pair(100) }), statement({ chiffreAffaires: pair(50), resultatNet: pair(5) }, [], false)])!;
    expect(joined.keyFigures).toEqual({ totalBilan: pair(100), chiffreAffaires: pair(50), resultatNet: pair(5) });
    expect(joined.checks.map(c => c.ok)).toEqual([true, false]);
  });

  it('prefers the copy whose totals add up', () => {
    const joined = joinStatements([statement({ totalBilan: pair(99) }, [{}], false), statement({ totalBilan: pair(100) }, [{}])])!;
    expect(joined.keyFigures).toEqual({ totalBilan: pair(100) });
  });

  it('uses a tax return only for what is missing', () => {
    const taxReturn = statement({ totalBilan: pair(1), resultatNet: pair(5) }, [], true, ['2065']);
    const joined = joinStatements([statement({ totalBilan: pair(100) }, [], false)], [taxReturn])!;
    expect(joined.keyFigures).toEqual({ totalBilan: pair(100), resultatNet: pair(5) });
    expect(joined.tax).toEqual({ forms: ['2065'] });
    expect(joinStatements([], [taxReturn])!.keyFigures).toEqual(taxReturn.keyFigures);
  });

  it('keeps the detailed accounts when a second copy brings nothing new', () => {
    const joined = joinStatements([statement({ totalBilan: pair(99) }, [], false), statement({ totalBilan: pair(100) }, [{}])])!;
    expect(joined.keyFigures).toEqual({ totalBilan: pair(100) });
    expect(joined.checks).toEqual([{ name: 'check', ok: true }]);
  });

  it('has no figures when no file has any', () => {
    expect(joinStatements([statement(null)])!.keyFigures).toBeNull();
    expect(joinStatements([])).toBeNull();
  });
});
