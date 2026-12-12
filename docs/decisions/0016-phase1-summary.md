# 0016: Phase 1 Summary & Phase 2 Backlog

## What Phase 1 Contains
- **Multi-tenant Core & RBAC**: PostgreSQL with forced Row-Level Security (`app_user`), composite `(tenant_id, id)` FKs, Argon2 passwords/PINs, OTP auth, audit log, and `@RequirePermission`.
- **Menu, POS & Billing**: Tax-inclusive/exclusive pricing (`packages/pricing`), GST (`REGULAR`, `COMPOSITION`, `UNREGISTERED`), gapless FY invoice series, optimistic locking, manager PIN approvals, credit notes.
- **Kitchen & Hardware Printing**: Station routing, KOT lifecycle (`NEW -> PREPARING -> READY -> SERVED`), WebSocket updates, `pos-desktop` Electron silent ESC/POS printing (LAN/USB), browser print fallback, and Printer Diagnostics.
- **Day Close, Reports, Inventory & Staff**: IST business-date Z-report, weighted-average stock ledger with outbox deductions, attendance & payroll (Indian salary structures, advances, payslip PDFs).
- **Platform, Offline & Operations**: Entitlements & Razorpay subscriptions, Super Admin (TOTP + audited impersonation), marketing website + onboarding, offline POS queue + per-device invoice series + sync review, Terraform/CDK AWS Mumbai infra, runbooks, k6 load scripts, CI security scanners, DPDP privacy tools, and 4-week pilot cohort tools.

## Known Limits
- **Statutory payroll** (PF, ESI, TDS, PT) is excluded; payslips state this explicitly.
- **Mobile offline TCP printing** requires Phase 1.5 Capacitor wrapper (`docs/decisions/0015-printing-on-android.md`); Android uses browser/cloud print today.
- **External approvals pending** (`docs/launch-checklist.md`): lawyer review of legal/DPDP docs, CA review of GST & 8-year retention, Razorpay Live KYC, TRAI DLT approval, Windows code-signing certificate.
- **Staging/live hardware checks pending**: k6 60m/5m/2h load tests, backup restore drill, alert firing drill, physical printer 50-bill QA, and the 4-week 5-outlet pilot.

## Top 10 Phase 2 Items (From Pilot Backlog)
1. **Android Capacitor POS app** with native TCP/Bluetooth ESC/POS printing.
2. **Statutory payroll deductions** (PF, ESI, TDS, Professional Tax) and challan exports.
3. **Aggregator two-way webhooks** (Swiggy / Zomato order ingest and menu sync).
4. **WhatsApp digital bills & loyalty** (opt-in diner receipts and repeat-visit rewards).
5. **Multi-terminal KDS bump-bar / hardware keypad** support.
6. **Automated GST GSTR-1 / GSTR-3B JSON export** for accountants.
7. **Thermal image rendering** (`nonLatinMode: IMAGE`) for Devanagari/regional-script KOTs.
8. **Automated E2E CI execution of k6 nightly regressions** against dedicated staging.
9. **Supplier PO & WhatsApp/email purchase order dispatch** with GRN variance alerts.
10. **Table reservation & QR self-ordering** linked to dine-in table sessions.
