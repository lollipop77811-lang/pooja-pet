# Runbook: Suspected Data Leak or Cross-Tenant Exposure

1. **Who to inform immediately:**
   - Page both on-call developers / founders immediately via the alert channel.
   - Notify legal counsel / Data Protection Officer within **1 hour**.
   - **Legal obligation:** Check **India Digital Personal Data Protection (DPDP) Act** breach notification duties (notifying the Data Protection Board of India and affected Data Principals) **with a qualified lawyer** before external communication.
2. **What to lock down immediately (containment):**
   - **Rotate all secrets** in AWS Secrets Manager (`pooja-pos/production/app-secrets`): `JWT_SECRET`, `SUPER_ADMIN_JWT_SECRET`, `DATABASE_URL`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`. Rotating `JWT_SECRET` invalidates all active tokens immediately.
   - **Revoke compromised Super Admin / support impersonation sessions** and disable affected user/device accounts (`POST /pos-devices/:id/revoke`).
   - If cross-tenant DB access is suspected, temporarily scale `pooja-pos-production-api` to `0` while verifying `ENABLE` + `FORCE ROW LEVEL SECURITY` on all `tenant_id` tables (`app_user` must never have `BYPASSRLS`).
3. **Preserve evidence:** Do not delete CloudWatch Logs (30-day retention) or `audit_log` / `admin_audit_log` rows; export relevant `requestId` traces.
4. **Post-incident:** Add a regression test to `apps/api/test/tenant-isolation.spec.ts` covering the root cause.
