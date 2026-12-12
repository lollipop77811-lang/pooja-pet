# Runbook: Database Restore & Monthly Drill

## Monthly Automated Restore Drill
1. Scheduled via `.github/workflows/monthly-restore-drill.yml` (1st of every month at 03:00 UTC) executing `scripts/backup-restore-drill.sh`.
2. Verify the GitHub Actions job logs show:
   - Row counts for `tenant`, `outlet`, `pos_order`, `invoice`, `stock_movement`.
   - Latest `invoice` timestamp per `outlet`.
   - `ENABLE` and `FORCE ROW LEVEL SECURITY` verified on every `tenant_id` table.
   - Total drill time recorded and temporary RDS instance deleted.

## Emergency Production Point-in-Time Recovery (PITR)
1. **Pause writes:** Scale `pooja-pos-production-api` desired count to `0` so no new bills/orders land during restore.
2. **Restore PITR instance:** In AWS RDS (`ap-south-1`), choose `pooja-pos-production-pg` -> **Restore to point in time** (up to 14 days back) into `pooja-pos-production-pg-restored` with the same VPC security group & subnet group.
3. **Verify data:** Connect using `DATABASE_URL_MIGRATE` and verify latest invoices and RLS (`relrowsecurity` & `relforcerowsecurity`).
4. **Cut over:** Rename old instance to `-old` and restored instance to `pooja-pos-production-pg` (or update `DATABASE_URL` / `DATABASE_URL_MIGRATE` in Secrets Manager `pooja-pos/production/app-secrets`).
5. **Resume:** Scale `pooja-pos-production-api` back to `>= 2` and verify `/health` returns `200 OK`.
