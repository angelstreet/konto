import { Hono } from 'hono';
import db from '../db.js';
import { getUserId, getFiatEurRates, getCryptoEurPrices } from '../shared.js';


const router = new Hono();

const DEFAULT_PREFERENCES = {
  onboarded: 1,
  display_currency: 'EUR',
  crypto_display: 'native',
  kozy_enabled: 0,
  hide_crypto: 0,
};

function normalizePrefsRow(row: any) {
  // The same row stores the encrypted Smoobu key, which must never be sent out.
  const { smoobu_api_key: _secret, ...prefs } = row || {};
  return {
    ...DEFAULT_PREFERENCES,
    ...prefs,
  };
}

// ========== USER PREFERENCES ==========

async function ensurePreferences(userId: number) {
  // Check if this is the default demo user (demo@konto.app) — look in user_profiles
  const userCheck = await db.execute({ sql: 'SELECT email FROM user_profiles WHERE user_id = ?', args: [userId] });
  const isDefaultUser = userCheck.rows[0]?.email === 'demo@konto.app';

  // For default user, set onboarded=1 to skip onboarding screen
  if (isDefaultUser) {
    await db.execute({
      sql: 'INSERT OR IGNORE INTO user_preferences (user_id, onboarded) VALUES (?, ?)',
      args: [userId, 1]
    });
  } else {
    await db.execute({ sql: 'INSERT OR IGNORE INTO user_preferences (user_id) VALUES (?)', args: [userId] });
  }

  const r = await db.execute({ sql: 'SELECT * FROM user_preferences WHERE user_id = ?', args: [userId] });
  return normalizePrefsRow(r.rows[0]);
}

router.get('/api/preferences', async (c) => {
  try {
    const userId = await getUserId(c);
    const prefs = await ensurePreferences(userId);
    return c.json(prefs);
  } catch (e: any) {
    console.error('/api/preferences GET fallback:', e?.message || e);
    return c.json(DEFAULT_PREFERENCES);
  }
});

/**
 * Live EUR reference rates for the frontend's display-currency conversion,
 * so it no longer relies on a hardcoded table that drifts out of date.
 */
router.get('/api/fx-rates', async (c) => {
  try {
    const [fiatRates, cryptoPrices] = await Promise.all([
      getFiatEurRates(),
      getCryptoEurPrices().catch(() => ({} as Record<string, number>)),
    ]);
    const rates: Record<string, number> = { ...fiatRates };
    // Units of coin per euro, so wallets convert with the same prices as the dashboard.
    for (const [symbol, eur] of Object.entries(cryptoPrices)) {
      if (eur > 0 && rates[symbol] === undefined) rates[symbol] = 1 / eur;
    }
    return c.json({ base: 'EUR', rates });
  } catch (e: any) {
    console.error('/api/fx-rates GET failed:', e?.message || e);
    return c.json({ base: 'EUR', rates: {} });
  }
});

router.patch('/api/preferences', async (c) => {
  try {
    const userId = await getUserId(c);
    await ensurePreferences(userId);
    const body = await c.req.json();
    const allowed = ['onboarded', 'display_currency', 'crypto_display', 'kozy_enabled', 'hide_crypto'];
    const sets: string[] = [];
    const args: any[] = [];
    for (const key of allowed) {
      if (body[key] !== undefined) {
        sets.push(`${key} = ?`);
        args.push(body[key]);
      }
    }
    if (sets.length === 0) return c.json({ error: 'No valid fields' }, 400);
    sets.push("updated_at = datetime('now')");
    args.push(userId);
    await db.execute({ sql: `UPDATE user_preferences SET ${sets.join(', ')} WHERE user_id = ?`, args });
    const prefs = await db.execute({ sql: 'SELECT * FROM user_preferences WHERE user_id = ?', args: [userId] });
    return c.json(normalizePrefsRow(prefs.rows[0]));
  } catch (e: any) {
    console.error('/api/preferences PATCH fallback:', e?.message || e);
    return c.json(DEFAULT_PREFERENCES);
  }
});



export default router;
