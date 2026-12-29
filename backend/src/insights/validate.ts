/** What the model wrote is used only if it holds no figure of its own. */
import { MAX_LINE_CHARS } from './constants.js';
import type { Direction, InsightLine, Statement } from './types.js';

const PLACEHOLDER = /\{\{([a-z_]+)\}\}/g;
const word = (list: string) => new RegExp(`(?<![\\p{L}])(?:${list})(?![\\p{L}])`, 'iu');

// "un" and "une" are left out: they are articles far more often than numbers.
const NUMBER_WORDS = word('z[ée]ro|deux|trois|quatre|cinq|six|sept|huit|neuf|dix|onze|douze|treize|quatorze|quinze|seize|vingts?|trente|quarante|cinquante|soixante|septante|octante|nonante|cents?|mille|milliers?|millions?|milliards?|dizaines?|douzaines?|centaines?|doubl[ée]e?s?|tripl[ée]e?s?|moiti[ée]|tiers|quarts?|pourcent|euros?');
const UP = /hauss|augment|progress|croissan|croît|en plus|bond/iu;
const DOWN = /baiss|diminu|recul|chut|repli|en moins|réduit|réduction/iu;

const contradicts = (text: string, direction: Direction) =>
  ((direction === 'up' || direction === 'stable') && DOWN.test(text))
  || ((direction === 'down' || direction === 'stable') && UP.test(text));

export function isSafeText(text: unknown, statement: Statement): text is string {
  if (typeof text !== 'string' || !text.trim() || text.length > MAX_LINE_CHARS) return false;
  const used = [...text.matchAll(PLACEHOLDER)].map((m) => m[1]);
  if (used.length !== statement.placeholders.length || !statement.placeholders.every((p) => used.includes(p))) return false;
  const rest = text.replace(PLACEHOLDER, ' ');
  // Any numeral, symbol of an amount, left-over brace, link or line break.
  if (/[\p{N}%‰€$£¥{}<>\n\r]|https?:|www\./u.test(rest)) return false;
  return !NUMBER_WORDS.test(rest) && !contradicts(rest, statement.direction);
}

/** The model's lines in the order asked, or null if any one of them is unfit. */
export function parseLines(answer: string, statements: Statement[]): InsightLine[] | null {
  let lines: unknown;
  try {
    lines = JSON.parse(answer.slice(answer.indexOf('{'), answer.lastIndexOf('}') + 1)).lines;
  } catch { return null; }
  if (!Array.isArray(lines) || lines.length !== statements.length) return null;
  const out: InsightLine[] = [];
  for (const s of statements) {
    const text = lines.find((l: any) => l?.id === s.id)?.text;
    if (!isSafeText(text, s)) return null;
    out.push({ id: s.id, direction: s.direction, text: text.trim() });
  }
  return out;
}
