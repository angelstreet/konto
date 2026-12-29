/**
 * The only writes the assistant feature can make. They run when the signed-in
 * user confirms a suggestion; the model has no path to this module.
 */
import db from '../db.js';
import { ASSET_TYPES, validateAssetValues } from './assetFields.js';

export type ActionResult =
  | { ok: true; asset_id: number }
  | { ok: false; status: 400 | 404 | 409; error: string; field?: string };

const today = () => new Date().toISOString().slice(0, 10);

/** Fields that follow from another one, so the asset never contradicts itself. */
function withDerived(values: Record<string, string | number>): Record<string, string | number | null> {
  const out: Record<string, string | number | null> = { ...values };
  if ('current_value' in values && !('current_value_date' in values)) out.current_value_date = today();
  // The stored coordinates and estimate belong to the old address.
  if ('address' in values) Object.assign(out, { citycode: null, latitude: null, longitude: null, estimated_value: null, estimated_price_m2: null, estimation_date: null });
  return out;
}

export async function createAsset(userId: number, type: unknown, fields: unknown): Promise<ActionResult> {
  if (typeof type !== 'string' || !(ASSET_TYPES as readonly string[]).includes(type)) {
    return { ok: false, status: 400, error: 'invalid asset type', field: 'type' };
  }
  const checked = validateAssetValues(fields, type);
  if (!checked.ok) return { ...checked, status: 400 };
  if (!checked.values.name) return { ok: false, status: 400, error: 'name is required', field: 'name' };

  const row: Record<string, string | number | null> = { user_id: userId, type, ...withDerived(checked.values) };
  if (type === 'real_estate' && !row.property_usage) row.property_usage = 'principal';
  const columns = Object.keys(row);
  const res = await db.execute({
    sql: `INSERT INTO assets (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
    args: Object.values(row),
  });
  return { ok: true, asset_id: Number(res.lastInsertRowid) };
}

/**
 * Apply confirmed changes. `before` holds the values the user saw; if one of
 * them has moved since, nothing is written.
 */
export async function updateAsset(userId: number, assetId: unknown, fields: unknown, before: unknown): Promise<ActionResult> {
  const id = Number(assetId);
  if (!Number.isSafeInteger(id) || id <= 0) return { ok: false, status: 400, error: 'invalid asset' };
  const owned = await db.execute({ sql: 'SELECT type FROM assets WHERE id = ? AND user_id = ?', args: [id, userId] });
  if (owned.rows.length === 0) return { ok: false, status: 404, error: 'asset not found' };

  const checked = validateAssetValues(fields, String((owned.rows[0] as any).type));
  if (!checked.ok) return { ...checked, status: 400 };

  const seen = (before && typeof before === 'object' ? before : {}) as Record<string, unknown>;
  // Names come from the checked field list, never from the request.
  const checkedFields = Object.keys(checked.values);
  const seenValues: (string | number | null)[] = [];
  for (const f of checkedFields) {
    const v = Object.hasOwn(seen, f) ? seen[f] : undefined;
    if (v !== null && typeof v !== 'string' && typeof v !== 'number') {
      return { ok: false, status: 400, error: 'the previous value is missing', field: f };
    }
    seenValues.push(v);
  }

  const writes = withDerived(checked.values);
  const res = await db.execute({
    sql: `UPDATE assets SET ${Object.keys(writes).map((f) => `${f} = ?`).join(', ')}
          WHERE id = ? AND user_id = ? ${checkedFields.map((f) => `AND ${f} IS ?`).join(' ')}`,
    args: [...Object.values(writes), id, userId, ...seenValues],
  });
  if (res.rowsAffected === 0) return { ok: false, status: 409, error: 'the asset changed in the meantime' };
  return { ok: true, asset_id: id };
}
