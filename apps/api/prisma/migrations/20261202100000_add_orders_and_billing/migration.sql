-- CreateEnum
CREATE TYPE "OrderType" AS ENUM ('DINE_IN', 'TAKEAWAY', 'DELIVERY');
CREATE TYPE "AggregatorType" AS ENUM ('ZOMATO', 'SWIGGY', 'OTHER');
CREATE TYPE "OrderStatus" AS ENUM ('OPEN', 'HELD', 'BILLED', 'PAID', 'CANCELLED');
CREATE TYPE "OrderItemStatus" AS ENUM ('ACTIVE', 'VOIDED');
CREATE TYPE "PaymentMethod" AS ENUM ('CASH', 'UPI', 'CARD', 'OTHER');
CREATE TYPE "PaymentStatus" AS ENUM ('COMPLETED', 'REFUNDED');
CREATE TYPE "InvoiceDocumentType" AS ENUM ('TAX_INVOICE', 'BILL_OF_SUPPLY');
CREATE TYPE "InvoiceStatus" AS ENUM ('ISSUED', 'CANCELLED');
CREATE TYPE "ApprovalAction" AS ENUM ('VOID_ITEM', 'DISCOUNT', 'CANCEL_BILL', 'REFUND', 'REPRINT');

-- Composite unique index on app_user(tenant_id, id) for composite FKs
CREATE UNIQUE INDEX "app_user_tenant_id_id_key" ON "app_user"("tenant_id", "id");

-- CreateTable: dining_area
CREATE TABLE "dining_area" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "outlet_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "dining_area_pkey" PRIMARY KEY ("id")
);

-- CreateTable: dining_table
CREATE TABLE "dining_table" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "outlet_id" UUID NOT NULL,
    "area_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "seats" INTEGER NOT NULL DEFAULT 4,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "dining_table_pkey" PRIMARY KEY ("id")
);

-- CreateTable: pos_order
CREATE TABLE "pos_order" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "outlet_id" UUID NOT NULL,
    "client_id" UUID NOT NULL,
    "order_number" INTEGER NOT NULL,
    "business_date" TEXT NOT NULL,
    "order_type" "OrderType" NOT NULL,
    "channel_id" UUID NOT NULL,
    "table_id" UUID,
    "aggregator" "AggregatorType",
    "aggregator_order_ref" TEXT,
    "customer_name" TEXT,
    "customer_phone" TEXT,
    "guests" INTEGER,
    "status" "OrderStatus" NOT NULL DEFAULT 'OPEN',
    "prices_include_gst" BOOLEAN NOT NULL DEFAULT false,
    "gst_scheme" TEXT NOT NULL DEFAULT 'REGULAR',
    "order_discount" JSONB,
    "service_charge" JSONB,
    "totals" JSONB NOT NULL DEFAULT '{}',
    "notes" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_by" UUID NOT NULL,
    "closed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pos_order_pkey" PRIMARY KEY ("id")
);

-- CreateTable: order_item
CREATE TABLE "order_item" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "client_id" UUID NOT NULL,
    "menu_item_id" UUID NOT NULL,
    "variant_id" UUID NOT NULL,
    "item_name" TEXT NOT NULL,
    "variant_name" TEXT NOT NULL,
    "unit_price_paise" INTEGER NOT NULL,
    "addons" JSONB NOT NULL DEFAULT '[]',
    "qty" INTEGER NOT NULL,
    "tax_rate_bp" INTEGER NOT NULL,
    "hsn_code" TEXT,
    "line_discount" JSONB,
    "notes" TEXT,
    "status" "OrderItemStatus" NOT NULL DEFAULT 'ACTIVE',
    "void_reason" TEXT,
    "voided_by" UUID,
    "approval_id" UUID,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "order_item_pkey" PRIMARY KEY ("id")
);

-- CreateTable: payment
CREATE TABLE "payment" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "client_id" UUID NOT NULL,
    "method" "PaymentMethod" NOT NULL,
    "amount_paise" INTEGER NOT NULL,
    "tendered_paise" INTEGER,
    "change_paise" INTEGER,
    "reference" TEXT,
    "received_by" UUID NOT NULL,
    "status" "PaymentStatus" NOT NULL DEFAULT 'COMPLETED',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payment_pkey" PRIMARY KEY ("id")
);

-- CreateTable: invoice
CREATE TABLE "invoice" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "outlet_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "document_type" "InvoiceDocumentType" NOT NULL,
    "series" TEXT NOT NULL,
    "financial_year" TEXT NOT NULL,
    "sequence_no" INTEGER NOT NULL,
    "invoice_number" VARCHAR(16) NOT NULL,
    "issued_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "totals" JSONB NOT NULL,
    "seller_snapshot" JSONB NOT NULL,
    "status" "InvoiceStatus" NOT NULL DEFAULT 'ISSUED',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "invoice_pkey" PRIMARY KEY ("id")
);

