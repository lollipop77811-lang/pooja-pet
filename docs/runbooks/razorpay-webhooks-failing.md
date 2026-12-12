# Runbook: Razorpay Webhooks Failing

1. **Inspect failed events:** Query `razorpay_event` (`WHERE error IS NOT NULL ORDER BY created_at DESC LIMIT 20`) or check `/app` Super Admin dashboard -> failed payments.
2. **Check signature secret:** Confirm `RAZORPAY_WEBHOOK_SECRET` in `pooja-pos/production/app-secrets` matches the Razorpay Dashboard -> Webhooks secret (LIVE mode).
3. **Check BullMQ queue & API logs:** Search CloudWatch logs for `razorpay` and check `/health` `checks.queues.failedJobs`.
4. **Reconcile manually if urgent:**
   - In Razorpay Dashboard, verify the subscription's real status (`active`, `halted`, `cancelled`).
   - Trigger the nightly subscription reconciliation job or resend the webhook from Razorpay Dashboard (webhook processing is idempotent per `event.id`).
5. **Notify affected owner:** Confirm `platform_invoice` was generated and tenant subscription status updated to `ACTIVE`.
