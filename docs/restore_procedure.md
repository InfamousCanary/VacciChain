# Analytics Database Restore Procedure

This document outlines the procedure to restore the analytics database (SQLite) from an S3 backup. The backup system automatically creates daily copies of the database to S3.

> **Related guides:** For schema upgrades, the backup schedule/retention policy, and the full migration workflow, see the consolidated guide in [`docs/database-migration-backup.md`](./database-migration-backup.md). This document covers restore, drills, and recovery objectives; the two documents are kept in sync.

## Prerequisites
- Access to the S3 bucket where backups are stored (`S3_BUCKET_NAME`).
- AWS CLI installed locally, or access to the AWS Console.
- Access to the server running the Docker containers.

## Step-by-Step Restore Guide

### 1. Identify the Backup File
First, locate the desired backup file in S3. The files are named with timestamps: `vaccichain_YYYYMMDD_HHMMSS.db`.
If using the AWS CLI:
```bash
aws s3 ls s3://<S3_BUCKET_NAME>/
```
Identify the file you want to restore (e.g., `vaccichain_20231027_000000.db`).

### 2. Download the Backup
Download the selected backup to your server:
```bash
aws s3 cp s3://<S3_BUCKET_NAME>/vaccichain_20231027_000000.db ./vaccichain.db
```

### 3. Stop the Backend Service
Before replacing the database, you must stop the `backend` service to prevent any in-memory state from overwriting the restored file.
```bash
docker compose stop backend
```

### 4. Replace the Database File
Docker volumes in this project are typically stored in the local filesystem, or managed directly by Docker.
You can replace the file within the volume using a temporary container. Run the following command from the root of your VacciChain directory:

```bash
docker run --rm -v vaccichain_db:/data -v $(pwd):/backup alpine cp /backup/vaccichain.db /data/vaccichain.db
```
*(Note: Ensure that the downloaded `vaccichain.db` is in the directory where you run this command).*

### 5. Restart the Backend Service
Once the file is replaced, restart the backend service:
```bash
docker compose start backend
```

### 6. Verify the Restore
You can verify the restore by checking the logs of the `backend` container or by accessing the analytics API endpoints to confirm the data reflects the restored backup state.
```bash
docker compose logs -f backend
```
And then checking:
`curl http://localhost:8001/analytics/rates`

## Backup Integrity Checks
Before relying on any backup for a restore (including drills), confirm it passed the automated integrity checks. Backup jobs emit success/failure metrics and validate that each archive is complete, readable, and encrypted; an alert fires when an expected backup is missing or invalid. If a backup has not passed these checks, do not use it for a restore — select the most recent backup that did.

## Backup Schedule and Retention Policy

The backup implementation lives in `backup/backup.sh`, and its automated tests live in `backup/test_backup.sh`. Run `backup/test_backup.sh` after any change to the backup script to confirm the integrity checks still pass.