-- CreateTable: invoice_sequence
CREATE TABLE "invoice_sequence" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "outlet_id" UUID NOT NULL,
    "series" TEXT NOT NULL,
    "financial_year" TEXT NOT NULL,
    "next_no" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "invoice_sequence_pkey" PRIMARY KEY ("id")
);

-- CreateTable: credit_note
CREATE TABLE "credit_note" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "outlet_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "financial_year" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "lines" JSONB NOT NULL,
    "totals" JSONB NOT NULL,
    "refund_method" "PaymentMethod" NOT NULL,
    "approval_id" UUID,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "credit_note_pkey" PRIMARY KEY ("id")
);

-- CreateTable: approval
CREATE TABLE "approval" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "outlet_id" UUID NOT NULL,
    "action" "ApprovalAction" NOT NULL,
    "order_id" UUID,
    "approved_by" UUID NOT NULL,
    "requested_by" UUID NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "used_at" TIMESTAMP(3),
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "approval_pkey" PRIMARY KEY ("id")
);

-- CreateTable: order_sequence
CREATE TABLE "order_sequence" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "outlet_id" UUID NOT NULL,
    "business_date" TEXT NOT NULL,
    "next_no" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "order_sequence_pkey" PRIMARY KEY ("id")
);

-- CreateIndexes
CREATE UNIQUE INDEX "dining_area_tenant_id_id_key" ON "dining_area"("tenant_id", "id");
CREATE INDEX "dining_area_tenant_id_idx" ON "dining_area"("tenant_id");
CREATE INDEX "dining_area_tenant_id_outlet_id_idx" ON "dining_area"("tenant_id", "outlet_id");

CREATE UNIQUE INDEX "dining_table_tenant_id_id_key" ON "dining_table"("tenant_id", "id");
CREATE INDEX "dining_table_tenant_id_idx" ON "dining_table"("tenant_id");
CREATE INDEX "dining_table_tenant_id_area_id_idx" ON "dining_table"("tenant_id", "area_id");

CREATE UNIQUE INDEX "pos_order_tenant_id_client_id_key" ON "pos_order"("tenant_id", "client_id");
CREATE UNIQUE INDEX "pos_order_tenant_id_id_key" ON "pos_order"("tenant_id", "id");
CREATE INDEX "pos_order_tenant_id_idx" ON "pos_order"("tenant_id");
CREATE INDEX "pos_order_tenant_id_outlet_id_business_date_idx" ON "pos_order"("tenant_id", "outlet_id", "business_date");

CREATE UNIQUE INDEX "order_item_tenant_id_client_id_key" ON "order_item"("tenant_id", "client_id");
CREATE INDEX "order_item_tenant_id_idx" ON "order_item"("tenant_id");
CREATE INDEX "order_item_tenant_id_order_id_idx" ON "order_item"("tenant_id", "order_id");

CREATE UNIQUE INDEX "payment_tenant_id_client_id_key" ON "payment"("tenant_id", "client_id");
CREATE INDEX "payment_tenant_id_idx" ON "payment"("tenant_id");
CREATE INDEX "payment_tenant_id_order_id_idx" ON "payment"("tenant_id", "order_id");

CREATE UNIQUE INDEX "invoice_order_id_key" ON "invoice"("order_id");
CREATE UNIQUE INDEX "invoice_tenant_id_order_id_key" ON "invoice"("tenant_id", "order_id");
CREATE UNIQUE INDEX "invoice_outlet_id_invoice_number_key" ON "invoice"("outlet_id", "invoice_number");
CREATE UNIQUE INDEX "invoice_tenant_id_id_key" ON "invoice"("tenant_id", "id");
CREATE INDEX "invoice_tenant_id_idx" ON "invoice"("tenant_id");
CREATE INDEX "invoice_tenant_id_outlet_id_idx" ON "invoice"("tenant_id", "outlet_id");

CREATE UNIQUE INDEX "invoice_sequence_outlet_id_series_financial_year_key" ON "invoice_sequence"("outlet_id", "series", "financial_year");
CREATE INDEX "invoice_sequence_tenant_id_idx" ON "invoice_sequence"("tenant_id");

CREATE UNIQUE INDEX "credit_note_outlet_id_number_key" ON "credit_note"("outlet_id", "number");
CREATE INDEX "credit_note_tenant_id_idx" ON "credit_note"("tenant_id");
CREATE INDEX "credit_note_tenant_id_invoice_id_idx" ON "credit_note"("tenant_id", "invoice_id");

