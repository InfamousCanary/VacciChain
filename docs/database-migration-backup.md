# Database Migration and Backup Guide

This guide is for contributors who need to upgrade the database schema, take or verify backups, or restore a database. It covers the staging migration workflow, backup schedules and retention, restore verification, and the tested recovery objectives (RPO/RTO).

Related documents:

- [Restore procedure](restore_procedure.md) — step-by-step restore runbook
- [Staging environment](staging-environment.md) — how to stand up a staging stack
- [Deployment guide](deployment.md) — task definition and rollout process
- [`backend/src/indexer/db.js`](../backend/src/indexer/db.js) — schema definition and migration runner

---

## 1. Schema Migrations

### 1.1 How migrations work

The backend runs idempotent migrations on startup. The migration logic lives in `backend/src/indexer/db.js`:

- A `schema_version` table tracks the applied schema version.
- `REQUIRED_TABLES` lists the tables the application expects to exist.
- On boot, the backend creates any missing tables/indexes and advances `schema_version` to the current version. Running the migration twice is a no-op.

Because migrations are idempotent and run at startup, there is no separate migration CLI. Deploying a new backend image against an existing database performs the upgrade.

> **Important:** Migrations are forward-only and additive. Never edit an already-released migration in place; add a new idempotent step instead.

### 1.2 Pre-migration checks

Before migrating a copy of production in staging:

