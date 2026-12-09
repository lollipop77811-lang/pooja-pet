# ADR 0014: Stage 6 Staff, Payroll, Subscriptions & Platform Ops

**Status**: Accepted

## Context
Stage 6 completes the SaaS platform with staff attendance and payroll, plan entitlements, Razorpay subscriptions and GST platform invoicing, Super Admin operations with audited support impersonation, support ticketing, transactional messaging, and the public marketing website (`apps/web`).

## Decisions
1. **Attendance & Payroll (Rules 50–51)**: Shifts, rosters, leave, holidays, and POS PIN clock-in/out store UTC timestamps and compute IST business-date summaries with configurable `PRESENT`/`HALF_DAY` thresholds. Salary sheets use integer paise and half-day units (`salary.view`, Owner-only); finalized sheets are read-only unless reopened with an audit-logged reason.
2. **Entitlements & Read-Only Mode (Rules 52, 54)**: `EntitlementService` is the single enforcement point for outlet/user limits (`PLAN_LIMIT`), module gating (`MODULE_NOT_IN_PLAN`), and `SUSPENDED`/`CANCELLED` read-only mode (`ACCOUNT_READ_ONLY` via global `ReadOnlyGuard`, allowing views, exports, billing, auth, and support tickets).
3. **Razorpay Subscriptions & Platform Invoices (Rules 53, 56)**: `SubscriptionsService` verifies webhook signatures against raw bodies, deduplicates via `razorpay_event`, confirms live subscription state via Razorpay API, and issues gapless FY `platform_invoice` rows (18% GST CGST/SGST or IGST; GST treatment marked for CA review) separate from restaurant invoices.
4. **Super Admin, Impersonation & Messaging (Rule 55)**: Super Admin requires TOTP (`SUPPORT` vs `ADMIN` roles) with every action written to `admin_audit_log`. Support login-as tokens expire in 30 minutes, log to both admin and customer audit logs (`SUPPORT_VIEWED_ACCOUNT`), and hide salary data unless enabled by the tenant. Support tickets queue via BullMQ (`EmailSupportProvider` / `FreshdeskSupportProvider`); OTP (`ConsoleOtpSender` / `SmsOtpSender`) and transactional emails (`ConsoleEmailSender` / `ResendEmailSender`) are env-selected.
5. **Tenant Isolation & Marketing (`apps/web`)**: All tenant-owned Stage 6 tables enforce `ENABLE` + `FORCE ROW LEVEL SECURITY` and composite FKs. `apps/web` serves static/ISR marketing, pricing, demo lead capture (`POST /leads`), UTM attribution into signup, and Razorpay-required legal drafts.
