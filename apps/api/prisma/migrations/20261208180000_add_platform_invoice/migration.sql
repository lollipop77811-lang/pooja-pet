-- AlterTable: tenant billing details
ALTER TABLE "tenant"
    ADD COLUMN "billing_legal_name" TEXT,
    ADD COLUMN "billing_gstin" TEXT,
    ADD COLUMN "billing_state" TEXT;

-- CreateTable: platform_invoice_sequence
CREATE TABLE "platform_invoice_sequence" (
    "financial_year" TEXT NOT NULL,
    "last_seq" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "platform_invoice_sequence_pkey" PRIMARY KEY ("financial_year")
);

-- CreateTable: platform_invoice
CREATE TABLE "platform_invoice" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "financial_year" TEXT NOT NULL,
    "issued_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "plan" TEXT NOT NULL,
    "outlets" INTEGER NOT NULL,
    "period" TEXT NOT NULL,
    "amount_paise" INTEGER NOT NULL,
    "gst_rate_bp" INTEGER NOT NULL DEFAULT 1800,
    "cgst_paise" INTEGER NOT NULL DEFAULT 0,
    "sgst_paise" INTEGER NOT NULL DEFAULT 0,
    "igst_paise" INTEGER NOT NULL DEFAULT 0,
    "total_paise" INTEGER NOT NULL,
    "customer_gstin" TEXT,
    "customer_legal_name" TEXT,
    "customer_state" TEXT,
    "razorpay_payment_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_invoice_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "platform_invoice_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "platform_invoice_number_key" ON "platform_invoice"("number");
CREATE UNIQUE INDEX "platform_invoice_razorpay_payment_id_key" ON "platform_invoice"("razorpay_payment_id");
CREATE UNIQUE INDEX "platform_invoice_tenant_id_id_key" ON "platform_invoice"("tenant_id", "id");
CREATE INDEX "platform_invoice_tenant_id_idx" ON "platform_invoice"("tenant_id");

-- Grants & RLS on platform_invoice
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "platform_invoice" TO app_user;
ALTER TABLE "platform_invoice" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "platform_invoice" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "platform_invoice"
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
