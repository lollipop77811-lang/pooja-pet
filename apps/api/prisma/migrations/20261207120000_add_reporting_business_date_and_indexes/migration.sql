-- Add outlet_id and business_date for reporting queries and backfill from existing records

-- 1. order_item: add outlet_id and business_date
ALTER TABLE "order_item" ADD COLUMN "outlet_id" UUID;
ALTER TABLE "order_item" ADD COLUMN "business_date" TEXT;

UPDATE "order_item" oi
SET "outlet_id" = o."outlet_id",
    "business_date" = o."business_date"
FROM "pos_order" o
WHERE o."id" = oi."order_id" AND o."tenant_id" = oi."tenant_id";

ALTER TABLE "order_item" ALTER COLUMN "outlet_id" SET NOT NULL;
ALTER TABLE "order_item" ALTER COLUMN "business_date" SET NOT NULL;

ALTER TABLE "order_item"
  ADD CONSTRAINT "order_item_tenant_id_outlet_id_fkey"
  FOREIGN KEY ("tenant_id", "outlet_id") REFERENCES "outlet"("tenant_id", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "order_item_tenant_id_outlet_id_business_date_idx"
  ON "order_item"("tenant_id", "outlet_id", "business_date");

-- 2. payment: add outlet_id and business_date
ALTER TABLE "payment" ADD COLUMN "outlet_id" UUID;
ALTER TABLE "payment" ADD COLUMN "business_date" TEXT;

UPDATE "payment" p
SET "outlet_id" = o."outlet_id",
    "business_date" = o."business_date"
FROM "pos_order" o
WHERE o."id" = p."order_id" AND o."tenant_id" = p."tenant_id";

ALTER TABLE "payment" ALTER COLUMN "outlet_id" SET NOT NULL;
ALTER TABLE "payment" ALTER COLUMN "business_date" SET NOT NULL;

ALTER TABLE "payment"
  ADD CONSTRAINT "payment_tenant_id_outlet_id_fkey"
  FOREIGN KEY ("tenant_id", "outlet_id") REFERENCES "outlet"("tenant_id", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "payment_tenant_id_outlet_id_business_date_idx"
  ON "payment"("tenant_id", "outlet_id", "business_date");

-- 3. invoice: add business_date
ALTER TABLE "invoice" ADD COLUMN "business_date" TEXT;

UPDATE "invoice" i
SET "business_date" = o."business_date"
FROM "pos_order" o
WHERE o."id" = i."order_id" AND o."tenant_id" = i."tenant_id";

ALTER TABLE "invoice" ALTER COLUMN "business_date" SET NOT NULL;

CREATE INDEX "invoice_tenant_id_outlet_id_business_date_idx"
  ON "invoice"("tenant_id", "outlet_id", "business_date");

-- 4. credit_note: add business_date (IST business date when credit note was issued)
ALTER TABLE "credit_note" ADD COLUMN "business_date" TEXT;

UPDATE "credit_note" cn
SET "business_date" = TO_CHAR(
  (
    (cn."created_at" AT TIME ZONE 'UTC')
    + INTERVAL '330 minutes'
    - MAKE_INTERVAL(hours => COALESCE(NULLIF(o."settings"->>'businessDayStartHour', '')::int, 4))
  )::date,
  'YYYY-MM-DD'
)
FROM "outlet" o
WHERE o."id" = cn."outlet_id" AND o."tenant_id" = cn."tenant_id";

ALTER TABLE "credit_note" ALTER COLUMN "business_date" SET NOT NULL;

CREATE INDEX "credit_note_tenant_id_outlet_id_business_date_idx"
  ON "credit_note"("tenant_id", "outlet_id", "business_date");
