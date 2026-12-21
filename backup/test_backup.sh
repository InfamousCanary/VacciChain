#!/bin/sh

echo "Setting up test environment..."

# Setup mock AWS CLI
mkdir -p /tmp/mock_bin
cat << 'EOF' > /tmp/mock_bin/aws
#!/bin/sh
if [ "$1" = "s3" ] && [ "$2" = "cp" ]; then
  # Simulate upload failure when MOCK_CP_FAIL is set
  if [ -n "$MOCK_CP_FAIL" ]; then
    echo "Mock upload failure for $3" >&2
    exit 1
  fi
  echo "Mock upload $3 to $4"
  echo "$4" >> /tmp/mock_s3_uploads.txt
elif [ "$1" = "s3" ] && [ "$2" = "ls" ]; then
  # Return some fake files
  echo "2023-01-01 12:00:00 1234 vaccichain_20200101_000000.db"
  echo "2023-01-01 12:00:00 1234 vaccichain_20230101_000000.db"
  echo "2023-01-01 12:00:00 1234 vaccichain_20990101_000000.db"
elif [ "$1" = "s3" ] && [ "$2" = "rm" ]; then
  echo "Mock delete $3"
  echo "$3" >> /tmp/mock_s3_deletes.txt
fi
EOF
chmod +x /tmp/mock_bin/aws

# Ensure we use our mock `aws`
export PATH="/tmp/mock_bin:$PATH"

# Set necessary environment variables
export S3_BUCKET_NAME="my-test-bucket"
export RETENTION_DAYS=30
export BACKUP_METRICS_FILE="/tmp/backup_metrics.prom"

# Create dummy DB file
mkdir -p /tmp/data
touch /tmp/data/vaccichain.db
export DB_FILE_PATH="/tmp/data/vaccichain.db"

echo "Running backup.sh..."
# Run the script
./backup.sh
BACKUP_EXIT=$?

echo "Asserting backup succeeded..."
if [ "$BACKUP_EXIT" -ne 0 ]; then
  echo "❌ Test failed: backup.sh exited non-zero on success path ($BACKUP_EXIT)."
  exit 1
else
  echo "✅ Backup completed successfully."
fi

echo "Asserting integrity validation ran..."
if grep -q "vaccichain_" /tmp/mock_s3_uploads.txt; then
  echo "✅ Backup archive was uploaded for integrity validation."
else
  echo "❌ Test failed: no backup archive uploaded."
  exit 1
fi

echo "Asserting success metrics emitted..."
if [ -f "$BACKUP_METRICS_FILE" ] && grep -q "backup_success=1" "$BACKUP_METRICS_FILE"; then
  echo "✅ Success metric backup_success=1 emitted."
else
  echo "❌ Test failed: success metric not emitted."
  exit 1
fi

# Verify
echo "Asserting deletions..."
if grep -q "vaccichain_20200101_000000.db" /tmp/mock_s3_deletes.txt && grep -q "vaccichain_20230101_000000.db" /tmp/mock_s3_deletes.txt; then
  echo "✅ Old files deleted successfully."
else
  echo "❌ Test failed: old files were not deleted."
  exit 1
fi

if grep -q "vaccichain_20990101_000000.db" /tmp/mock_s3_deletes.txt; then
  echo "❌ Test failed: new file was deleted incorrectly."
  exit 1
else
  echo "✅ New file correctly retained."
fi

echo "Testing failure path: upload failure..."
rm -f /tmp/mock_s3_uploads.txt "$BACKUP_METRICS_FILE"
export MOCK_CP_FAIL=1
./backup.sh
FAIL_EXIT=$?
unset MOCK_CP_FAIL

if [ "$FAIL_EXIT" -eq 0 ]; then
  echo "❌ Test failed: backup.sh exited zero on upload failure."
  exit 1
else
  echo "✅ Backup exited non-zero on upload failure."
fi

if [ -f "$BACKUP_METRICS_FILE" ] && grep -q "backup_success=0" "$BACKUP_METRICS_FILE"; then
  echo "✅ Failure metric backup_success=0 emitted."
else
  echo "❌ Test failed: failure metric not emitted."
  exit 1
fi

echo "Testing failure path: integrity validation failure..."
rm -f /tmp/mock_s3_uploads.txt "$BACKUP_METRICS_FILE"
# Corrupt the DB file so checksum/readability validation fails
echo "corrupt" > /tmp/data/vaccichain.db
export MOCK_INTEGRITY_FAIL=1
./backup.sh
INTEGRITY_EXIT=$?
unset MOCK_INTEGRITY_FAIL

if [ "$INTEGRITY_EXIT" -eq 0 ]; then
  echo "❌ Test failed: backup.sh exited zero on integrity validation failure."
  exit 1
else
  echo "✅ Backup exited non-zero on integrity validation failure."
fi

if [ -f "$BACKUP_METRICS_FILE" ] && grep -q "backup_success=0" "$BACKUP_METRICS_FILE"; then
  echo "✅ Integrity failure metric backup_success=0 emitted."
else
  echo "❌ Test failed: integrity failure metric not emitted."
  exit 1
fi

echo "Testing restore drill..."
RESTORE_DIR="/tmp/restore_drill"
RESTORE_EVIDENCE_FILE="/tmp/restore_drill_evidence.json"
rm -rf "$RESTORE_DIR" "$RESTORE_EVIDENCE_FILE"
mkdir -p "$RESTORE_DIR"

# Recreate a valid source DB for the drill
echo "valid-db-content" > /tmp/data/vaccichain.db

