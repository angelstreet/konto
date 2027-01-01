# Konto Database Backup

Last reviewed: 2027-01-01

## Overview

Two separate things protect the hosted database (Turso, AWS `eu-west-1`, Ireland):

- **Turso's own restore.** Turso can recreate the database as it was at an earlier moment. How far back depends on the
  plan: 1 day on Free, 10 on Developer, 30 on Scaler, 90 on Pro (checked 2027-01-01). It restores into a *new*
  database, so `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` must then be changed on Vercel. It is lost with the Turso account.
- **The scripts below**, which write a copy you keep yourself. **Nothing in this repository runs them on a schedule**:
  whoever hosts Konto sets that up.

Keep `DB_ENCRYPTION_KEY` somewhere safe and apart from the backups. Without it, the encrypted columns of any backup
cannot be read.

## Backup Scripts

| File | Purpose |
|------|---------|
| `scripts/backup-konto.cjs` | Dump Turso DB to local SQL file |
| `scripts/restore-konto.cjs` | List backups / append restore from local SQL file |
| `scripts/backup-sql.cjs` | Shared dump/restore ordering and SQL parsing helpers |

## Backup Format and Ordering

A backup file is a plain SQL text dump (`.sqlite` extension kept for
compatibility). It is written in restore order:

1. `CREATE TABLE` statements, referenced tables first (foreign keys)
2. `INSERT` rows, parent tables before child tables
3. `CREATE INDEX` / `CREATE VIEW` / `CREATE TRIGGER` statements, after the rows
   (so triggers do not fire during a restore)

`restore-konto.cjs` re-orders statements itself before executing them, so
backup files written before this ordering also restore into an empty database
in one pass. Internal `sqlite_sequence` statements are ignored.


## Location and retention

Files go to `backups/konto-YYYY-MM-DD.sqlite`, or to the folder in `KONTO_BACKUP_DIR`. Files older than 7 days are
deleted at each run. The file is **not encrypted**: it holds names, balances and transactions in clear text. Keep the
folder private, and encrypt a file before it leaves the machine.

## Usage

Set `TURSO_KONTO_URL` and `TURSO_KONTO_TOKEN` (the values of `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN`), then:

```bash
node scripts/backup-konto.cjs               # write a backup
node scripts/restore-konto.cjs              # list backups
node scripts/restore-konto.cjs 2026-03-29   # restore one into the database in TURSO_KONTO_URL
```

Daily at 03:00, with cron, from a file only you can read that sets the two variables:

```cron
0 3 * * * . /path/to/turso.env && cd /path/to/konto && node scripts/backup-konto.cjs >> backups/backup.log 2>&1
```

## Test a restore

Do this regularly: restore into an empty local file, never into the live database.

```bash
TURSO_KONTO_URL=file:/tmp/restore-test.db node scripts/restore-konto.cjs 2026-03-29
```

The last line must say `Errors: 0`. Delete the test file afterwards.

## Restore Modes

**Append mode (default):** SQL statements from the backup are executed against
the live DB in restore order (schema, rows parents-first, indexes/views/triggers).
Existing data is preserved; duplicate rows and schema objects (`UNIQUE` /
`already exists` errors) are skipped. Any other error, including a foreign key
violation, is reported, counted, and makes the command exit with a non-zero
status. The summary line is `Done. Executed: N, Skipped: N, Errors: N`.

**Full restore:** create an empty database, restore into it, then point the app at it.

## Verification

After any restore, spot-check key data:

```bash
# Backup files are SQL text, not binary SQLite databases
head -5 backups/konto-2026-03-29.sqlite

# Check it contains expected tables
grep -c '^CREATE TABLE' backups/konto-2026-03-29.sqlite

# Run the dump/restore ordering tests
npx vitest run tests/unit/backup-restore.test.ts
```

## Limitations

- **Append-only restore** — does not delete data newer than the backup
- **One copy** — files stay on the machine that runs the script; copy them elsewhere, encrypted

## Troubleshooting

| Issue | Fix |
|-------|-----|
| `TURSO_KONTO_URL or TURSO_KONTO_TOKEN not set` | Set and `export` both variables |
| `MODULE_NOT_FOUND` on `@libsql/client` | Run from konto root: `node scripts/...` |
| Backup file < 1 KB | Check `backups/backup.log` for errors |
| Restore reports foreign key errors | Should not happen: rows are inserted parents-first and foreign key errors are no longer skipped. Check for a conflicting row added after the backup or a schema change; fix that row before re-restoring. |
