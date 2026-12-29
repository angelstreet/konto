/** Shapes shared by the calendar engine, its API and the frontend. No runtime code. */

export type CalendarCategory =
  | 'loan' | 'subscription' | 'rent' | 'charge' | 'stay' | 'payout' | 'tax' | 'dividend' | 'custom';

export type CalendarStatus = 'planned' | 'estimated' | 'paid' | 'received' | 'late' | 'info';

/** `personal` or `company:<id>`. */
export type CalendarEntityId = string;

export interface CalendarEntity {
  id: CalendarEntityId;
  name: string | null;
  kind: 'personal' | 'holding' | 'sci' | 'company';
}

export interface CalendarEvent {
  /** Stable identity, used by done-marks and date / amount edits. */
  key: string;
  date: string;
  /** Short name; empty when `templateKey` names a built-in deadline. */
  title: string;
  /** Signed: income positive, expense negative. Null when unknown. */
  amount: number | null;
  category: CalendarCategory;
  entity: CalendarEntityId;
  status: CalendarStatus;
  done: boolean;
  /** What the source is about: account, property... */
  detail: string | null;
  link: string | null;
  templateKey?: string;
  customId?: number;
}

export interface CalendarResponse {
  today: string;
  events: CalendarEvent[];
  entities: CalendarEntity[];
}

export interface DeadlineTemplate {
  key: string;
  company_id: number;
  /** User label; empty means the built-in name of `key`. */
  label: string;
  months: number[];
  day: number;
  amount: number | null;
  enabled: boolean;
}

export interface CustomEvent {
  id: number;
  company_id: number | null;
  title: string;
  date: string;
  /** Signed. */
  amount: number | null;
}

export interface CalendarMark {
  event_key: string;
  done: boolean | null;
  date: string | null;
  amount: number | null;
}

export interface CalendarCompany {
  id: number;
  name: string;
  legal_form?: string | null;
  naf_code?: string | null;
  ceased_at?: string | null;
}

/** Amounts are already in euros. */
export interface CalendarTx {
  id: number;
  bank_account_id: number;
  date: string;
  amount: number;
  label: string;
  category?: string | null;
  asset_id?: number | null;
  /** Recurring series this debit belongs to. */
  series_id?: number | null;
}

export interface CalendarAccount {
  id: number;
  name: string;
  type: string;
  company_id: number | null;
}

export interface CalendarLoan {
  account_id: number;
  name: string;
  company_id: number | null;
  monthly_payment: number;
  start_date: string | null;
  end_date: string | null;
}

export interface CalendarSeries {
  id: number;
  name: string;
  bank_account_id: number;
  cadence: 'monthly' | 'quarterly' | 'semiannual' | 'annual';
  expected_amount: number;
  amount_varies: boolean;
  next_expected: string | null;
  category?: string | null;
  sample_label?: string | null;
  asset_id?: number | null;
  status: string;
}

export interface CalendarAsset {
  id: number;
  type: string;
  name: string;
  company_id: number | null;
  property_usage: string | null;
  monthly_rent: number | null;
}

export interface CalendarAssetLine {
  id: number;
  asset_id: number;
  label: string;
  amount: number;
  frequency: 'monthly' | 'yearly' | 'one_time' | string;
  created_at?: string | null;
}

export interface CalendarBooking {
  id: string;
  asset_id: number;
  channel: string;
  arrival: string;
  departure: string;
  expected_payout: number;
}

/** A matched booking ↔ bank credit allocation (booking_transaction_links). */
export interface CalendarBookingLink {
  booking_id: string;
  transaction_id: number;
  asset_id: number;
  amount: number;
}

export interface CalendarInput {
  today: string;
  from: string;
  to: string;
  companies: CalendarCompany[];
  accounts: CalendarAccount[];
  transactions: CalendarTx[];
  loans: CalendarLoan[];
  series: CalendarSeries[];
  assets: CalendarAsset[];
  costs: CalendarAssetLine[];
  revenues: CalendarAssetLine[];
  bookings: CalendarBooking[];
  links: CalendarBookingLink[];
  /** Stored user edits of the built-in templates. */
  templates: DeadlineTemplate[];
  custom: CustomEvent[];
  marks: CalendarMark[];
}
