/**
 * The asset fields the assistant may suggest, and the only values they may take.
 *
 * Used twice: on what the model suggests, and again on what the user confirms.
 * Everything else on an asset (loan link, company, photo, costs, revenues,
 * tenant) stays out of reach on purpose.
 */

type FieldSpec =
  | { kind: 'text'; max: number; realEstateOnly?: boolean }
  | { kind: 'number'; max: number; realEstateOnly?: boolean }
  | { kind: 'date'; realEstateOnly?: boolean }
  | { kind: 'choice'; values: readonly string[]; realEstateOnly?: boolean };

const MAX_AMOUNT = 1_000_000_000;

export const ASSET_TYPES = ['real_estate', 'vehicle', 'valuable', 'other'] as const;

export const ASSET_FIELDS: Record<string, FieldSpec> = {
  name: { kind: 'text', max: 200 },
  current_value: { kind: 'number', max: MAX_AMOUNT },
  current_value_date: { kind: 'date' },
  purchase_price: { kind: 'number', max: MAX_AMOUNT },
  purchase_date: { kind: 'date' },
  notary_fees: { kind: 'number', max: MAX_AMOUNT, realEstateOnly: true },
  travaux: { kind: 'number', max: MAX_AMOUNT, realEstateOnly: true },
  address: { kind: 'text', max: 300, realEstateOnly: true },
  surface: { kind: 'number', max: 1_000_000, realEstateOnly: true },
  property_type: { kind: 'choice', values: ['Appartement', 'Maison'], realEstateOnly: true },
  property_usage: { kind: 'choice', values: ['principal', 'rented_long', 'rented_short', 'vacant'], realEstateOnly: true },
  monthly_rent: { kind: 'number', max: 10_000_000, realEstateOnly: true },
  notes: { kind: 'text', max: 2000 },
};

export type AssetValues = Record<string, string | number>;
export type ValidationResult = { ok: true; values: AssetValues } | { ok: false; error: string; field?: string };

export function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** Check a set of asset fields. Unknown fields are refused, never dropped silently. */
export function validateAssetValues(input: unknown, assetType: string): ValidationResult {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, error: 'fields must be an object' };
  const values: AssetValues = {};
  for (const [field, raw] of Object.entries(input as Record<string, unknown>)) {
    const spec = Object.hasOwn(ASSET_FIELDS, field) ? ASSET_FIELDS[field] : undefined;
    if (!spec) return { ok: false, field, error: `${field} cannot be changed` };
    if (spec.realEstateOnly && assetType !== 'real_estate') return { ok: false, field, error: `${field} only applies to real estate` };
    switch (spec.kind) {
      case 'text': {
        const text = typeof raw === 'string' ? raw.trim() : '';
        if (!text || text.length > spec.max) return { ok: false, field, error: `${field} must be text of 1 to ${spec.max} characters` };
        values[field] = text;
        break;
      }
      case 'number':
        if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0 || raw > spec.max) {
          return { ok: false, field, error: `${field} must be a number from 0 to ${spec.max}` };
        }
        values[field] = Math.round(raw * 100) / 100;
        break;
      case 'date':
        if (!isIsoDate(raw)) return { ok: false, field, error: `${field} must be a date written YYYY-MM-DD` };
        values[field] = raw;
        break;
      case 'choice':
        if (typeof raw !== 'string' || !spec.values.includes(raw)) return { ok: false, field, error: `${field} must be one of ${spec.values.join(', ')}` };
        values[field] = raw;
        break;
    }
  }
  if (Object.keys(values).length === 0) return { ok: false, error: 'no field to change' };
  return { ok: true, values };
}

/** JSON schema of the fields, for the tool definitions. */
export function assetFieldsSchema() {
  const properties: Record<string, unknown> = {};
  for (const [field, spec] of Object.entries(ASSET_FIELDS)) {
    if (spec.kind === 'number') properties[field] = { type: 'number', minimum: 0 };
    else if (spec.kind === 'choice') properties[field] = { type: 'string', enum: spec.values };
    else if (spec.kind === 'date') properties[field] = { type: 'string', description: 'YYYY-MM-DD' };
    else properties[field] = { type: 'string' };
  }
  return { type: 'object', properties, additionalProperties: false };
}
