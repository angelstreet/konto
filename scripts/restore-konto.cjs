/**
 * restore-konto.cjs — Restore Konto DB from local backup (append mode)
 * Usage: node scripts/restore-konto.cjs [YYYY-MM-DD]
 *
 * Statements are replayed in restore order (tables, rows parents-first,
 * indexes/views/triggers), so both new and older unordered backups restore.
 * Duplicate rows and schema objects are skipped; foreign key violations and
 * other errors are reported and make the command exit non-zero.
 */
const { createClient } = require('../node_modules/@libsql/client/lib-cjs/node.js');
const fs = require('fs');
const path = require('path');
const { restoreSql } = require('./backup-sql.cjs');

function isLocalUrl(url) {
  return /^(file:|:memory:)/i.test(String(url || ''));
}

function backupDir() {
  return process.env.KONTO_BACKUP_DIR
    ? path.resolve(process.env.KONTO_BACKUP_DIR)
    : path.resolve(__dirname, '..', 'backups');
}

async function main() {
  const dir = backupDir();
  const dateArg = process.argv[2];

  if (!dateArg) {
    if (!fs.existsSync(dir)) {
      console.error('No backups directory:', dir);
      process.exitCode = 1;
      return;
    }
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sqlite')).sort().reverse();
    console.log('Backups:');
    for (const f of files) {
      const s = fs.statSync(path.join(dir, f));
      console.log(`  ${f} (${(s.size / 1024).toFixed(1)} KB, ${s.mtime.toISOString().slice(0, 10)})`);
    }
    return;
  }

  const TURSO_URL = process.env.TURSO_KONTO_URL;
  const TURSO_TOKEN = process.env.TURSO_KONTO_TOKEN;
  if (!TURSO_URL || (!TURSO_TOKEN && !isLocalUrl(TURSO_URL))) {
    console.error('Missing env');
    process.exit(1);
  }

  const fpath = path.join(dir, `konto-${dateArg}.sqlite`);
  if (!fs.existsSync(fpath)) { console.error('Not found:', fpath); process.exit(1); }

  const sql = fs.readFileSync(fpath, 'utf8');
  const client = createClient({ url: TURSO_URL, authToken: TURSO_TOKEN });
  let stats;
  try {
    stats = await restoreSql(client, sql);
  } finally {
    try { await client.close(); } catch {}
  }
  console.log(`Done. Executed: ${stats.executed}, Skipped: ${stats.skipped}, Errors: ${stats.errors}`);
  if (stats.errors > 0) process.exitCode = 1;
}

if (require.main === module) {
  main().catch((err) => { console.error('FAIL:', err.message); process.exit(1); });
}

module.exports = { main };
