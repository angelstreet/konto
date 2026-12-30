import { afterEach, describe, expect, it, vi } from 'vitest';
import { getTaxArticle, matchTopics, searchTaxCode } from '../../backend/src/tax/taxCode';
import { getGuidance, searchGuidance } from '../../backend/src/tax/guidance';
import { TAX_TOPICS } from '../../backend/src/tax/topics';
import { parseArticle, plainText } from '../../scripts/update-tax-code';

afterEach(() => vi.unstubAllGlobals());

describe('tax code copy', () => {
  it('has every article the topic guide points to, in force', () => {
    const missing = TAX_TOPICS.flatMap((t) => t.articles).filter((a) => !getTaxArticle(a.num)?.in_force).map((a) => a.num);
    expect(missing).toEqual([]);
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
    for (const q of ['impôt sur la fortune immobilière barème', 'cession de parts sociales']) expect(matchTopics(q)).toEqual([]);
  });
});

describe('official file', () => {
  const xml = (etat: string, end: string) => `<ARTICLE><ID>LEGIARTI000000000001</ID><NUM>1 A</NUM><ETAT>${etat}</ETAT>
    <DATE_DEBUT>2020-01-01</DATE_DEBUT><DATE_FIN>${end}</DATE_FIN><CONTEXTE><TM><TITRE_TM debut="1950-01-01" fin="2011-01-01" id="a">Old</TITRE_TM>
    <TITRE_TM debut="2011-01-01" fin="2999-01-01" id="b">New</TITRE_TM></TM></CONTEXTE>
    <NOTA><CONTENU/></NOTA><BLOC_TEXTUEL><CONTENU><p>L&#39;impôt &amp; la taxe</p></CONTENU></BLOC_TEXTUEL></ARTICLE>`;

  it('keeps the current version and drops one that is over or never applied', () => {
    expect(parseArticle(xml('VIGUEUR', '2999-01-01'), '2026-12-30')).toEqual({
      id: 'LEGIARTI000000000001', num: '1 A', start: '2020-01-01', end: null, path: 'New', text: "L'impôt & la taxe",
    });
    expect(parseArticle(xml('ABROGE_DIFF', '2027-01-01'), '2026-12-30')?.end).toBe('2027-01-01');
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