CREATE UNIQUE INDEX "approval_tenant_id_id_key" ON "approval"("tenant_id", "id");
CREATE INDEX "approval_tenant_id_idx" ON "approval"("tenant_id");
CREATE INDEX "approval_tenant_id_outlet_id_idx" ON "approval"("tenant_id", "outlet_id");

CREATE UNIQUE INDEX "order_sequence_outlet_id_business_date_key" ON "order_sequence"("outlet_id", "business_date");
CREATE INDEX "order_sequence_tenant_id_idx" ON "order_sequence"("tenant_id");

-- AddForeignKeys (Composite (tenant_id, id) for tenant-owned references)
ALTER TABLE "dining_area" ADD CONSTRAINT "dining_area_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "dining_area" ADD CONSTRAINT "dining_area_tenant_id_outlet_id_fkey" FOREIGN KEY ("tenant_id", "outlet_id") REFERENCES "outlet"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "dining_table" ADD CONSTRAINT "dining_table_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "dining_table" ADD CONSTRAINT "dining_table_tenant_id_outlet_id_fkey" FOREIGN KEY ("tenant_id", "outlet_id") REFERENCES "outlet"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "dining_table" ADD CONSTRAINT "dining_table_tenant_id_area_id_fkey" FOREIGN KEY ("tenant_id", "area_id") REFERENCES "dining_area"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "pos_order" ADD CONSTRAINT "pos_order_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "pos_order" ADD CONSTRAINT "pos_order_tenant_id_outlet_id_fkey" FOREIGN KEY ("tenant_id", "outlet_id") REFERENCES "outlet"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "pos_order" ADD CONSTRAINT "pos_order_tenant_id_channel_id_fkey" FOREIGN KEY ("tenant_id", "channel_id") REFERENCES "sales_channel"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "pos_order" ADD CONSTRAINT "pos_order_tenant_id_table_id_fkey" FOREIGN KEY ("tenant_id", "table_id") REFERENCES "dining_table"("tenant_id", "id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "pos_order" ADD CONSTRAINT "pos_order_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "app_user"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "approval" ADD CONSTRAINT "approval_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "approval" ADD CONSTRAINT "approval_tenant_id_outlet_id_fkey" FOREIGN KEY ("tenant_id", "outlet_id") REFERENCES "outlet"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "approval" ADD CONSTRAINT "approval_tenant_id_order_id_fkey" FOREIGN KEY ("tenant_id", "order_id") REFERENCES "pos_order"("tenant_id", "id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "approval" ADD CONSTRAINT "approval_tenant_id_approved_by_fkey" FOREIGN KEY ("tenant_id", "approved_by") REFERENCES "app_user"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "approval" ADD CONSTRAINT "approval_tenant_id_requested_by_fkey" FOREIGN KEY ("tenant_id", "requested_by") REFERENCES "app_user"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "order_item" ADD CONSTRAINT "order_item_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "order_item" ADD CONSTRAINT "order_item_tenant_id_order_id_fkey" FOREIGN KEY ("tenant_id", "order_id") REFERENCES "pos_order"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "order_item" ADD CONSTRAINT "order_item_tenant_id_menu_item_id_fkey" FOREIGN KEY ("tenant_id", "menu_item_id") REFERENCES "menu_item"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "order_item" ADD CONSTRAINT "order_item_tenant_id_variant_id_fkey" FOREIGN KEY ("tenant_id", "variant_id") REFERENCES "variant"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "order_item" ADD CONSTRAINT "order_item_tenant_id_voided_by_fkey" FOREIGN KEY ("tenant_id", "voided_by") REFERENCES "app_user"("tenant_id", "id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "order_item" ADD CONSTRAINT "order_item_tenant_id_approval_id_fkey" FOREIGN KEY ("tenant_id", "approval_id") REFERENCES "approval"("tenant_id", "id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "payment" ADD CONSTRAINT "payment_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "payment" ADD CONSTRAINT "payment_tenant_id_order_id_fkey" FOREIGN KEY ("tenant_id", "order_id") REFERENCES "pos_order"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "payment" ADD CONSTRAINT "payment_tenant_id_received_by_fkey" FOREIGN KEY ("tenant_id", "received_by") REFERENCES "app_user"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "invoice" ADD CONSTRAINT "invoice_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_tenant_id_outlet_id_fkey" FOREIGN KEY ("tenant_id", "outlet_id") REFERENCES "outlet"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_tenant_id_order_id_fkey" FOREIGN KEY ("tenant_id", "order_id") REFERENCES "pos_order"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "invoice_sequence" ADD CONSTRAINT "invoice_sequence_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "invoice_sequence" ADD CONSTRAINT "invoice_sequence_tenant_id_outlet_id_fkey" FOREIGN KEY ("tenant_id", "outlet_id") REFERENCES "outlet"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "credit_note" ADD CONSTRAINT "credit_note_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "credit_note" ADD CONSTRAINT "credit_note_tenant_id_outlet_id_fkey" FOREIGN KEY ("tenant_id", "outlet_id") REFERENCES "outlet"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "credit_note" ADD CONSTRAINT "credit_note_tenant_id_invoice_id_fkey" FOREIGN KEY ("tenant_id", "invoice_id") REFERENCES "invoice"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "credit_note" ADD CONSTRAINT "credit_note_tenant_id_approval_id_fkey" FOREIGN KEY ("tenant_id", "approval_id") REFERENCES "approval"("tenant_id", "id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "credit_note" ADD CONSTRAINT "credit_note_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "app_user"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "order_sequence" ADD CONSTRAINT "order_sequence_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "order_sequence" ADD CONSTRAINT "order_sequence_tenant_id_outlet_id_fkey" FOREIGN KEY ("tenant_id", "outlet_id") REFERENCES "outlet"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Grants to app_user
GRANT SELECT, INSERT, UPDATE ON TABLE "dining_area" TO app_user;
GRANT SELECT, INSERT, UPDATE ON TABLE "dining_table" TO app_user;
GRANT SELECT, INSERT, UPDATE ON TABLE "pos_order" TO app_user;
GRANT SELECT, INSERT, UPDATE ON TABLE "order_item" TO app_user;
GRANT SELECT, INSERT, UPDATE ON TABLE "payment" TO app_user;
GRANT SELECT, INSERT, UPDATE ON TABLE "invoice" TO app_user;
GRANT SELECT, INSERT, UPDATE ON TABLE "invoice_sequence" TO app_user;
GRANT SELECT, INSERT, UPDATE ON TABLE "credit_note" TO app_user;
GRANT SELECT, INSERT, UPDATE ON TABLE "approval" TO app_user;
GRANT SELECT, INSERT, UPDATE ON TABLE "order_sequence" TO app_user;

-- Enable and force Row-Level Security on all new tenant tables
ALTER TABLE "dining_area" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "dining_area" FORCE ROW LEVEL SECURITY;

ALTER TABLE "dining_table" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "dining_table" FORCE ROW LEVEL SECURITY;

ALTER TABLE "pos_order" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pos_order" FORCE ROW LEVEL SECURITY;

ALTER TABLE "order_item" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "order_item" FORCE ROW LEVEL SECURITY;

ALTER TABLE "payment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "payment" FORCE ROW LEVEL SECURITY;

ALTER TABLE "invoice" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "invoice" FORCE ROW LEVEL SECURITY;

ALTER TABLE "invoice_sequence" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "invoice_sequence" FORCE ROW LEVEL SECURITY;

ALTER TABLE "credit_note" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "credit_note" FORCE ROW LEVEL SECURITY;

ALTER TABLE "approval" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "approval" FORCE ROW LEVEL SECURITY;

ALTER TABLE "order_sequence" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "order_sequence" FORCE ROW LEVEL SECURITY;

-- RLS Policies for app_user
CREATE POLICY dining_area_isolation_policy ON "dining_area"
  AS PERMISSIVE FOR ALL TO app_user
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

CREATE POLICY dining_table_isolation_policy ON "dining_table"
  AS PERMISSIVE FOR ALL TO app_user
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

CREATE POLICY pos_order_isolation_policy ON "pos_order"
  AS PERMISSIVE FOR ALL TO app_user
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

CREATE POLICY order_item_isolation_policy ON "order_item"
  AS PERMISSIVE FOR ALL TO app_user
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

CREATE POLICY payment_isolation_policy ON "payment"
  AS PERMISSIVE FOR ALL TO app_user
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

CREATE POLICY invoice_isolation_policy ON "invoice"
  AS PERMISSIVE FOR ALL TO app_user
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

CREATE POLICY invoice_sequence_isolation_policy ON "invoice_sequence"
  AS PERMISSIVE FOR ALL TO app_user
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

CREATE POLICY credit_note_isolation_policy ON "credit_note"
  AS PERMISSIVE FOR ALL TO app_user
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

CREATE POLICY approval_isolation_policy ON "approval"
  AS PERMISSIVE FOR ALL TO app_user
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

CREATE POLICY order_sequence_isolation_policy ON "order_sequence"
  AS PERMISSIVE FOR ALL TO app_user
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
