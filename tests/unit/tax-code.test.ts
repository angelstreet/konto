import { readFileSync } from 'fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getTaxArticle, matchTopics, searchTaxCode } from '../../backend/src/tax/taxCode';
import { getGuidance, searchGuidance } from '../../backend/src/tax/guidance';
import { TAX_TOPICS } from '../../backend/src/tax/topics';
import { parseArticle, plainText } from '../../scripts/update-tax-code';

afterEach(() => vi.unstubAllGlobals());

describe('tax code copy', () => {
  it('has every article the topic guide points to, in force', () => {
    for (const on of ['2026-12-31', '2027-01-01']) {
      const missing = TAX_TOPICS.filter((t) => t.id !== 'vat').flatMap((t) => t.articles).filter((a) => !getTaxArticle(a.num, { on })?.in_force);
      expect(missing).toEqual([]);
    }
  });

  it('follows VAT from the CGI to the CIBS on 1 January 2027', () => {
    const guide = (on: string) => searchTaxCode('TVA', { on }).guide[0].read_first.map((a) => a.num);
    expect(guide('2026-12-31')).toEqual(['256', '261 D', '278', '278-0 bis', '279', '293 B']);
    expect(guide('2027-01-01')).toEqual(['L. 211-4', 'L. 213-151', 'L. 231-21', 'L. 231-22', 'L. 233-3', 'L. 233-9', 'L. 233-10', 'L. 233-12']);
    expect(getTaxArticle('293 B', { on: '2027-01-01' })).toMatchObject({ in_force: false, ended: expect.stringContaining('2027-01-01') });
    expect(getTaxArticle('278-0 bis', { on: '2026-12-31' })).not.toHaveProperty('partly_repealed');
    expect(getTaxArticle('278-0 bis', { on: '2027-01-01' })).toHaveProperty('partly_repealed', expect.stringContaining('a à g du 2° du A'));
    expect(getTaxArticle('256 C', { on: '2027-01-01' })).toHaveProperty('partly_repealed');
    expect(getTaxArticle('290', { on: '2027-01-01' })).not.toHaveProperty('partly_repealed');
    expect(getTaxArticle('298 quinquies', { on: '2026-12-31' })).not.toHaveProperty('partly_repealed');
    expect(searchTaxCode('TVA', { on: '2026-12-31' }).guide[0]).not.toHaveProperty('before');
    expect(searchTaxCode('TVA', { on: '2027-01-01' }).guide[0].before?.map((a) => a.num)).toContain('293 B');
    expect(getTaxArticle('L. 233-9', { on: '2027-01-01' })).toMatchObject({ code: 'CIBS', in_force: true });
    expect(searchTaxCode('TVA', { on: '2027-01-01' }).results.map((r) => r.code)).toContain('CIBS');
  });

  it('warns when the copy is old, and never shows the placeholder date', () => {
    expect(searchTaxCode('TVA', { on: '2100-01-01' })).toHaveProperty('warning');
    const asOf = searchTaxCode('TVA').updated;
    expect(searchTaxCode('TVA', { on: asOf, now: '2100-01-01' }).warning).toContain('days old');
    expect(getTaxArticle('219', { on: asOf, now: asOf })).not.toHaveProperty('warning');
    expect(getTaxArticle('219', { on: '2020-01-01', now: asOf })).toHaveProperty('warning', expect.stringContaining('may be missing'));
    expect(JSON.stringify(getTaxArticle('1647', { on: '2026-12-31' }))).not.toContain('2222-02-22');
    const undated = readFileSync('backend/data/tax-code-fr/articles.jsonl', 'utf8').split('\n').filter((l) => l.includes('"start":"2222-02-22"'));
    for (const l of undated) expect(getTaxArticle(JSON.parse(l).num, { on: '2026-12-31' })?.from).not.toBe('2222-02-22');
  });

  it('sends the question on the company tax rate to article 219', () => {
    const found = searchTaxCode("taux de l'impôt sur les sociétés");
    expect(found.guide.flatMap((g) => g.read_first.map((a) => a.num))).toContain('219');
  });

  it('finds an article by its words, with or without accents and plurals', () => {
    const nums = (q: string) => searchTaxCode(q).results.map((r) => r.article);
    expect(nums('exonération plus-values résidence principale')).toContain('150 U');
    expect(nums('exoneration plus-value residences principales')).toEqual(nums('exonération plus-values résidence principale'));
    expect(nums('zzzz')).toEqual([]);
  });

  it('reads an article however its number is written', () => {
    const id = getTaxArticle('150-0 A')?.link;
    expect(id).toBeTruthy();
    for (const n of ['article 150-0 A', 'Art. 150-0 a', '150-0A']) expect(getTaxArticle(n)?.link).toBe(id);
    expect(getTaxArticle('150 A')?.link).not.toBe(id);
    expect(getTaxArticle('99999')).toBeNull();
  });

  it('cuts a long article into parts that make up the whole', () => {
    const first = getTaxArticle('39')!;
    expect(first.parts).toBeGreaterThan(1);
    expect(getTaxArticle('39', { part: 2 })!.text).not.toBe(first.text);
    expect(getTaxArticle('39', { part: 999 })!.part).toBe(first.parts);
  });

  it('matches a topic on whole words', () => {
    expect(matchTopics('Quel régime en LMNP ?').map((t) => t.id)).toEqual(['furnished_rental']);
    for (const q of ['impôt sur la fortune immobilière barème', 'cession de parts sociales', 'acompte prélèvement']) expect(matchTopics(q)).toEqual([]);
  });
});

