import { createHash } from 'node:crypto';
import { HTTPException } from 'hono/http-exception';
import { createClient, Client } from '@libsql/client';
import { mkdirSync } from 'node:fs';
import { syncSystemRules } from './systemRules.js';

// SQLite does not create missing folders, and backend/db is not in git: without
// this a fresh clone cannot start.
if (!process.env.TURSO_DATABASE_URL) mkdirSync('./db', { recursive: true });

// Mutable reference — enables hot-swap on token rotation
let _client: Client = createClient({
  url: process.env.TURSO_DATABASE_URL || 'file:./db/konto.db',
  authToken: process.env.TURSO_AUTH_TOKEN,
});

/**
 * Swap the underlying libsql client with a new one using the rotated token.
 * All existing callers using the db proxy will transparently use the new client.
 */
export function swapDbClient(newToken: string): void {
  const old = _client;
  _client = createClient({
    url: process.env.TURSO_DATABASE_URL || 'file:./db/konto.db',
    authToken: newToken,
  });
  try { old.close(); } catch { /* ignore */ }
  console.log('[db] Client swapped with rotated token');
}

// Proxy forwards all method calls to the current _client (transparent hot-swap)
const db = new Proxy({} as Client, {
  get(_: Client, prop: string | symbol) {
    const val = (_client as any)[prop as string];
    if (typeof val === 'function') return val.bind(_client);
    return val;
  },
});

// Graceful shutdown: flush WAL to prevent data loss on kill/restart
for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) {
  process.on(sig, async () => {
    try {
      await _client.execute('PRAGMA wal_checkpoint(TRUNCATE)');
    } catch {}
    _client.close();
    process.exit(0);
  });
}

