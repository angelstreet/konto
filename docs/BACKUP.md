# Konto Database Backup

Owner: Pika
Scope: Disaster recovery for Konto's Turso database
Canonical: `~/shared/projects/konto/docs/BACKUP.md`
Last Reviewed: 2026-12-29

---

## Overview

Daily automated backups of the Konto Turso database (`konto-angelstreet`), stored locally on the VM with 7-day rolling retention.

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


## Backup Location

```
~/shared/projects/konto/backups/konto-YYYY-MM-DD.sqlite
```

## Schedule

Daily at **03:00** via cron (managed in konto project, not openclaw workspace).

```cron
0 3 * * * /home/jndoye/.nvm/versions/node/v22.22.0/bin/node /home/jndoye/shared/projects/konto/scripts/backup-konto.cjs >> /home/jndoye/shared/projects/konto/backups/backup.log 2>&1
```

## Usage

### List available backups

```bash
source ~/.openclaw/secrets/turso.env
export TURSO_KONTO_URL TURSO_KONTO_TOKEN
node scripts/restore-konto.cjs
```

### Restore (append mode)

```bash
source ~/.openclaw/secrets/turso.env
export TURSO_KONTO_URL TURSO_KONTO_TOKEN
node scripts/restore-konto.cjs 2026-03-29
```

### Manual backup (one-off)

```bash
source ~/.openclaw/secrets/turso.env
export TURSO_KONTO_URL TURSO_KONTO_TOKEN
node scripts/backup-konto.cjs
```

## Restore Modes

**Append mode (default):** SQL statements from the backup are executed against
the live DB in restore order (schema, rows parents-first, indexes/views/triggers).
Existing data is preserved; duplicate rows and schema objects (`UNIQUE` /
`already exists` errors) are skipped. Any other error, including a foreign key
violation, is reported, counted, and makes the command exit with a non-zero
status. The summary line is `Done. Executed: N, Skipped: N, Errors: N`.

**Full restore:** Requires manual DB reset via Turso console first, then run append restore. Contact Pika for this.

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

## Secrets Required

| Variable | Source |
|----------|--------|
| `TURSO_KONTO_URL` | `~/.openclaw/secrets/turso.env` |
| `TURSO_KONTO_TOKEN` | `~/.openclaw/secrets/turso.env` |

## Limitations

- **Append-only restore** — does not delete data newer than the backup
- **No off-VM copy** — backups live on the VM disk only
- **No cross-region redundancy** — if VM disk is lost, backups are lost
- Consider adding off-VM backup (S3, GitHub releases, etc.) for stronger DR

## Troubleshooting

| Issue | Fix |
|-------|-----|
| `TURSO_KONTO_URL or TURSO_KONTO_TOKEN not set` | Source secrets: `source ~/.openclaw/secrets/turso.env` |
| `MODULE_NOT_FOUND` on `@libsql/client` | Run from konto root: `cd ~/shared/projects/konto && node scripts/...` |
| Backup file < 1 KB | Check `backups/backup.log` for errors |
| Restore reports foreign key errors | Should not happen: rows are inserted parents-first and foreign key errors are no longer skipped. Check for a conflicting row added after the backup or a schema change; fix that row before re-restoring. |
