/**
 * backup-konto.cjs — Konto Turso DB backup (CJS)
 * Cron: 0 3 * * * node /home/jndoye/shared/projects/konto/scripts/backup-konto.cjs
 *
 * The dump is ordered so restore-konto.cjs can replay it into an empty
 * database in one pass: tables and rows parents-first (foreign keys), then
 * indexes, views and triggers.
 */
const { createClient } = require('../node_modules/@libsql/client/lib-cjs/node.js');
const fs = require('fs');
const path = require('path');
const { dumpDatabase } = require('./backup-sql.cjs');

const RETENTION_DAYS = 7;

function ts() { return new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19); }

function isLocalUrl(url) {
  return /^(file:|:memory:)/i.test(String(url || ''));
}

async function main() {
  const TURSO_URL = process.env.TURSO_KONTO_URL;
  const TURSO_TOKEN = process.env.TURSO_KONTO_TOKEN;
  if (!TURSO_URL || (!TURSO_TOKEN && !isLocalUrl(TURSO_URL))) {
    console.error('Missing env');
    process.exit(1);
  }

  const BACKUP_DIR = process.env.KONTO_BACKUP_DIR
    ? path.resolve(process.env.KONTO_BACKUP_DIR)
    : path.resolve(__dirname, '..', 'backups');
  fs.mkdirSync(BACKUP_DIR, { recursive: true });

  const dateStr = new Date().toISOString().slice(0, 10);
  const backupFile = path.join(BACKUP_DIR, `konto-${dateStr}.sqlite`);
  const tmpFile = path.join(BACKUP_DIR, `.konto-${Date.now()}.sqlite`);
  const client = createClient({ url: TURSO_URL, authToken: TURSO_TOKEN });

  console.log(`[${ts()}] Backup start`);

  let dump;
  try {
    dump = await dumpDatabase(client);
  } finally {
    try { await client.close(); } catch {}
  }

  try {
    fs.writeFileSync(tmpFile, dump);
    fs.renameSync(tmpFile, backupFile);
  } catch (err) {
    try { fs.unlinkSync(tmpFile); } catch {}
    throw err;
  }
  const stat = fs.statSync(backupFile);
  console.log(`  Written: ${path.basename(backupFile)} (${(stat.size / 1024).toFixed(1)} KB)`);

  // Cleanup old
  const cutoff = Date.now() - RETENTION_DAYS * 86400000;
  for (const f of fs.readdirSync(BACKUP_DIR)) {
    if (f.startsWith('.') || !f.endsWith('.sqlite')) continue;
    if (fs.statSync(path.join(BACKUP_DIR, f)).mtimeMs < cutoff) {
      fs.unlinkSync(path.join(BACKUP_DIR, f));
      console.log(`  Removed: ${f}`);
    }
  }

  const files = fs.readdirSync(BACKUP_DIR).filter((f) => f.endsWith('.sqlite')).sort();
  console.log(`  Backups: ${files.join(', ')}`);
  console.log(`[${ts()}] Done.`);
}

if (require.main === module) {
  main().catch((err) => { console.error('FAIL:', err.message); process.exit(1); });
}

module.exports = { main };