export async function initDatabase() {
  await db.executeMultiple(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user',
      clerk_id TEXT UNIQUE,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS companies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id),
      siren TEXT,
      name TEXT NOT NULL,
      address TEXT,
      naf_code TEXT,
      capital REAL,
      legal_form TEXT,
      ceased_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS bank_accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id),
      company_id INTEGER REFERENCES companies(id),
      provider TEXT,
      provider_account_id TEXT,
      provider_bank_id TEXT,
      provider_bank_name TEXT,
      name TEXT NOT NULL,
      custom_name TEXT,
      bank_name TEXT,
      account_number TEXT,
      iban TEXT,
      balance REAL DEFAULT 0,
      hidden INTEGER DEFAULT 0,
      last_sync TEXT,
      type TEXT NOT NULL DEFAULT 'checking',
      usage TEXT NOT NULL DEFAULT 'personal',
      blockchain_address TEXT,
      blockchain_network TEXT,
      currency TEXT DEFAULT 'EUR',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_bank_accounts_unique ON bank_accounts(company_id, provider, provider_account_id);

    CREATE TABLE IF NOT EXISTS transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      bank_account_id INTEGER NOT NULL REFERENCES bank_accounts(id),
      date TEXT NOT NULL,
      amount REAL NOT NULL,
      label TEXT,
      category TEXT,
      is_pro INTEGER DEFAULT 1,
      invoice_id INTEGER REFERENCES invoices(id),
      tx_hash TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_transactions_tx_hash ON transactions(bank_account_id, tx_hash);

    CREATE TABLE IF NOT EXISTS investments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      bank_account_id INTEGER NOT NULL REFERENCES bank_accounts(id),
      provider_investment_id TEXT,
      label TEXT NOT NULL,
      isin_code TEXT,
      code_type TEXT DEFAULT 'ISIN',
      quantity REAL DEFAULT 0,
      unit_price REAL DEFAULT 0,
      unit_value REAL DEFAULT 0,
      valuation REAL DEFAULT 0,
      diff REAL DEFAULT 0,
      diff_percent REAL DEFAULT 0,
      portfolio_share REAL DEFAULT 0,
      currency TEXT DEFAULT 'EUR',
      vdate TEXT,
      last_update TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_investments_unique ON investments(bank_account_id, isin_code);

    CREATE TABLE IF NOT EXISTS bank_connections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id),
      company_id INTEGER REFERENCES companies(id),
      powens_connection_id TEXT,
      powens_token TEXT NOT NULL,
      provider_name TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      last_sync TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS invoices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id),
      number TEXT,
      date TEXT NOT NULL,
      amount REAL NOT NULL,
      vendor TEXT,
      file_path TEXT,
      matched_transaction_id INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS assets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL DEFAULT 1,
      type TEXT NOT NULL CHECK(type IN ('real_estate','vehicle','valuable','other')),
      name TEXT NOT NULL,
      purchase_price REAL,
      notary_fees REAL,
      purchase_date TEXT,
      current_value REAL,
      current_value_date TEXT,
      photo_url TEXT,
      linked_loan_account_id INTEGER REFERENCES bank_accounts(id),
      notes TEXT,
      address TEXT,
      citycode TEXT,
      latitude REAL,
      longitude REAL,
      surface REAL,
      property_type TEXT,
      estimated_value REAL,
      estimated_price_m2 REAL,
      estimation_date TEXT,
      property_usage TEXT DEFAULT 'principal',
      monthly_rent REAL,
      tenant_name TEXT,
      kozy_property_id TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS asset_costs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      asset_id INTEGER NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
      label TEXT NOT NULL,
      amount REAL NOT NULL,
      frequency TEXT NOT NULL CHECK(frequency IN ('monthly','yearly','one_time')),
      category TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS asset_revenues (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      asset_id INTEGER NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
      label TEXT NOT NULL,
      amount REAL NOT NULL,
      frequency TEXT NOT NULL CHECK(frequency IN ('monthly','yearly','one_time')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS coinbase_connections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id),
      access_token TEXT NOT NULL,
      refresh_token TEXT,
      expires_at TEXT,
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS binance_connections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id),
      api_key TEXT NOT NULL,
      api_secret TEXT NOT NULL,
      account_name TEXT NOT NULL DEFAULT 'Binance',
      status TEXT NOT NULL DEFAULT 'active',
      last_sync TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS patrimoine_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      date TEXT NOT NULL,
      user_id INTEGER NOT NULL DEFAULT 1,
      category TEXT NOT NULL,
      total_value REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(date, user_id, category)
    );

    CREATE TABLE IF NOT EXISTS holding_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      date TEXT NOT NULL,
      user_id INTEGER NOT NULL DEFAULT 1,
      holding_key TEXT NOT NULL,
      kind TEXT NOT NULL,
      ref_id INTEGER NOT NULL,
      name TEXT,
      type TEXT,
      value REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(date, user_id, holding_key)
    );

    CREATE TABLE IF NOT EXISTS income_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL DEFAULT 1 REFERENCES users(id),
      year INTEGER NOT NULL,
      employer TEXT NOT NULL,
      job_title TEXT,
      country TEXT NOT NULL DEFAULT 'FR',
      gross_annual REAL NOT NULL,
      net_annual REAL,
      start_date TEXT,
      end_date TEXT,
      company_id INTEGER REFERENCES companies(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS analytics_cache (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL DEFAULT 1,
      metric_key TEXT NOT NULL,
      period TEXT NOT NULL,
      value TEXT,
      computed_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(user_id, metric_key, period)
    );

    CREATE TABLE IF NOT EXISTS market_rates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      duration INTEGER NOT NULL,
      best_rate REAL,
      avg_rate REAL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(duration)
    );

    CREATE TABLE IF NOT EXISTS user_preferences (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL UNIQUE REFERENCES users(id),
      onboarded INTEGER NOT NULL DEFAULT 0,
      display_currency TEXT NOT NULL DEFAULT 'EUR',
      crypto_display TEXT NOT NULL DEFAULT 'native',
      kozy_enabled INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS user_profiles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      email TEXT,
      name TEXT,
      phone TEXT,
      address TEXT,
      country TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS drive_folder_mappings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id),
      purpose TEXT NOT NULL,
      folder_id TEXT NOT NULL,
      folder_path TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      UNIQUE(user_id, purpose)
    );

    CREATE TABLE IF NOT EXISTS payslips (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id),
      year INTEGER NOT NULL,
      month INTEGER NOT NULL,
      drive_file_id TEXT,
      filename TEXT,
      gross REAL,
      net REAL,
      employer TEXT,
      status TEXT DEFAULT 'pending',
      created_at TEXT DEFAULT (datetime('now')),
      UNIQUE(user_id, year, month)
    );

    CREATE TABLE IF NOT EXISTS drive_connections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id),
      company_id INTEGER REFERENCES companies(id),
      folder_id TEXT,
      folder_path TEXT,
      access_token TEXT,
      refresh_token TEXT,
      token_expiry TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS invoice_cache (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL DEFAULT 1,
      company_id INTEGER REFERENCES companies(id),
      transaction_id INTEGER REFERENCES transactions(id),
      drive_file_id TEXT,
      filename TEXT,
      vendor TEXT,
      amount_ht REAL,
      tva_amount REAL,
      tva_rate REAL,
      date TEXT,
      invoice_number TEXT,
      match_confidence REAL,
      raw_text TEXT,
      extraction_method TEXT,
      scanned_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(drive_file_id)
    );

    CREATE TABLE IF NOT EXISTS patrimoine_reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id),
      categories TEXT,
      scopes TEXT,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS loan_details (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id),
      bank_account_id INTEGER NOT NULL UNIQUE REFERENCES bank_accounts(id) ON DELETE CASCADE,
      loan_type TEXT NOT NULL DEFAULT 'amortizing',
      principal_amount REAL,
      start_date TEXT,
      end_date TEXT,
      duration_months INTEGER,
      installments_paid INTEGER,
      interest_rate REAL,
      monthly_payment REAL,
      insurance_monthly REAL DEFAULT 0,
      fees_total REAL DEFAULT 0,
      source TEXT NOT NULL DEFAULT 'manual',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS loan_milestone_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id),
      bank_account_id INTEGER NOT NULL REFERENCES bank_accounts(id) ON DELETE CASCADE,
      milestone INTEGER NOT NULL,
      triggered_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(user_id, bank_account_id, milestone)
    );

    CREATE TABLE IF NOT EXISTS fiscal_data (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id),
      year INTEGER NOT NULL,
      fiscal_residency TEXT NOT NULL DEFAULT 'FR',
      revenu_brut_global REAL,
      revenu_imposable REAL,
      parts_fiscales REAL NOT NULL DEFAULT 1,
      taux_marginal REAL,
      taux_moyen REAL,
      breakdown_salaries REAL,
      breakdown_lmnp REAL,
      breakdown_dividendes REAL,
      breakdown_revenus_fonciers REAL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(user_id, year, fiscal_residency)
    );
  `);
}

// Migration: add new columns if missing (for existing databases)
export async function migrateDatabase() {
  try {
    await db.execute("SELECT clerk_id FROM users LIMIT 1");
  } catch {
    await db.execute("ALTER TABLE users ADD COLUMN clerk_id TEXT");
    await db.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_clerk_id ON users(clerk_id) WHERE clerk_id IS NOT NULL");
  }
  try {
    await db.execute("SELECT user_id FROM bank_accounts LIMIT 1");
  } catch {
    await db.execute("ALTER TABLE bank_accounts ADD COLUMN user_id INTEGER REFERENCES users(id)");
    // Migrate existing accounts: assign to user 1
    await db.execute("UPDATE bank_accounts SET user_id = 1 WHERE user_id IS NULL");
  }
  try {
    await db.execute("SELECT notary_fees FROM assets LIMIT 1");
  } catch {
    await db.execute("ALTER TABLE assets ADD COLUMN notary_fees REAL");
  }
  // income_entries: add new columns
  for (const col of ['net_annual REAL', 'start_date TEXT', 'end_date TEXT', 'company_id INTEGER REFERENCES companies(id)']) {
    const name = col.split(' ')[0];
    try { await db.execute(`SELECT ${name} FROM income_entries LIMIT 1`); } catch {
      await db.execute(`ALTER TABLE income_entries ADD COLUMN ${col}`);
    }
  }
  try {
    await db.execute("SELECT company_id FROM assets LIMIT 1");
  } catch {
    await db.execute("ALTER TABLE assets ADD COLUMN company_id INTEGER REFERENCES companies(id)");
  }
  try {
    await db.execute("SELECT travaux FROM assets LIMIT 1");
  } catch {
    await db.execute("ALTER TABLE assets ADD COLUMN travaux REAL");
  }
  try {
    await db.execute("SELECT usage FROM assets LIMIT 1");
  } catch {
    await db.execute("ALTER TABLE assets ADD COLUMN usage TEXT NOT NULL DEFAULT 'personal'");
  }

  // NOTE: a "one-time" crypto balance repair used to live here. It divided every
  // crypto balance above 100 by its live EUR price, but migrateDatabase() ran on
  // every boot and Vercel cold start (it still reruns on every deploy and local
  // boot, so migrations must be idempotent), so it re-applied itself forever:
  // a POL account was multiplied by 1/price on each run until its balance reached
  // 1e28 and net worth read in the billions. Balances are native token quantities;
  // converting them to EUR is accountBalanceEur()'s job at read time, never a write.
  // Do not reintroduce a price-based rewrite of bank_accounts.balance.

  // Add subtype column to bank_accounts (for investment sub-classification)
  try {
    await db.execute("SELECT subtype FROM bank_accounts LIMIT 1");
  } catch {
    await db.execute("ALTER TABLE bank_accounts ADD COLUMN subtype TEXT");
    // Auto-populate subtype for existing investment accounts
    await db.execute("UPDATE bank_accounts SET subtype = 'crypto' WHERE type = 'investment' AND (provider = 'blockchain' OR provider = 'coinbase')");
    await db.execute("UPDATE bank_accounts SET subtype = 'stocks' WHERE type = 'investment' AND subtype IS NULL AND (LOWER(name) LIKE '%pea%' OR LOWER(name) LIKE '%action%' OR LOWER(name) LIKE '%bourse%' OR LOWER(name) LIKE '%trading%')");
    await db.execute("UPDATE bank_accounts SET subtype = 'other' WHERE type = 'investment' AND subtype IS NULL");
  }

  // PSD2 consent expiry, straight from the Powens connection's `expire`, plus
  // its last reported state. Lets the app warn before a bank stops syncing
  // instead of only noticing afterwards.
  try {
    await db.execute("SELECT consent_expires_at FROM bank_connections LIMIT 1");
  } catch {
    await db.execute("ALTER TABLE bank_connections ADD COLUMN consent_expires_at TEXT");
  }
  try {
    await db.execute("SELECT provider_state FROM bank_connections LIMIT 1");
  } catch {
    await db.execute("ALTER TABLE bank_connections ADD COLUMN provider_state TEXT");
  }
  // How the connector authenticates: 'decoupled' means a renewal can be driven
  // from the server (bank pushes to its app, we send {resume:true}); 'webauth'
  // means Powens requires a browser, so a one-tap link is the floor.
  try {
    await db.execute("SELECT provider_auth_mechanism FROM bank_connections LIMIT 1");
  } catch {
    await db.execute("ALTER TABLE bank_connections ADD COLUMN provider_auth_mechanism TEXT");
  }
  // The bank's own explanation of a blocked connection, and the state of each
  // source behind it (JSON): one blocked source flags the whole connection.
  try {
    await db.execute("SELECT provider_error_message FROM bank_connections LIMIT 1");
  } catch {
    await db.execute("ALTER TABLE bank_connections ADD COLUMN provider_error_message TEXT");
  }
  try {
    await db.execute("SELECT provider_sources FROM bank_connections LIMIT 1");
  } catch {
    await db.execute("ALTER TABLE bank_connections ADD COLUMN provider_sources TEXT");
  }
  // Which of those sources feeds the account, so only blocked accounts are flagged.
  try {
    await db.execute("SELECT provider_source_id FROM bank_accounts LIMIT 1");
  } catch {
    await db.execute("ALTER TABLE bank_accounts ADD COLUMN provider_source_id TEXT");
  }

  // Add powens_refresh_token to bank_connections for automatic token refresh
  try {
    await db.execute("SELECT powens_refresh_token FROM bank_connections LIMIT 1");
  } catch {
    await db.execute("ALTER TABLE bank_connections ADD COLUMN powens_refresh_token TEXT");
  }

  // Track SCA state per account so frontend can show re-auth indicators
  try {
    await db.execute("SELECT sca_required FROM bank_accounts LIMIT 1");
  } catch {
    await db.execute("ALTER TABLE bank_accounts ADD COLUMN sca_required INTEGER NOT NULL DEFAULT 0");
  }

  // Single-use links for re-approving one bank connection. A notification is
  // opened in whatever browser the messaging app uses, which has no Konto
  // session — so a link that needs one is useless there. These carry their own
  // authority, deliberately narrow: they mint a Powens reconnect URL for one
  // connection and nothing else, and expire.
  await db.execute(`
    CREATE TABLE IF NOT EXISTS reconnect_tokens (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      token_hash TEXT NOT NULL UNIQUE,
      user_id INTEGER NOT NULL REFERENCES users(id),
      powens_connection_id TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);
  await db.execute("CREATE INDEX IF NOT EXISTS idx_reconnect_tokens_hash ON reconnect_tokens(token_hash)");

  // Accounts the user deleted on purpose. Without this a delete does not stick:
  // the provider keeps returning the account and the next sync re-inserts it.
  await db.execute(`
    CREATE TABLE IF NOT EXISTS excluded_provider_accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id),
      provider TEXT NOT NULL,
      provider_account_id TEXT,
      iban TEXT,
      name TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);
  await db.execute(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_excluded_provider_account
      ON excluded_provider_accounts(user_id, provider, provider_account_id)
  `);

  // Which Powens connection owns this account (its `id_connection`). Lets the
  // app offer one reconnect link per connection, which matters because several
  // connections can share one institution name.
  try {
    await db.execute("SELECT provider_connection_id FROM bank_accounts LIMIT 1");
  } catch {
    await db.execute("ALTER TABLE bank_accounts ADD COLUMN provider_connection_id TEXT");
  }

  // The EUR value a provider reported for a crypto holding. balance stays in
  // native token units; this is the fallback accountBalanceEur() uses for tokens
  // the price feed does not quote (PEPE, SHIB, FLR…). Production had this column
  // added by hand, so fresh databases were missing it entirely.
  try {
    await db.execute("SELECT balance_native FROM bank_accounts LIMIT 1");
  } catch {
    await db.execute("ALTER TABLE bank_accounts ADD COLUMN balance_native REAL");
  }

  // Powens institution metadata for robust bank-level grouping
  try {
    await db.execute("SELECT provider_bank_id FROM bank_accounts LIMIT 1");
  } catch {
    await db.execute("ALTER TABLE bank_accounts ADD COLUMN provider_bank_id TEXT");
  }
  try {
    await db.execute("SELECT provider_bank_name FROM bank_accounts LIMIT 1");
  } catch {
    await db.execute("ALTER TABLE bank_accounts ADD COLUMN provider_bank_name TEXT");
  }

  // Add tx_hash column to transactions for blockchain transaction dedup
  try {
    await db.execute("SELECT tx_hash FROM transactions LIMIT 1");
  } catch {
    await db.execute("ALTER TABLE transactions ADD COLUMN tx_hash TEXT");
  }
  // Always ensure the unique index exists (may have been missed in earlier deploys)
  await db.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_transactions_tx_hash ON transactions(bank_account_id, tx_hash)");

  // Add folder_path to drive_connections (stores human-readable path label)
  try {
    await db.execute("SELECT folder_path FROM drive_connections LIMIT 1");
  } catch {
    await db.execute("ALTER TABLE drive_connections ADD COLUMN folder_path TEXT");
  }

  // Which Google account a Drive connection belongs to, so one sign-in can
  // renew the other connections of that same account and no others.
  try {
    await db.execute("SELECT google_account_id FROM drive_connections LIMIT 1");
  } catch {
    await db.execute("ALTER TABLE drive_connections ADD COLUMN google_account_id TEXT");
  }

  // Add phone and address to users for profile page
  for (const col of ['phone TEXT', 'address TEXT']) {
    const name = col.split(' ')[0];
    try { await db.execute(`SELECT ${name} FROM users LIMIT 1`); } catch {
      await db.execute(`ALTER TABLE users ADD COLUMN ${col}`);
    }
  }

  // Add raw_text and extraction_method to invoice_cache for OCR results
  for (const col of ['raw_text TEXT', 'extraction_method TEXT']) {
    const name = col.split(' ')[0];
    try { await db.execute(`SELECT ${name} FROM invoice_cache LIMIT 1`); } catch {
      await db.execute(`ALTER TABLE invoice_cache ADD COLUMN ${col}`);
    }
  }

  // Add country to user_profiles
  try {
    await db.execute("SELECT country FROM user_profiles LIMIT 1");
  } catch {
    await db.execute("ALTER TABLE user_profiles ADD COLUMN country TEXT");
  }

  // Add city to user_profiles (PII cleanup task #950)
  try {
    await db.execute("SELECT city FROM user_profiles LIMIT 1");
  } catch {
    await db.execute("ALTER TABLE user_profiles ADD COLUMN city TEXT");
  }

  // PII separation: migrate name/email/phone/address from users → user_profiles
  // Create table if needed
  await db.execute(`
    CREATE TABLE IF NOT EXISTS user_profiles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      email TEXT,
      name TEXT,
      phone TEXT,
      address TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS visual_reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id),
      pdf_data BLOB NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  // Check if PII still lives in users table (real emails, not placeholders)
  const piiCheck = await db.execute(
    "SELECT COUNT(*) AS cnt FROM users WHERE email NOT LIKE '%konto.internal%'"
  );
  const piiCount = (piiCheck.rows[0] as any)?.cnt ?? 0;
  if (piiCount > 0) {
    // Copy PII from users into user_profiles (only if profile has no email yet)
    await db.execute(`
      INSERT INTO user_profiles (user_id, email, name, phone, address, created_at)
      SELECT id, email, name, phone, address, created_at FROM users
      WHERE id NOT IN (SELECT user_id FROM user_profiles WHERE email IS NOT NULL)
      ON CONFLICT(user_id) DO UPDATE SET
        email = COALESCE(excluded.email, user_profiles.email),
        name  = COALESCE(excluded.name,  user_profiles.name),
        phone = COALESCE(excluded.phone, user_profiles.phone),
        address = COALESCE(excluded.address, user_profiles.address)
    `);
    // Replace PII in users table with placeholders (keeps NOT NULL constraints valid)
    await db.execute(
      "UPDATE users SET email = 'pii_' || id || '@konto.internal', name = 'User', phone = NULL, address = NULL"
    );
  }


  // audit_log table: tracks all API access for security monitoring
  await db.execute(`
    CREATE TABLE IF NOT EXISTS audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      timestamp TEXT NOT NULL DEFAULT (datetime('now')),
      user_id INTEGER REFERENCES users(id),
      ip TEXT,
      country TEXT,
      action TEXT NOT NULL,
      resource TEXT NOT NULL,
      status INTEGER,
      details TEXT
    )
  `);
  // Per-holding history lookups are always "this holding, around this date".
  await db.execute(`
    CREATE INDEX IF NOT EXISTS idx_holding_snapshots_lookup
      ON holding_snapshots(user_id, holding_key, date)
  `);

  await db.execute(`
    CREATE INDEX IF NOT EXISTS idx_audit_log_timestamp ON audit_log(timestamp)
  `);
  await db.execute(`
    CREATE INDEX IF NOT EXISTS idx_audit_log_ip ON audit_log(ip)
  `);
  await db.execute(`
    CREATE INDEX IF NOT EXISTS idx_audit_log_user_id ON audit_log(user_id)
  `);

  // ip_blacklist table: auto and manual IP blocking
  await db.execute(`
    CREATE TABLE IF NOT EXISTS ip_blacklist (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ip TEXT NOT NULL UNIQUE,
      reason TEXT,
      blocked_at TEXT NOT NULL DEFAULT (datetime('now')),
      expires_at TEXT,
      auto INTEGER NOT NULL DEFAULT 1
    )
  `);
  await db.execute(`
    CREATE INDEX IF NOT EXISTS idx_ip_blacklist_ip ON ip_blacklist(ip)
  `);
  await db.execute(`
    CREATE INDEX IF NOT EXISTS idx_ip_blacklist_expires_at ON ip_blacklist(expires_at)
  `);

  // Ensure user_profiles rows exist for any users added after migration
  await db.execute(`
    INSERT OR IGNORE INTO user_profiles (user_id)
    SELECT id FROM users WHERE id NOT IN (SELECT user_id FROM user_profiles)
  `);

  // Date the company stopped trading (YYYY-MM-DD); NULL means active
  try {
    await db.execute("SELECT ceased_at FROM companies LIMIT 1");
  } catch {
    await db.execute("ALTER TABLE companies ADD COLUMN ceased_at TEXT");
  }

  // Add smoobu_api_key (encrypted) to user_preferences
  try {
    await db.execute("SELECT smoobu_api_key FROM user_preferences LIMIT 1");
  } catch {
    await db.execute("ALTER TABLE user_preferences ADD COLUMN smoobu_api_key TEXT");
  }

  // Add hide_crypto preference
  try {
    await db.execute("SELECT hide_crypto FROM user_preferences LIMIT 1");
  } catch {
    await db.execute("ALTER TABLE user_preferences ADD COLUMN hide_crypto INTEGER NOT NULL DEFAULT 0");
  }

  // API keys table for agent/AI access
  await db.execute(`
    CREATE TABLE IF NOT EXISTS api_keys (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      key_hash TEXT NOT NULL,
      key_prefix TEXT NOT NULL,
      name TEXT DEFAULT 'default',
      scope TEXT NOT NULL DEFAULT 'personal',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      last_used_at TEXT,
      active INTEGER NOT NULL DEFAULT 1
    )
  `);

  // Loan details and milestone notifications tables
  await db.execute(`
    CREATE TABLE IF NOT EXISTS loan_details (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id),
      bank_account_id INTEGER NOT NULL UNIQUE REFERENCES bank_accounts(id) ON DELETE CASCADE,
      loan_type TEXT NOT NULL DEFAULT 'amortizing',
      principal_amount REAL,
      start_date TEXT,
      end_date TEXT,
      duration_months INTEGER,
      installments_paid INTEGER,
      interest_rate REAL,
      monthly_payment REAL,
      insurance_monthly REAL DEFAULT 0,
      fees_total REAL DEFAULT 0,
      source TEXT NOT NULL DEFAULT 'manual',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);
  await db.execute(`
    CREATE TABLE IF NOT EXISTS loan_milestone_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id),
      bank_account_id INTEGER NOT NULL REFERENCES bank_accounts(id) ON DELETE CASCADE,
      milestone INTEGER NOT NULL,
      triggered_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(user_id, bank_account_id, milestone)
    )
  `);
  await db.execute(`
    CREATE TABLE IF NOT EXISTS oauth_states (
      state TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  // --- OAuth2 Server for ClawBox Integration ---
  try {
  await db.execute(`
    CREATE TABLE IF NOT EXISTS oauth_clients (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      redirect_uri TEXT NOT NULL,
      scopes TEXT NOT NULL DEFAULT 'openid profile email loans assets',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      active INTEGER NOT NULL DEFAULT 1
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS oauth_authorization_codes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT UNIQUE NOT NULL,
      client_id TEXT NOT NULL,
      user_id INTEGER NOT NULL,
      scope TEXT,
      code_challenge TEXT,
      code_challenge_method TEXT,
      redirect_uri TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      used INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (user_id) REFERENCES users(id)
    )
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS oauth_access_tokens (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      token_hash TEXT UNIQUE NOT NULL,
      user_id INTEGER NOT NULL,
      client_id TEXT NOT NULL,
      scope TEXT,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      active INTEGER NOT NULL DEFAULT 1,
      FOREIGN KEY (user_id) REFERENCES users(id)
    )
  `);

  // Seed ClawBox as an OAuth client (dev redirect URI)
  await db.execute({
    sql: `INSERT OR IGNORE INTO oauth_clients (client_id, name, redirect_uri, scopes) VALUES (?, ?, ?, ?)`,
    args: ['clawbox', 'ClawBox', 'http://localhost:5006/integrations/konto/connect/callback', 'openid profile email loans assets']
  });
  } catch (oauthMigrationErr) {
    console.warn('[db] OAuth migration warning (non-fatal):', oauthMigrationErr);
  }

  // Migrate fiscal_data: add fiscal_residency column and change unique constraint to (user_id, year, fiscal_residency)
  // Check if current table has the old UNIQUE(user_id, year) constraint (without fiscal_residency)
  const fiscalTableRow = await db.execute("SELECT sql FROM sqlite_master WHERE type='table' AND name='fiscal_data'");
  const fiscalSql = (fiscalTableRow.rows[0] as any)?.sql as string | undefined;
  if (fiscalSql && !fiscalSql.includes('fiscal_residency')) {
    // Table exists but missing fiscal_residency — recreate with new schema
    await db.execute(`
      CREATE TABLE IF NOT EXISTS fiscal_data_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id),
        year INTEGER NOT NULL,
        fiscal_residency TEXT NOT NULL DEFAULT 'FR',
        revenu_brut_global REAL,
        revenu_imposable REAL,
        parts_fiscales REAL NOT NULL DEFAULT 1,
        taux_marginal REAL,
        taux_moyen REAL,
        breakdown_salaries REAL,
        breakdown_lmnp REAL,
        breakdown_dividendes REAL,
        breakdown_revenus_fonciers REAL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(user_id, year, fiscal_residency)
      )
    `);
    await db.execute(`INSERT OR IGNORE INTO fiscal_data_new SELECT id, user_id, year, 'FR', revenu_brut_global, revenu_imposable, parts_fiscales, taux_marginal, taux_moyen, breakdown_salaries, breakdown_lmnp, breakdown_dividendes, breakdown_revenus_fonciers, created_at, updated_at FROM fiscal_data`);
    await db.execute(`DROP TABLE fiscal_data`);
    await db.execute(`ALTER TABLE fiscal_data_new RENAME TO fiscal_data`);
  } else if (fiscalSql && fiscalSql.includes('fiscal_residency') && !fiscalSql.includes('UNIQUE(user_id, year, fiscal_residency)')) {
    // fiscal_residency column exists but still old unique constraint — recreate
    await db.execute(`
      CREATE TABLE IF NOT EXISTS fiscal_data_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id),
        year INTEGER NOT NULL,
        fiscal_residency TEXT NOT NULL DEFAULT 'FR',
        revenu_brut_global REAL,
        revenu_imposable REAL,
        parts_fiscales REAL NOT NULL DEFAULT 1,
        taux_marginal REAL,
        taux_moyen REAL,
        breakdown_salaries REAL,
        breakdown_lmnp REAL,
        breakdown_dividendes REAL,
        breakdown_revenus_fonciers REAL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(user_id, year, fiscal_residency)
      )
    `);
    await db.execute(`INSERT OR IGNORE INTO fiscal_data_new SELECT id, user_id, year, COALESCE(fiscal_residency, 'FR'), revenu_brut_global, revenu_imposable, parts_fiscales, taux_marginal, taux_moyen, breakdown_salaries, breakdown_lmnp, breakdown_dividendes, breakdown_revenus_fonciers, created_at, updated_at FROM fiscal_data`);
    await db.execute(`DROP TABLE fiscal_data`);
    await db.execute(`ALTER TABLE fiscal_data_new RENAME TO fiscal_data`);
  }

  // Add CH/extended columns to fiscal_data if missing
  for (const col of ['deductions REAL', 'cantonal_tax REAL', 'federal_tax REAL', 'total_imposition REAL']) {
    const name = col.split(' ')[0];
    try { await db.execute(`SELECT ${name} FROM fiscal_data LIMIT 1`); } catch {
      await db.execute(`ALTER TABLE fiscal_data ADD COLUMN ${col}`);
    }
  }

  // --- Classification & recurring bills schema (issue #16) ---
  await db.execute(`
    CREATE TABLE IF NOT EXISTS category_rules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id),
      pattern TEXT NOT NULL,
      match_type TEXT NOT NULL DEFAULT 'contains',
      category TEXT NOT NULL,
      scope TEXT NOT NULL DEFAULT 'all',
      priority INTEGER NOT NULL DEFAULT 100,
      source TEXT NOT NULL DEFAULT 'user',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);
  await db.execute(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_category_rules_unique
      ON category_rules(user_id, pattern, match_type, scope, source)
  `);
  await db.execute(`
    CREATE INDEX IF NOT EXISTS idx_category_rules_user ON category_rules(user_id)
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS counterparties (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id),
      normalized_key TEXT NOT NULL,
      display_name TEXT,
      default_category TEXT,
      kind TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);
  await db.execute(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_counterparties_user_key
      ON counterparties(user_id, normalized_key)
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS recurring_series (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id),
      counterparty_id INTEGER REFERENCES counterparties(id),
      bank_account_id INTEGER REFERENCES bank_accounts(id),
      usage TEXT NOT NULL DEFAULT 'personal',
      cadence TEXT NOT NULL,
      expected_amount REAL NOT NULL DEFAULT 0,
      amount_varies INTEGER NOT NULL DEFAULT 0,
      last_seen TEXT,
      next_expected TEXT,
      status TEXT NOT NULL DEFAULT 'active',
      user_confirmed INTEGER NOT NULL DEFAULT 0,
      category TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);
  await db.execute(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_recurring_series_unique
      ON recurring_series(user_id, counterparty_id, bank_account_id)
  `);
  await db.execute(`
    CREATE INDEX IF NOT EXISTS idx_recurring_series_user ON recurring_series(user_id, usage)
  `);

  try {
    await db.execute("SELECT category_override FROM transactions LIMIT 1");
  } catch {
    await db.execute("ALTER TABLE transactions ADD COLUMN category_override TEXT");
  }
  try {
    await db.execute("SELECT counterparty_key FROM transactions LIMIT 1");
  } catch {
    await db.execute("ALTER TABLE transactions ADD COLUMN counterparty_key TEXT");
  }
  await db.execute(`
    CREATE INDEX IF NOT EXISTS idx_transactions_counterparty
      ON transactions(bank_account_id, counterparty_key)
  `);

  // --- Resync duplicates and pending transactions (issue #110) ---
  for (const [column, type] of [['sync_batch', 'TEXT'], ['coming', 'INTEGER DEFAULT 0'], ['duplicate_of', 'INTEGER'], ['extra_copy', 'INTEGER DEFAULT 0']]) {
    try {
      await db.execute(`SELECT ${column} FROM transactions LIMIT 1`);
    } catch {
      await db.execute(`ALTER TABLE transactions ADD COLUMN ${column} ${type}`);
    }
  }

  // --- Asset ROI linking (issue #18) ---
  // A transaction, a recurring series or a user category rule can point at an
  // asset. All three are nullable and additive: existing rows stay untouched.
  try {
    await db.execute("SELECT asset_id FROM transactions LIMIT 1");
  } catch {
    await db.execute("ALTER TABLE transactions ADD COLUMN asset_id INTEGER REFERENCES assets(id) ON DELETE SET NULL");
  }
  await db.execute(`
    CREATE INDEX IF NOT EXISTS idx_transactions_asset
      ON transactions(asset_id)
  `);
  try {
    await db.execute("SELECT asset_id FROM recurring_series LIMIT 1");
  } catch {
    await db.execute("ALTER TABLE recurring_series ADD COLUMN asset_id INTEGER REFERENCES assets(id) ON DELETE SET NULL");
  }
  await db.execute(`
    CREATE INDEX IF NOT EXISTS idx_recurring_series_asset
      ON recurring_series(asset_id)
  `);
  try {
    await db.execute("SELECT asset_id FROM category_rules LIMIT 1");
  } catch {
    await db.execute("ALTER TABLE category_rules ADD COLUMN asset_id INTEGER REFERENCES assets(id) ON DELETE SET NULL");
  }
  await db.execute(`
    CREATE INDEX IF NOT EXISTS idx_category_rules_asset
      ON category_rules(asset_id)
  `);

  // --- Smoobu booking ↔ bank payout matching ---
  // booking_transaction_links stores per-booking allocations (several bookings
  // can share one credit, one booking can be split over two credits).
  // smoobu_bookings caches the eligible bookings of each run so the asset
  // card can show "x/y réservations rapprochées" per period.
  await db.execute(`
    CREATE TABLE IF NOT EXISTS booking_transaction_links (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      asset_id INTEGER NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
      transaction_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
      smoobu_booking_id TEXT NOT NULL,
      channel TEXT NOT NULL,
      allocated_amount REAL NOT NULL,
      method TEXT NOT NULL DEFAULT 'single',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);
  await db.execute(`CREATE INDEX IF NOT EXISTS idx_booking_links_user ON booking_transaction_links(user_id)`);
  await db.execute(`CREATE INDEX IF NOT EXISTS idx_booking_links_asset ON booking_transaction_links(asset_id)`);
  await db.execute(`CREATE INDEX IF NOT EXISTS idx_booking_links_tx ON booking_transaction_links(transaction_id)`);
  await db.execute(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_booking_links_unique
      ON booking_transaction_links(user_id, transaction_id, smoobu_booking_id)
  `);
  await db.execute(`
    CREATE TABLE IF NOT EXISTS smoobu_bookings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      asset_id INTEGER NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
      smoobu_booking_id TEXT NOT NULL,
      apartment_id TEXT,
      channel TEXT,
      booking_type TEXT,
      arrival TEXT,
      departure TEXT,
      expected_payout REAL NOT NULL DEFAULT 0,
      matched INTEGER NOT NULL DEFAULT 0,
      fetched_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);
  await db.execute(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_smoobu_bookings_unique
      ON smoobu_bookings(user_id, smoobu_booking_id)
  `);
  await db.execute(`
    CREATE INDEX IF NOT EXISTS idx_smoobu_bookings_asset_dep
      ON smoobu_bookings(asset_id, departure)
  `);
  // Manual asset links/unlinks on transactions. A row with asset_id NULL is an
  // explicit unlink; the matcher must never create a link or set asset_id for
  // overridden transactions, and manual links survive re-runs.
  await db.execute(`
    CREATE TABLE IF NOT EXISTS transaction_asset_overrides (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      transaction_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
      asset_id INTEGER REFERENCES assets(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);
  await db.execute(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_tx_asset_overrides_unique
      ON transaction_asset_overrides(user_id, transaction_id)
  `);
  // Last matching attempt/result per user, used for the 24h staleness check
  // and to surface background failures in the UI.
  await db.execute(`
    CREATE TABLE IF NOT EXISTS booking_match_status (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      last_run_at TEXT,
      last_attempt_at TEXT,
      last_status TEXT,
      last_error TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);
  // Cross-process per-user lock so concurrent matching runs serialize instead
  // of racing on the booking links unique constraint.
  await db.execute(`
    CREATE TABLE IF NOT EXISTS booking_match_locks (
      user_id INTEGER PRIMARY KEY,
      token TEXT NOT NULL,
      locked_until TEXT NOT NULL
    )
  `);

  // Converge system category rules for every user to the current in-code
  // SYSTEM_RULES (insert missing, update changed, delete obsolete) so existing
  // users pick up rule changes automatically on deploy.
  const users = await db.execute(`SELECT id FROM users`);
  for (const userRow of users.rows as any[]) {
    await syncSystemRules(db, Number(userRow.id));
  }

  // Year-end documents of a company (comptes annuels, PV, reports) and what was
  // read from them. The PDF itself is not kept: either it stays in the user's
  // Drive (drive_file_id) or only the figures remain.
  await db.execute(`CREATE TABLE IF NOT EXISTS fiscal_documents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    company_id INTEGER REFERENCES companies(id) ON DELETE CASCADE,
    fiscal_year INTEGER,
    doc_type TEXT NOT NULL,
    source TEXT NOT NULL,
    drive_file_id TEXT,
    filename TEXT,
    extracted TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`);
  await db.execute('CREATE INDEX IF NOT EXISTS idx_fiscal_documents_user ON fiscal_documents(user_id, company_id, fiscal_year)');

  // Retirement documents: what was read from them, and a picture of each page. Both
  // are encrypted: they carry a name, a social insurance number and a salary.
  await db.execute(`CREATE TABLE IF NOT EXISTS pension_documents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    country TEXT NOT NULL,
    effective_on TEXT NOT NULL,
    identity TEXT NOT NULL DEFAULT '',
    extracted TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (user_id, country, effective_on, identity)
  )`);
  await db.execute(`CREATE TABLE IF NOT EXISTS pension_document_pages (
    document_id INTEGER NOT NULL REFERENCES pension_documents(id) ON DELETE CASCADE,
    page INTEGER NOT NULL,
    image TEXT NOT NULL,
    PRIMARY KEY (document_id, page)
  )`);

  // The AI provider a user connected. Kept out of user_preferences, which is
  // returned whole by the API. api_key is encrypted; key_hint is its last 4 characters.
  await db.execute(`CREATE TABLE IF NOT EXISTS ai_settings (
    user_id INTEGER PRIMARY KEY REFERENCES users(id),
    provider TEXT NOT NULL,
    model TEXT,
    api_key TEXT NOT NULL,
    key_hint TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    effort TEXT
  )`);
  try {
    await db.execute('SELECT effort FROM ai_settings LIMIT 1');
  } catch {
    await db.execute('ALTER TABLE ai_settings ADD COLUMN effort TEXT');
  }

  // AI insights: one row per generation the user asked for, and the expenses they marked as normal.
  await db.execute(`CREATE TABLE IF NOT EXISTS ai_insights (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id),
    scope TEXT NOT NULL,
    month TEXT NOT NULL,
    created_at TEXT NOT NULL,
    source TEXT NOT NULL,
    fallback_reason TEXT,
    provider TEXT,
    model TEXT,
    duration_ms INTEGER,
    input_tokens INTEGER,
    output_tokens INTEGER,
    total_tokens INTEGER,
    payload TEXT NOT NULL
  )`);
  await db.execute('CREATE INDEX IF NOT EXISTS idx_ai_insights_user ON ai_insights(user_id, scope, month)');
  await db.execute(`CREATE TABLE IF NOT EXISTS ai_insight_dismissals (
    user_id INTEGER NOT NULL REFERENCES users(id),
    transaction_id INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (user_id, transaction_id)
  )`);

  // Financial calendar (issue #71): the user's edits of the built-in deadline
  // templates, their own events and their done-marks. company_id 0 = personal.
  await db.execute(`CREATE TABLE IF NOT EXISTS calendar_templates (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    template_key TEXT NOT NULL,
    company_id INTEGER NOT NULL DEFAULT 0,
    label TEXT NOT NULL DEFAULT '',
    months TEXT NOT NULL,
    day INTEGER NOT NULL,
    amount REAL,
    enabled INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (user_id, template_key, company_id)
  )`);
  // company_id is not a foreign key, so deleting a company is never blocked.
  await db.execute(`CREATE TABLE IF NOT EXISTS calendar_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    company_id INTEGER,
    title TEXT NOT NULL,
    date TEXT NOT NULL,
    amount REAL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`);
  await db.execute('CREATE INDEX IF NOT EXISTS idx_calendar_events_user ON calendar_events(user_id, date)');
  await db.execute(`CREATE TABLE IF NOT EXISTS calendar_marks (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    event_key TEXT NOT NULL,
    done INTEGER,
    date TEXT,
    amount REAL,
    PRIMARY KEY (user_id, event_key)
  )`);

  // Transaction tags: a link is a choice made on one payment (state 0 = kept off
  // despite a rule); a rule covers every payment alike.
  await db.execute(`CREATE TABLE IF NOT EXISTS transaction_tags (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL COLLATE NOCASE,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (user_id, name)
  )`);
  await db.execute(`CREATE TABLE IF NOT EXISTS transaction_tag_links (
    transaction_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
    tag_id INTEGER NOT NULL REFERENCES transaction_tags(id) ON DELETE CASCADE,
    state INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (transaction_id, tag_id)
  )`);
  await db.execute('CREATE INDEX IF NOT EXISTS idx_transaction_tag_links_tag ON transaction_tag_links(tag_id)');
  await db.execute(`CREATE TABLE IF NOT EXISTS transaction_tag_rules (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tag_id INTEGER NOT NULL REFERENCES transaction_tags(id) ON DELETE CASCADE,
    match_key TEXT NOT NULL,
    direction INTEGER NOT NULL,
    amount REAL,
    state INTEGER NOT NULL DEFAULT 1
  )`);
  await db.execute('CREATE INDEX IF NOT EXISTS idx_transaction_tag_rules_tag ON transaction_tag_rules(tag_id)');

  // Generic key-value cache table (survives Vercel cold starts)
  await db.execute(`CREATE TABLE IF NOT EXISTS kv_cache (
    key TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`);
}

const SCHEMA_VERSION_KEY = 'schema_version';

/**
 * Create and migrate the schema, at most once per deployed version.
 *
 * The migrations are about a hundred sequential round trips, which every
 * serverless cold start used to repeat while the user waited. The version that
 * last completed them is stored, so later cold starts cost one read. Without a
 * version (local dev, tests) they always run.
 */
export async function prepareDatabase(version?: string): Promise<void> {
  if (version) {
    try {
      const row = await db.execute({ sql: 'SELECT data FROM kv_cache WHERE key = ?', args: [SCHEMA_VERSION_KEY] });
      if (row.rows[0]?.data === version) return;
    } catch {
      // No kv_cache table yet: a new database, so migrate.
    }
  }
  await initDatabase();
  await migrateDatabase();
  if (version) {
    await db.execute({
      sql: 'INSERT OR REPLACE INTO kv_cache (key, data, updated_at) VALUES (?, ?, ?)',
      args: [SCHEMA_VERSION_KEY, version, new Date().toISOString()],
    });
  }
}

/** Marks a login whose account was deleted. Hashed: it says nothing about the person. */
export const deletedLoginKey = (clerkId: string) => `deleted_login:${createHash('sha256').update(clerkId).digest('hex')}`;

// Find or create user by Clerk ID. On first login, migrates existing user_id=1 data.
export async function ensureUser(clerkId: string): Promise<number> {
  // Try to find existing user with this clerk_id
  const existing = await db.execute({ sql: 'SELECT id FROM users WHERE clerk_id = ?', args: [clerkId] });
  if (existing.rows.length > 0) {
    const userId = existing.rows[0].id as number;
    // Ensure user_profiles row exists (guard for users created before PII separation)
    await db.execute({
      sql: 'INSERT OR IGNORE INTO user_profiles (user_id) VALUES (?)',
      args: [userId]
    });
    return userId;
  }

  // Check if there's a legacy user (id=1) without a clerk_id — migrate it
  const legacy = await db.execute({ sql: 'SELECT id FROM users WHERE id = 1 AND clerk_id IS NULL', args: [] });
  if (legacy.rows.length > 0) {
    await db.execute({ sql: 'UPDATE users SET clerk_id = ? WHERE id = 1', args: [clerkId] });
    await db.execute({ sql: 'INSERT OR IGNORE INTO user_profiles (user_id) VALUES (1)', args: [] });
    return 1;
  }

  // A page still open when the account was deleted carries a valid token for a
  // little longer: it must not bring the account back.
  const deleted = await db.execute({ sql: 'SELECT 1 FROM kv_cache WHERE key = ?', args: [deletedLoginKey(clerkId)] });
  if (deleted.rows.length > 0) {
    throw new HTTPException(401, { res: Response.json({ error: 'Unauthorized' }, { status: 401 }) });
  }

  // Create new user (PII placeholder in users; real data goes in user_profiles)
  const ins = await db.execute({
    sql: 'INSERT INTO users (email, name, role, clerk_id) VALUES (?, ?, ?, ?)',
    args: [`pii_new_${clerkId}@konto.internal`, 'User', 'user', clerkId]
  });
  const userId = Number(ins.lastInsertRowid);
  // Create empty profile row — caller can populate name/email from Clerk data later
  await db.execute({
    sql: 'INSERT OR IGNORE INTO user_profiles (user_id) VALUES (?)',
    args: [userId]
  });
  return userId;
}

export default db;