describe('official file', () => {
  const xml = (etat: string, end: string) => `<ARTICLE><ID>LEGIARTI000000000001</ID><NUM>1 A</NUM><ETAT>${etat}</ETAT>
    <DATE_DEBUT>2020-01-01</DATE_DEBUT><DATE_FIN>${end}</DATE_FIN><CONTEXTE><TEXTE cid="LEGITEXT000006069577"><TM><TITRE_TM debut="1950-01-01" fin="2011-01-01" id="a">Old</TITRE_TM>
    <TITRE_TM debut="2011-01-01" fin="2999-01-01" id="b">New</TITRE_TM><TITRE_TM debut="1990-01-01" fin="2222-02-22" id="d">Overlap</TITRE_TM>
    <TITRE_TM debut="2027-01-01" fin="2999-01-01" id="c">Next</TITRE_TM></TM></TEXTE></CONTEXTE>
    <NOTA><CONTENU/></NOTA><BLOC_TEXTUEL><CONTENU><p>L&#39;impôt &amp; la taxe</p></CONTENU></BLOC_TEXTUEL></ARTICLE>`;

  it('keeps the current version and drops one that is over or never applied', () => {
    expect(parseArticle(xml('VIGUEUR', '2999-01-01'), '2026-12-30')).toEqual({
      id: 'LEGIARTI000000000001', code: 'CGI', num: '1 A', start: '2020-01-01', end: null, path: 'New', text: "L'impôt & la taxe",
    });
    expect(parseArticle(xml('ABROGE_DIFF', '2027-01-01'), '2026-12-30')?.end).toBe('2027-01-01');
    expect(parseArticle(xml('ABROGE', '2026-06-01'), '2026-12-30')?.end).toBe('2026-06-01');
    expect(parseArticle(xml('MODIFIE', '2022-01-01'), '2026-12-30')).toBeNull();
    expect(parseArticle(xml('MODIFIE_MORT_NE', '2999-01-01'), '2026-12-30')).toBeNull();
  });

  it('keeps table cells apart', () => {
    expect(plainText('<p>Taux</p><table><tr><th>De</th><th>À</th></tr><tr><td><p>1</p></td><td>2<br/>3</td></tr></table>'))
      .toBe('Taux\nDe | À\n1 | 2 3');
  });
});

describe('tax office guidance', () => {
  it('sends words only, so a query cannot change the filter', async () => {
    let url = '';
    vi.stubGlobal('fetch', async (u: string) => { url = u; return new Response('{"results":[]}'); });
    await searchGuidance('meublé") or type="x');
    expect(new URL(url).searchParams.get('where')).toBe('type="Contenu" and search("meublé or type x")');
    expect(await getGuidance('BOI-X" or 1=1')).toBeNull();
  });
});
