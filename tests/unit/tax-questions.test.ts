import { describe, expect, it } from 'vitest';
import { lawProblems, QUESTIONS, TODAY } from '../tax/questions';

describe('the 100 tax questions', () => {
  it('holds 100 different questions', () => {
    expect(new Set(QUESTIONS.map((q) => q.q)).size).toBe(100);
  });

  // A failure here means the copy of the law changed or broke: read the article, then correct the expected answer.
  it.each(QUESTIONS.filter((q) => !q.trap))('$id: the law says so ($articles.0)', (q) => {
    expect(lawProblems(q, q.on ?? TODAY, TODAY)).toEqual([]);
  });
});
