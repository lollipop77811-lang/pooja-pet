# 0014. Platform Billing & GST Treatment (CA Review Pending)

- **Context**: Our SaaS bills restaurant tenants for monthly/yearly subscriptions via Razorpay and issues platform invoices (`platform_invoice`) separate from customers' restaurant invoices (Rule 56).
- **Series**: Gapless financial-year (April-March IST) series `PLT<YY><YY>-<5-digit seq>` allocated inside a DB transaction via `platform_invoice_sequence`.
- **GST Treatment (pending CA sign-off)**:
  - Default GST rate: 18% (`1800` basis points, SAC 998314 for SaaS).
  - Intra-state (customer `billing_state` matches `PLATFORM_STATE`, or customer state is not provided): split 9% CGST + 9% SGST.
  - Inter-state (customer `billing_state` differs from `PLATFORM_STATE`): 18% IGST.
  - Note: Confirm SAC code, place-of-supply rules for unregistered B2C customers, and whether Razorpay subscription prices are GST-exclusive or GST-inclusive with CA before production launch.
