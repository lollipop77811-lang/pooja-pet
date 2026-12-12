#!/usr/bin/env bash
set -euo pipefail

# Monthly Production Backup Restore Drill
# Restores the latest automated RDS snapshot into a temporary instance,
# runs integrity & RLS checks, records duration, and deletes the temporary instance.

AWS_REGION="${AWS_REGION:-ap-south-1}"
SOURCE_DB_ID="${SOURCE_DB_ID:-pooja-pos-production-pg}"
DRILL_DB_ID="pooja-pos-restore-drill-$(date -u +%Y%m%d-%H%M%S)"
DB_SUBNET_GROUP="${DB_SUBNET_GROUP:-pooja-pos-production-db-subnets}"
DB_PASS="${DRILL_DB_PASSWORD:?Set DRILL_DB_PASSWORD from Secrets Manager}"
START_EPOCH=$(date +%s)

echo "=== Starting backup restore drill for $SOURCE_DB_ID ==="
LATEST_SNAP=$(aws rds describe-db-snapshots \
  --region "$AWS_REGION" \
  --db-instance-identifier "$SOURCE_DB_ID" \
  --snapshot-type automated \
  --query 'sort_by(DBSnapshots, &SnapshotCreateTime)[-1].DBSnapshotIdentifier' \
  --output text)

if [[ -z "$LATEST_SNAP" || "$LATEST_SNAP" == "None" ]]; then
  echo "ERROR: No automated snapshot found for $SOURCE_DB_ID"
  exit 1
fi
echo "Restoring snapshot: $LATEST_SNAP -> $DRILL_DB_ID"

cleanup() {
  echo "Deleting temporary drill instance $DRILL_DB_ID..."
  aws rds delete-db-instance \
    --region "$AWS_REGION" \
    --db-instance-identifier "$DRILL_DB_ID" \
    --skip-final-snapshot >/dev/null 2>&1 || true
}
trap cleanup EXIT

aws rds restore-db-instance-from-db-snapshot \
  --region "$AWS_REGION" \
  --db-instance-identifier "$DRILL_DB_ID" \
  --db-snapshot-identifier "$LATEST_SNAP" \
  --db-subnet-group-name "$DB_SUBNET_GROUP" \
  --no-publicly-accessible >/dev/null

aws rds wait db-instance-available --region "$AWS_REGION" --db-instance-identifier "$DRILL_DB_ID"

ENDPOINT=$(aws rds describe-db-instances \
  --region "$AWS_REGION" \
  --db-instance-identifier "$DRILL_DB_ID" \
  --query 'DBInstances[0].Endpoint.Address' --output text)

DRILL_URL="postgresql://postgres_admin:${DB_PASS}@${ENDPOINT}:5432/restaurant?sslmode=require"

echo "Running verification checks..."
psql "$DRILL_URL" -v ON_ERROR_STOP=1 <<'SQL'
SELECT 'tenant' AS table_name, COUNT(*) FROM tenant
UNION ALL SELECT 'outlet', COUNT(*) FROM outlet
UNION ALL SELECT 'pos_order', COUNT(*) FROM pos_order
UNION ALL SELECT 'invoice', COUNT(*) FROM invoice
UNION ALL SELECT 'stock_movement', COUNT(*) FROM stock_movement;

SELECT o.code AS outlet_code, MAX(i.issued_at) AS latest_invoice_at, COUNT(i.id) AS invoice_count
FROM outlet o
LEFT JOIN invoice i ON i.outlet_id = o.id
GROUP BY o.code
ORDER BY o.code;

DO $$
DECLARE
  unforced_count INT;
BEGIN
  SELECT COUNT(*) INTO unforced_count
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN information_schema.columns col ON col.table_schema = n.nspname AND col.table_name = c.relname
  WHERE n.nspname = 'public'
    AND col.column_name = 'tenant_id'
    AND (c.relrowsecurity IS NOT TRUE OR c.relforcerowsecurity IS NOT TRUE);
  IF unforced_count > 0 THEN
    RAISE EXCEPTION 'RLS check failed: % tenant tables missing ENABLE/FORCE RLS', unforced_count;
  END IF;
END $$;
SQL

END_EPOCH=$(date +%s)
ELAPSED=$((END_EPOCH - START_EPOCH))
echo "=== Restore drill PASSED in ${ELAPSED}s ==="
