# DPDP Act Data Inventory & Subprocessor List

> **DRAFT — TO BE REVIEWED BY A LAWYER**  
> Prepared for compliance with India's Digital Personal Data Protection Act, 2023 (DPDP Act). Tax retention periods must also be confirmed with a Chartered Accountant (CA).

## 1. Personal Data Inventory

| Category | Data Elements | Purpose | Storage Location (Table / Store) | Who Can Access | Retention Period |
| --- | --- | --- | --- | --- | --- |
| **Business Owner & Staff Identity** | Name, username, phone number, email, role, outlet assignment | Authentication (OTP / PIN), RBAC, audit attribution, attendance & payroll | `app_user` (PostgreSQL, RLS), `refresh_token`, `audit_log` | Owner (full), Manager (outlet staff), Super Admin (`READ_ONLY` support; phone/email masked by default) | Active account + 30-day closure grace period, then anonymised/purged |
| **Authentication Secrets** | Argon2-hashed passwords, Argon2-hashed PINs, OTP hashes, TOTP secrets, backup code hashes | Account & POS terminal authentication, Super Admin 2FA | `app_user.password_hash`, `app_user.pin_hash`, Redis OTP keys, `super_admin` | Never readable in plaintext; never logged | Immediate expiry (OTP/session) or until account closure |
| **Staff Attendance & Salary** | Clock-in/out timestamps, leave notes, salary structure, advances, monthly net/gross pay, payment ref | Shift compliance, payroll calculation, payslip PDFs | `attendance`, `leave_record`, `salary_structure`, `salary_advance`, `salary_sheet`, `salary_line` (RLS) | Owner only (`salary.view`); hidden from Super Admin impersonation unless explicitly enabled | Active account + closure grace period (unless statutory retention applies; confirm with CA) |
| **Diner Personal Data** | Diner name, diner phone number on dine-in/takeaway/delivery orders | Order lookup, bill receipt, aggregator/customer service | `pos_order.customer_name`, `pos_order.customer_phone`, `invoice.snapshot` (RLS) | Owner (full); Cashier/Manager see masked name/phone in lists; anonymisable on request | Active account or until Owner/diner anonymisation request; invoices retained without personal fields |
| **Tax & Financial Invoices** | Outlet GSTIN, customer GSTIN/legal name (B2B), invoice numbers, line items, CGST/SGST/IGST totals | GST compliance, accounting, platform billing | `invoice`, `credit_note`, `platform_invoice` (RLS) | Owner, Accountant/Manager (restaurant invoices); Super Admin (platform invoices) | **8 years** (configurable `tenant.tax_retention_years`, default 8 years; confirm with CA) |
| **Support & Leads** | Demo lead name, phone, business name, city; support ticket subject, message, optional screenshot | Sales follow-up, customer support | `leads`, `support_ticket` | Super Admin / Support team; tenant users (own tickets) | 2 years or until deletion request |
| **Operational Logs & Telemetry** | Request ID, tenant ID, outlet ID, HTTP method/path, status code, duration | Reliability, incident debugging, security audit | Structured stdout logs, Sentry error tracking | Engineering / On-call (PINs, OTPs, tokens, phones, salary amounts, and cards are redacted) | **30 days** |

## 2. Subprocessors

| Subprocessor | Role / Processing Activity | Data Shared | Region / Hosting |
| --- | --- | --- | --- |
| **Amazon Web Services (AWS)** | Cloud infrastructure, managed PostgreSQL (RDS), Redis, S3 object storage | All application data (encrypted at rest & in transit) | **Mumbai (`ap-south-1`, India)** |
| **Razorpay** | Subscription billing, UPI AutoPay / card mandates, webhook events | Business legal name, billing email/phone, GSTIN, subscription & payment IDs | India |
| **SMS / WhatsApp DLT Provider** | Delivery of login/signup OTPs and critical operational alerts | Recipient phone number, DLT template variables (OTP never logged) | India |
| **Transactional Email Provider** | Welcome emails, payment receipts, platform invoice PDFs, DPDP export links | Owner/staff email address, business name, PDF attachments / signed export URL | Configured via `EMAIL_PROVIDER` |
| **Helpdesk Provider (Freshdesk / Zoho Desk / Support Email)** | Customer support ticket routing and status tracking | Tenant ID, user name/role, outlet code, ticket subject/message, optional screenshot | Configured via `SUPPORT_PROVIDER` |
| **Sentry** | Application crash & error monitoring | Stack traces, request ID, tenant ID (sensitive fields & PII scrubbed before send) | Configured via `SENTRY_DSN` |
| **Privacy-Friendly Analytics (Plausible / configured provider)** | Aggregate website pageviews and signup/demo funnel events | Anonymous page URL, UTM parameters (no cookies, no PII, no phone/salary data) | Configured via analytics env |