1. **Provision a staging copy.** Follow [staging-environment.md](staging-environment.md) and restore the latest production backup into the staging database (see [Section 3](#3-restore-verification)).
2. **Verify integrity.**
   ```bash
   sqlite3 /path/to/staging.db "PRAGMA integrity_check;"
   ```
   Expected output: `ok`.
3. **Record the current schema version.**
   ```bash
   sqlite3 /path/to/staging.db "SELECT version FROM schema_version;"
   ```
   Note this value; you will compare against it after migration.
4. **Confirm expected tables exist.**
   ```bash
   sqlite3 /path/to/staging.db ".tables"
   ```
   Compare against `REQUIRED_TABLES` in `backend/src/indexer/db.js`.
5. **Take a pre-migration backup.** Even in staging, snapshot the database file before starting the new backend:
   ```bash
   cp /path/to/staging.db /path/to/staging.db.pre-migration.$(date +%Y%m%d%H%M%S)
   ```
   Or run `backup/backup.sh` against the staging database if configured.

### 1.3 Running the migration

1. Deploy the new backend image to staging (see [deployment.md](deployment.md)).
2. Start the backend. On startup it runs the idempotent migrations from `backend/src/indexer/db.js`.
3. Watch the startup logs for migration messages and confirm there are no errors.
4. Restart the backend a second time to confirm the migration is idempotent (no errors, no duplicate work).

### 1.4 Post-migration verification

Run these queries against the staging database:

```bash
# Integrity
sqlite3 /path/to/staging.db "PRAGMA integrity_check;"

# Schema version advanced as expected
sqlite3 /path/to/staging.db "SELECT version FROM schema_version;"

# All required tables present
sqlite3 /path/to/staging.db ".tables"

# Row counts are non-zero for populated tables
sqlite3 /path/to/staging.db "SELECT COUNT(*) FROM <table_name>;"
```

Then run the API smoke test:

```bash
curl -fsS http://localhost:8001/analytics/rates
```

A `200` response with valid JSON confirms the migrated schema is readable by the application.

### 1.5 Rollback

If the migration fails or verification does not pass:

1. **Stop the new backend** (scale the staging service to zero or stop the task).
2. **Restore the pre-migration backup:**
   ```bash
   cp /path/to/staging.db.pre-migration.<timestamp> /path/to/staging.db
   ```
   If you used `backup/backup.sh`, restore from the corresponding S3 object per [restore_procedure.md](restore_procedure.md).
3. **Roll back the task definition** to the previous revision (see [deployment.md](deployment.md)).
4. **Restart the previous backend** and re-run the verification queries in [Section 1.4](#14-post-migration-verification) to confirm the database is healthy at the prior schema version.

---

## 2. Backups

### 2.1 Schedule and retention

Backups are handled by `backup/backup.sh`:

- **Schedule:** daily.
- **Retention:** controlled by `RETENTION_DAYS`, default `30`. Backups older than `RETENTION_DAYS` are pruned.
- **Encryption:** backups uploaded to S3 use server-side encryption with `AES256`.
- **Integrity:** each backup is integrity-checked (`PRAGMA integrity_check`) before upload.
- **Metrics:** backup runs emit Prometheus metrics (success/failure, duration, size) for alerting and dashboards.

### 2.2 Running a backup manually

```bash
RETENTION_DAYS=30 ./backup/backup.sh
```

Set the S3 bucket and credentials via the environment variables documented in the script header. Do not commit credentials.

### 2.3 Testing the backup pipeline

`backup/test_backup.sh` exercises the backup and restore path end to end against a temporary database. Run it after changing `backup/backup.sh` or the schema:

```bash
./backup/test_backup.sh
```

A passing run confirms the backup is created, integrity-checked, uploaded, and restorable.

---

## 3. Restore Verification

Use this checklist after any restore (staging or production). The full runbook is in [restore_procedure.md](restore_procedure.md).

- [ ] **Integrity check passes**
  ```bash
  sqlite3 /path/to/restored.db "PRAGMA integrity_check;"
  ```
  Expected: `ok`.
- [ ] **Expected tables exist** — `.tables` matches `REQUIRED_TABLES` in `backend/src/indexer/db.js`.
- [ ] **Row counts are non-zero** for populated tables:
  ```bash
  sqlite3 /path/to/restored.db "SELECT COUNT(*) FROM <table_name>;"
  ```
- [ ] **Checksum matches** the backup artifact:
  ```bash
  sha256sum /path/to/restored.db
  ```
  Compare against the SHA-256 recorded at backup time.
- [ ] **Indexed-ledger hash/chain verification** passes (run the ledger verification routine against the restored database and confirm the chain is intact).
- [ ] **API smoke test passes:**
  ```bash
  curl -fsS http://localhost:8001/analytics/rates
  ```
  Expected: `200` with valid JSON.

Record the results in the template below.

---

## 4. Recovery Objectives (RPO / RTO)

| Objective | Target | Basis |
|-----------|--------|-------|
| **RPO** (Recovery Point Objective) | **≤ 24 hours** | Daily backups via `backup/backup.sh`; worst-case data loss is one backup interval. |
| **RTO** (Recovery Time Objective) | **≤ 2 hours** | Time to provision, restore, verify, and bring the service back up. |

### 4.1 Test methodology

RPO/RTO are validated by a restore drill:

1. Take a fresh backup with `backup/backup.sh` (or use the latest daily backup).
2. Record the backup timestamp (this defines the RPO boundary).
3. Start a timer and restore the backup into a clean environment following [restore_procedure.md](restore_procedure.md).
4. Run the full [restore verification checklist](#3-restore-verification).
5. Stop the timer when the API smoke test passes. Elapsed time is the measured RTO.
6. Confirm the restored data is no older than the RPO target (≤ 24h).

### 4.2 Last test

- **Date of last test:** _TBD — record the date of the most recent successful drill._
- **Measured RPO:** _TBD_
- **Measured RTO:** _TBD_
- **Result:** _TBD (Pass/Fail)_

### 4.3 Results-recording template

Copy this block into the drill record (or the PR/issue for the drill):

```markdown
### Restore Drill — YYYY-MM-DD

- Operator:
- Backup artifact / timestamp:
- Environment:
- Restore start time:
- Smoke test pass time:
- Measured RTO:
- Measured RPO:
- Integrity check: ok / fail
- Tables & row counts verified: yes / no
- SHA-256 match: yes / no
- Ledger hash/chain verified: yes / no
- API smoke test (`/analytics/rates`): pass / fail
- Notes:
```

---

## 5. Quick Reference

| Task | Command / Location |
|------|--------------------|
| Migration runner | `backend/src/indexer/db.js` (runs on backend startup) |
| Schema version table | `schema_version` |
| Required tables | `REQUIRED_TABLES` in `backend/src/indexer/db.js` |
| Backup script | `backup/backup.sh` |
| Backup test | `backup/test_backup.sh` |
| Retention default | `RETENTION_DAYS=30` |
| Encryption | S3 SSE `AES256` |
| Restore runbook | [restore_procedure.md](restore_procedure.md) |
| Staging setup | [staging-environment.md](staging-environment.md) |
| Deployment | [deployment.md](deployment.md) |
| Smoke test | `curl http://localhost:8001/analytics/rates` |
| RPO / RTO targets | ≤ 24h / ≤ 2h |