### Schedule
- **Daily full backup**: `backup/backup.sh` runs once per day (scheduled via cron / the deployment job) and uploads `vaccichain_YYYYMMDD_HHMMSS.db` to `s3://<S3_BUCKET_NAME>/`.
- **Integrity check**: each run validates the archive is complete, readable, and encrypted, and emits success/failure metrics. A missing or invalid backup raises an alert.
- **Restore drill**: monthly, first business week (see [Scheduled Restore Drills](#scheduled-restore-drills)).

### Retention
- **Daily backups**: retained for 30 days.
- **Monthly backups**: the last backup of each month is retained for 12 months.
- **Protected records** (recovery checkpoints, audit logs, backup catalog) are exempt from purge — see [Retention and Purge Interaction with Recovery](#retention-and-purge-interaction-with-recovery).

The exact retention windows are configured in `backup/backup.sh`; if you change them there, update this section and `docs/database-migration-backup.md` in the same change.

## Schema Migration (Staging First)

Schema upgrades must be rehearsed against a copy of the current production schema in staging before touching production. The full procedure — including how to take a pre-migration backup, apply migrations, and roll back — is documented in [`docs/database-migration-backup.md`](./database-migration-backup.md). In short:

1. Take a fresh backup with `backup/backup.sh` and confirm it passes the integrity checks.
2. Restore that backup into an isolated staging environment (same steps as the drill below).
3. Apply the schema migration in staging and run the [Post-Restore Validation](#post-restore-validation) checks.
4. Only after staging validation passes, schedule the production migration with a rollback plan that restores the pre-migration backup.

## Retention and Purge Interaction with Recovery

Automated retention/purge jobs run on a schedule and delete off-chain data that has exceeded its retention period (see the data retention policy for data classes and periods). These jobs must **never** delete records required for recovery or audit.

### Protected Records
The following records are exempt from automated purge and must survive any retention job:
- **Recovery checkpoints**: backup manifests, restore checkpoints, and the metadata needed to identify and validate a backup (e.g. `vaccichain_YYYYMMDD_HHMMSS.db` entries and their checksums).
- **Audit logs**: entries required for compliance and audit trails, which are retained per the audit retention period and are not subject to the standard operational purge.
- **Backup catalog records**: the index of available backups in S3, which is needed to locate a restore point.

Purge jobs must filter these classes out explicitly (by data class / table) rather than relying on age alone, so that a restore point is always available even after a purge cycle.

### Verifying Recovery Records Survive a Purge
Before relying on a backup for recovery, confirm that the retention jobs have not removed the records needed to restore:

1. List the available backups and confirm the expected restore point is still present:
   ```bash
   aws s3 ls s3://<S3_BUCKET_NAME>/
   ```
2. Check the backend logs for the most recent retention/purge run and confirm it reports zero deletions of protected classes (recovery checkpoints, audit logs, backup catalog):
   ```bash
   docker compose logs backend | grep -i purge
   ```
3. Query the backup catalog / checkpoint table to confirm the restore point metadata (timestamp, checksum) is intact:
   ```bash
   docker compose exec backend node -e "/* query checkpoint table and print rows */"
   ```
4. If any protected record is missing, do **not** proceed with the restore using that backup; select an older backup that still has intact checkpoint metadata, or escalate before continuing.

## Scheduled Restore Drills

### Cadence
A non-production restore drill runs **monthly** (first business week of each month). The drill is performed against the most recent backup that passed the integrity checks described above.

### Isolated Non-Production Environment
Drills are executed in a dedicated, isolated environment that never shares volumes, credentials, or network access with production:
- A separate Docker Compose project (e.g. `vaccichain-drill`) with its own `vaccichain_db` volume.
- A dedicated S3 read-only credential scoped to the backup bucket.
- No inbound production traffic; the drill backend is reachable only from the drill host.

### Drill Steps
1. Confirm the candidate backup passed the automated integrity checks (#118).
2. Download the backup into the drill environment:
   ```bash
   aws s3 cp s3://<S3_BUCKET_NAME>/vaccichain_YYYYMMDD_HHMMSS.db ./vaccichain.db
   ```
3. Start the drill stack with an empty database volume:
   ```bash
   docker compose -p vaccichain-drill up -d
   docker compose -p vaccichain-drill stop backend
   ```
4. Replace the drill database file using the temporary container approach from Step 4 above, targeting the drill volume:
   ```bash
   docker run --rm -v vaccichain-drill_db:/data -v $(pwd):/backup alpine cp /backup/vaccichain.db /data/vaccichain.db
   ```
5. Restart the drill backend and wait for it to become healthy:
   ```bash
   docker compose -p vaccichain-drill start backend
   docker compose -p vaccichain-drill logs -f backend
   ```

### Post-Restore Validation
Run the following checks against the restored drill environment and record the results. Every item must pass before the restore is considered successful.

#### Restore Verification Checklist
- [ ] **Backup integrity**: the backup passed the automated integrity checks (see [Backup Integrity Checks](#backup-integrity-checks)).
- [ ] **Checksum match**: the downloaded file's checksum matches the checksum recorded in the backup catalog / checkpoint metadata:
  ```bash
  sha256sum ./vaccichain.db
  ```
- [ ] **Database integrity**: `PRAGMA integrity_check;` against the restored SQLite file returns `ok`:
  ```bash
  docker compose -p vaccichain-drill exec backend node -e "/* open DB and run PRAGMA integrity_check */"
  ```
- [ ] **Expected tables present**: the expected schema tables exist (compare against the migration list in `docs/database-migration-backup.md`).
- [ ] **Row counts non-zero and plausible**: key tables have non-zero row counts consistent with the backup timestamp (no empty or truncated tables).
- [ ] **Indexed-ledger integrity**: recompute ledger hashes/chain links from the restored records and confirm they match the stored indexed values, with no gaps or orphaned entries.
- [ ] **API smoke check**: `curl http://localhost:8001/analytics/rates` returns valid data.
- [ ] **Results recorded**: drill date, backup file, checksum, validation outcomes, measured RPO/RTO, and any issues are logged (see [Recording Results](#recording-results)).

### RPO/RTO Targets
- **RPO (Recovery Point Objective):** ≤ 24 hours (daily backups).
- **RTO (Recovery Time Objective):** ≤ 2 hours from drill start to a validated, serving environment.

### Tested RPO/RTO (Last Drill)
The values below are the **tested** results from the most recent restore drill, not just targets. Update this table after every drill.

| Field | Value |
| --- | --- |
| Drill date | _TBD — record date of last drill_ |
| Backup used | _TBD — `vaccichain_YYYYMMDD_HHMMSS.db`_ |
| Measured RPO | _TBD — age of restored backup at drill time_ |
| Measured RTO | _TBD — elapsed time from drill start to validated, serving environment_ |
| Methodology | Monthly drill in the isolated `vaccichain-drill` environment: restore latest integrity-checked backup, run the [Restore Verification Checklist](#restore-verification-checklist), measure backup age (RPO) and elapsed drill time (RTO). |
| Outcome | _TBD — pass/fail and issues found_ |

Until a drill has been recorded here, treat the RPO/RTO figures as targets only and do not claim them as tested.

### Recording Results
Each drill records: drill date, backup file used, integrity-check outcome, database and indexed-ledger validation results, measured RPO (age of restored backup) and measured RTO (elapsed drill time), and any issues found. Results are recorded in the drill log (e.g. `docs/restore_drills.md` or the team's operations tracker) and reviewed at the next operations sync.

### Restore-Drill Evidence Format
The drill is executed by `backup/test_backup.sh`, which emits a machine-readable evidence record alongside the human-readable drill log. The evidence record is a JSON object written to the drill evidence location (e.g. `backup/evidence/restore_drill_YYYYMMDD_HHMMSS.json`) and contains at least:

```json
{
  "drill_id": "restore-drill-YYYYMMDD_HHMMSS",
  "drill_date": "YYYY-MM-DDTHH:MM:SSZ",
  "backup_file": "vaccichain_YYYYMMDD_HHMMSS.db",
  "backup_checksum": "<sha256>",
  "integrity_check": "passed",
  "database_integrity": "ok",
  "indexed_ledger_integrity": "passed",
  "api_smoke_check": "passed",
  "measured_rpo_hours": 12.5,
  "measured_rto_minutes": 47,
  "outcome": "passed",
  "issues": []
}
```

- `outcome` is `passed` only when every validation step (integrity check, database integrity, indexed-ledger integrity, API smoke check) succeeded and the measured objectives were met.
- `measured_rpo_hours` is the age of the restored backup at drill time; `measured_rto_minutes` is the elapsed time from drill start to a validated, serving environment.
- Any failed step or unmet objective must set `outcome` to `failed` and list the failure in `issues`.

### Evidence Freshness Window
Release qualification requires a **successful** restore drill whose `drill_date` is within the last **35 days** (one monthly cadence plus a 5-day grace period). Evidence older than this window is treated as missing.

### Release Qualification Policy
Restore evidence is a mandatory release gate (see the release qualification checklist):
- Release evidence must include the latest successful restore drill record and its measured RPO/RTO values.
- **Missing or failed restore evidence blocks production promotion.** If no successful drill record exists within the freshness window, or the latest record has `outcome: "failed"`, or measured RPO exceeds 24 hours, or measured RTO exceeds 2 hours, the release cannot be promoted to production until a passing drill is completed and recorded.
- The gate is enforced by the release qualification check, which reads the evidence record and fails closed when the record is absent, stale, or unsuccessful.
=======

## Troubleshooting
- **Database Locked / Corrupted**: Ensure the backend service is fully stopped before copying the database over. `sql.js` loads the DB entirely into memory, so live replacement will fail or cause corruption when it flushes.
- **Permissions**: Make sure the replacement database file has appropriate permissions so that the node.js backend user can read/write to it. Running the `docker run alpine cp ...` as shown above ensures it runs as root within the volume, which matches the default Docker volume behaviour.
- **Missing Restore Point After Purge**: If the expected backup or its checkpoint metadata is gone, a retention job may have deleted a protected record. Restore from the most recent backup with intact checkpoint metadata and file a bug against the purge job's data-class filters.
- **Schema Mismatch After Restore**: If the restored database predates a schema migration, apply the pending migrations in staging first (see [`docs/database-migration-backup.md`](./database-migration-backup.md)) before pointing production at it.
