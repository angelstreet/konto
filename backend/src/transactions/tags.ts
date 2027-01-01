import { normalizeLabel } from '../normalizer.js';
import type { Tag, TagRule, TagScope, TagSummary, TagTotal, TaggableRow, TaggedRow } from './tags.types.js';

export const TAG_NAME_MAX = 40;
export const TAG_SCOPES: TagScope[] = ['one', 'similar', 'same_amount'];

const cents = (amount: number) => Math.round(Math.abs(amount) * 100);
export const directionOf = (amount: number) => (amount < 0 ? -1 : 1);
export const cleanTagName = (name: unknown) => String(name ?? '').replace(/\s+/g, ' ').trim();
export const sameTagName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

const MONTHS = /\b(JANVIER|FEVRIER|MARS|AVRIL|MAI|JUIN|JUILLET|AOUT|SEPTEMBRE|OCTOBRE|NOVEMBRE|DECEMBRE|JANUARY|FEBRUARY|MARCH|APRIL|JUNE|JULY|AUGUST|SEPTEMBER|OCTOBER|NOVEMBER|DECEMBER)\b/g;
// Labels that only name the means of payment, spaces removed
const ANYONE = /^(CHQ|CHEQUES?|REMISE|EMIS|RECU|DE|VIR|VIREMENT|INST|INSTANTANE|PRLV|PRELEVEMENT|PAIEMENT|CARTE|CB|SEPA|INCONNU)+$/;

/**
 * What makes two payments alike. A loan, contract or client number is part of it, so two loans at the same bank stay
 * apart. A reference, an invoice number or the month is not: it changes with every payment.
 * Empty when the label does not say who is paid, such as a cheque: nothing is alike then.
 */
export function tagMatchKey(label: string | null | undefined): string {
  const plain = String(label ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
  const undated = plain.replace(MONTHS, ' ');
  const { key, subKey } = normalizeLabel(undated);
  if (subKey && !/^(REF|NUM):/.test(subKey)) return `${key}|${subKey}`;
  if (!ANYONE.test(key.replace(/ /g, ''))) return key;
  // A payee named like a month is still a payee
  const whole = normalizeLabel(plain).key;
  return ANYONE.test(whole.replace(/ /g, '')) ? '' : whole;
}

/** What to turn on and off so a payment ends up with `wanted`. Tags left as they were stay out of a wider scope. */
export function tagChanges(current: Tag[], wanted: Tag[], scope: TagScope): { on: Tag[]; off: Tag[] } {
  const missing = (from: Tag[], list: Tag[]) => list.filter((tag) => !from.some((other) => other.id === tag.id));
  const on = missing(current, wanted);
  const off = missing(wanted, current);
  // Saved as is with a wider scope: the tags it has go to the payments alike.
  return scope !== 'one' && on.length + off.length === 0 ? { on: wanted, off } : { on, off };
}

export const ruleMatches = (rule: Omit<TagRule, 'tag_id' | 'state'>, row: TaggableRow) =>
  rule.match_key !== ''
  && rule.direction === directionOf(row.amount)
  && (rule.amount == null || cents(rule.amount) === cents(row.amount))
  && rule.match_key === tagMatchKey(row.label);

/** Tags of a payment: its own choices first, then the rule for its amount, then the rule for any amount. */
export function makeTagResolver(tags: Tag[], rules: TagRule[]): (row: TaggableRow) => Tag[] {
  const byKey = new Map<string, TagRule[]>();
  for (const rule of rules) byKey.set(rule.match_key, [...(byKey.get(rule.match_key) ?? []), rule]);
  return (row) => {
    const on = new Map<number, boolean>();
    if (rules.length > 0) {
      const matching = (byKey.get(tagMatchKey(row.label)) ?? []).filter((rule) => ruleMatches(rule, row));
      for (const exact of [false, true]) {
        for (const rule of matching) if ((rule.amount != null) === exact) on.set(rule.tag_id, !!rule.state);
      }
    }
    for (const link of (row.tag_links || '').split(',').filter(Boolean)) {
      const [id, state] = link.split(':').map(Number);
      on.set(id, state === 1);
    }
    return tags.filter((tag) => on.get(tag.id));
  };
}

/** The rules left after turning a tag on or off for the payments like `row`. */
export function changeRules(rules: TagRule[], tagId: number, on: boolean, scope: Exclude<TagScope, 'one'>, row: TaggableRow): TagRule[] {
  const target = { tag_id: tagId, match_key: tagMatchKey(row.label), direction: directionOf(row.amount) };
  const alike = (rule: TagRule) =>
    rule.tag_id === tagId && rule.match_key === target.match_key && rule.direction === target.direction;
  if (scope === 'similar') {
    const others = rules.filter((rule) => !alike(rule));
    return on ? [...others, { ...target, amount: null, state: 1 }] : others;
  }
  const others = rules.filter((rule) => !(alike(rule) && rule.amount != null && cents(rule.amount) === cents(row.amount)));
  const already = others.some((rule) => alike(rule) && rule.amount == null && !!rule.state);
  return already === on ? others : [...others, { ...target, amount: cents(row.amount) / 100, state: on ? 1 : 0 }];
}

/** Test for the `tag` filter: a tag id, or none. Null when the value is not valid. */
export function tagMatcher(filter: string | null | undefined): ((row: { tags: Tag[] }) => boolean) | null {
  if (!filter) return () => true;
  if (filter === 'none') return (row) => row.tags.length === 0;
  const id = Number(filter);
  return Number.isInteger(id) ? (row) => row.tags.some((tag) => tag.id === id) : null;
}

const round = (n: number) => Math.round(n * 100) / 100;

/** Money in and out per tag, in EUR. `own` holds the transfers between the user's accounts, which are left out. */
export function summarizeTags(
  rows: TaggedRow[],
  tags: Tag[],
  own: Set<number>,
  toEur: (amount: number, currency: string) => number,
): TagSummary {
  const empty = (id: number | null, name: string | null): TagTotal => ({ id, name, income: 0, expenses: 0, net: 0, count: 0 });
  const totals = new Map(tags.map((tag) => [tag.id, empty(tag.id, tag.name)]));
  const untagged = empty(null, null);
  for (const row of rows) {
    if (own.has(row.id) || row.amount === 0) continue;
    const eur = Math.abs(toEur(row.amount, row.account_currency || 'EUR'));
    for (const total of row.tags.length ? row.tags.map((tag) => totals.get(tag.id)!) : [untagged]) {
      if (row.amount > 0) total.income += eur;
      else total.expenses += eur;
      total.count++;
    }
  }
  const finish = (t: TagTotal) => ({ ...t, income: round(t.income), expenses: round(t.expenses), net: round(t.income - t.expenses) });
  return { tags: [...totals.values()].map(finish), untagged: finish(untagged) };
}
