# Launch Checklist — External Approvals & Reviews (Phase 1)

| Item | Owner | Status | Notes |
| --- | --- | --- | --- |
| **Legal Pages Review** (`/terms`, `/privacy`, `/refund-policy`, `/cancellation-policy`, `/shipping-policy`) | Lawyer | **PENDING** | Drafts live in `apps/web/src/app/`; marked `DRAFT - TO BE REVIEWED BY A LAWYER`. |
| **DPDP Data Inventory & Subprocessor List** (`docs/privacy/data-inventory.md`) | Lawyer | **PENDING** | Drafted for India DPDP Act 2023; pending legal sign-off. |
| **CA Review: Platform Invoice GST Treatment** | Chartered Accountant | **PENDING** | 18% GST (`1800` bp), CGST+SGST vs IGST based on customer state vs company state. |
| **CA Review: Tax Record Retention Period** | Chartered Accountant | **PENDING** | `tenant.tax_retention_years` defaults to `8` years for invoices; confirm statutory requirement. |
| **Razorpay Live Account & KYC Activation** | Founder / Ops | **PENDING** | Currently using TEST mode keys; requires live KYC, legal pages live on domain, and `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` / `RAZORPAY_WEBHOOK_SECRET` in AWS Secrets Manager. |
| **DLT Registration & SMS OTP Templates** | Founder / Ops | **PENDING** | Indian TRAI DLT entity + header + OTP template approval pending; `ConsoleOtpSender` used in dev/staging. |
| **Windows Code Signing Certificate (`apps/pos-desktop`)** | Founder / Ops | **PENDING** | Needed before distributing NSIS installer to avoid Windows SmartScreen warnings. |
| **Production Domain & TLS Certificates (`infra/`)** | DevOps | **PENDING** | Terraform/CDK infrastructure code ready in `infra/`; placeholders to be replaced with live domain before `terraform apply`. |
| **Physical Printer Field QA** (`docs/printers/test-checklist.md`) | Ops / QA | **PENDING** | Epson TM-T82III, TVSE RP-3200 Star, Rongta RP58 listed in `docs/printers/supported.json`; run full 50-bill & fault-recovery checklist on physical hardware. |
| **4-Week Pilot (5 Outlets)** | Founder / Pilot Team | **PENDING** | Pilot cohort tools ready (`/pilot` in Super Admin); 4-week live pilot run pending. |