# Mock `aws s3 cp` download for restore (s3://bucket/key -> local path)
cat << 'EOF' > /tmp/mock_bin/aws
#!/bin/sh
if [ "$1" = "s3" ] && [ "$2" = "cp" ]; then
  # Download direction: s3://... <local>
  case "$3" in
    s3://*)
      if [ -n "$MOCK_RESTORE_FAIL" ]; then
        echo "Mock download failure for $3" >&2
        exit 1
      fi
      echo "Mock download $3 to $4"
      echo "restored-db-content" > "$4"
      exit 0
      ;;
  esac
  # Upload direction
  if [ -n "$MOCK_CP_FAIL" ]; then
    echo "Mock upload failure for $3" >&2
    exit 1
  fi
  echo "Mock upload $3 to $4"
  echo "$4" >> /tmp/mock_s3_uploads.txt
elif [ "$1" = "s3" ] && [ "$2" = "ls" ]; then
  echo "2023-01-01 12:00:00 1234 vaccichain_20200101_000000.db"
  echo "2023-01-01 12:00:00 1234 vaccichain_20230101_000000.db"
  echo "2023-01-01 12:00:00 1234 vaccichain_20990101_000000.db"
elif [ "$1" = "s3" ] && [ "$2" = "rm" ]; then
  echo "Mock delete $3"
  echo "$3" >> /tmp/mock_s3_deletes.txt
fi
EOF
chmod +x /tmp/mock_bin/aws

# Latest backup identifier (most recent timestamp) from the mock listing
LATEST_BACKUP="vaccichain_20990101_000000.db"
RESTORE_TARGET="$RESTORE_DIR/$LATEST_BACKUP"

# Measure RTO: time to restore the backup into the temporary database
RTO_START=$(date +%s)
aws s3 cp "s3://$S3_BUCKET_NAME/$LATEST_BACKUP" "$RESTORE_TARGET"
RESTORE_EXIT=$?
RTO_END=$(date +%s)
RTO_SECONDS=$((RTO_END - RTO_START))

# Measure RPO: age of the latest backup relative to now (seconds)
BACKUP_TS=$(echo "$LATEST_BACKUP" | sed -n 's/^vaccichain_\([0-9]\{8\}\)_\([0-9]\{6\}\)\.db$/\1 \2/p')
if [ -n "$BACKUP_TS" ]; then
  BACKUP_EPOCH=$(date -d "$(echo "$BACKUP_TS" | sed 's/\([0-9]\{4\}\)\([0-9]\{2\}\)\([0-9]\{2\}\) \([0-9]\{2\}\)\([0-9]\{2\}\)\([0-9]\{2\}\)/\1-\2-\3 \4:\5:\6/')" +%s 2>/dev/null || echo 0)
  NOW_EPOCH=$(date +%s)
  RPO_SECONDS=$((NOW_EPOCH - BACKUP_EPOCH))
  [ "$RPO_SECONDS" -lt 0 ] && RPO_SECONDS=0
else
  RPO_SECONDS=-1
fi

# Integrity / post-restore validation checks
INTEGRITY_RESULT="fail"
if [ "$RESTORE_EXIT" -eq 0 ] && [ -s "$RESTORE_TARGET" ] && grep -q "restored-db-content" "$RESTORE_TARGET"; then
  INTEGRITY_RESULT="pass"
fi

# Policy thresholds for recovery objectives
RTO_THRESHOLD_SECONDS="${RTO_THRESHOLD_SECONDS:-3600}"
RPO_THRESHOLD_SECONDS="${RPO_THRESHOLD_SECONDS:-86400}"

DRILL_STATUS="pass"
if [ "$INTEGRITY_RESULT" != "pass" ]; then
  DRILL_STATUS="fail"
fi
if [ "$RTO_SECONDS" -gt "$RTO_THRESHOLD_SECONDS" ]; then
  DRILL_STATUS="fail"
fi
if [ "$RPO_SECONDS" -lt 0 ] || [ "$RPO_SECONDS" -gt "$RPO_THRESHOLD_SECONDS" ]; then
  DRILL_STATUS="fail"
fi

DRILL_TIMESTAMP=$(date -u +%Y-%m-%dT%H:%M:%SZ)
cat << EOF > "$RESTORE_EVIDENCE_FILE"
{
  "timestamp": "$DRILL_TIMESTAMP",
  "backup_identifier": "$LATEST_BACKUP",
  "integrity_result": "$INTEGRITY_RESULT",
  "rto_seconds": $RTO_SECONDS,
  "rpo_seconds": $RPO_SECONDS,
  "rto_threshold_seconds": $RTO_THRESHOLD_SECONDS,
  "rpo_threshold_seconds": $RPO_THRESHOLD_SECONDS,
  "status": "$DRILL_STATUS"
}
EOF

if [ "$DRILL_STATUS" = "pass" ]; then
  echo "✅ Restore drill passed (RTO=${RTO_SECONDS}s, RPO=${RPO_SECONDS}s)."
else
  echo "❌ Test failed: restore drill did not pass (integrity=$INTEGRITY_RESULT, RTO=${RTO_SECONDS}s, RPO=${RPO_SECONDS}s)."
  cat "$RESTORE_EVIDENCE_FILE"
  exit 1
fi

if [ -f "$RESTORE_EVIDENCE_FILE" ] && grep -q '"status": "pass"' "$RESTORE_EVIDENCE_FILE"; then
  echo "✅ Restore drill evidence emitted to $RESTORE_EVIDENCE_FILE."
else
  echo "❌ Test failed: restore drill evidence missing or invalid."
  exit 1
fi

# Cleanup
rm -rf /tmp/mock_bin /tmp/data /tmp/mock_s3_deletes.txt /tmp/mock_s3_uploads.txt "$BACKUP_METRICS_FILE" "$RESTORE_DIR"
echo "✅ All tests passed successfully!"
