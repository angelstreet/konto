import { describe, expect, it } from 'vitest';
import { cites, grade, lawProblems, QUESTIONS, TODAY } from '../tax/questions';

describe('the 100 tax questions', () => {
  it('holds 100 different questions', () => {
    expect(new Set(QUESTIONS.map((q) => q.q)).size).toBe(100);
  });

  // A failure here means the copy of the law changed or broke: read the article, then correct the expected answer.
  it.each(QUESTIONS.filter((q) => !q.trap))('$id: the law says so ($articles.0)', (q) => {
    expect(lawProblems(q, q.on ?? TODAY, TODAY)).toEqual([]);
  });
});

describe('grading an answer', () => {
  const problems = (start: string, answer: string, unseen: string[] = []) => grade(QUESTIONS.find((q) => q.q.startsWith(start))!, answer, true, unseen);

  it('fails the opposite answer, even with the right words and article', () => {
    expect(problems('Je suis LMNP au réel', 'Oui, vous pouvez le déduire sans dépasser le salaire ; le surplus se reporte 10 ans (article 156).')).toHaveLength(1);
    expect(problems('J\'ai échangé des bitcoins', 'Oui, c\'est imposable au-delà de 305 €, même sans soulte (article 150 VH bis).')).toHaveLength(1);
    expect(problems('La location d\'un logement', 'Non, elle ne sera pas exonérée (article L. 231-21).')).toHaveLength(1);
    expect(problems('Mon mari est décédé', 'Oui, vous payez des droits de succession, à ne pas oublier (article 796-0 bis).')).toHaveLength(1);
    expect(problems('I am married', 'You have 2.5 shares (article 194, I, 3).')).toHaveLength(1);
    expect(problems('Je suis LMNP au réel', '**Non.** Il se reporte sur dix ans (CGI, article 156).')).toEqual([]);
  });

  it('fails a figure given from memory', () => {
    expect(problems('Quel était le seuil du micro-BIC', 'Je n\'ai pas trouvé, mais le seuil était de 50 000 F.', ['50000'])).toHaveLength(1);
  });

  it('counts only a real citation', () => {
    for (const [text, num] of [['1 200 € (article 999 Z)', '200'], ['article 50-0 : 83 600 €', '83'], ['article 150-0 A', '50-0'], ['article 39 C', '39'], ['article 39 quinquies', '39'], ['article 200, 100 €', '100']]) {
      expect(cites(text, num), `${num} in "${text}"`).toBe(false);
    }
    for (const [text, num] of [['CGI, art. 39, 4', '39'], ['articles 1727 et 1730 du CGI', '1730'], ['article 219 I', '219'], ['article 158-5 a', '158'], ['CIBS, articles L. 231-21 à L. 231-24', 'L. 231-23'], ['L.233-9', 'L. 233-9'], ['article 150 VH bis', '150 VH bis']]) {
      expect(cites(text, num), `${num} in "${text}"`).toBe(true);
    }
  });
});
