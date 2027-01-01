import type { SummaryRow } from './categorySummary.types.js';

export interface Tag {
  id: number;
  name: string;
}

/** Which payments an edit reaches: this one, those alike, or those alike with the same amount. */
export type TagScope = 'one' | 'similar' | 'same_amount';

/** Puts a tag on (or keeps it off) every payment alike, past and future. */
export interface TagRule {
  tag_id: number;
  match_key: string;
  /** 1 = money in, -1 = money out. */
  direction: number;
  /** Absolute amount in the account's currency; null = any amount. A rule with an amount wins over one without. */
  amount: number | null;
  state: number;
}

export interface TaggableRow {
  label?: string | null;
  amount: number;
  /** Choices made on this payment alone, as `tagId:state` joined by commas. The last one of a tag wins. */
  tag_links?: string | null;
}

export interface TagTotal {
  /** null = payments without a tag. */
  id: number | null;
  name: string | null;
  /** EUR, positive. */
  income: number;
  /** EUR, positive. */
  expenses: number;
  net: number;
  count: number;
}

export interface TagSummary {
  /** A payment with two tags counts in both, so these must not be added up. */
  tags: TagTotal[];
  untagged: TagTotal;
}

export type TaggedRow = SummaryRow & { tags: Tag[] };
