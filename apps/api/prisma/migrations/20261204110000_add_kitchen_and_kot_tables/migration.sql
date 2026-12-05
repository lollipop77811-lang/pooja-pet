-- CreateEnum
CREATE TYPE "OrderItemKitchenStatus" AS ENUM ('PENDING', 'SENT', 'PREPARING', 'READY', 'SERVED', 'CANCELLED');
CREATE TYPE "KotKind" AS ENUM ('NEW', 'CANCEL');
CREATE TYPE "KotStatus" AS ENUM ('NEW', 'PREPARING', 'READY', 'SERVED');
CREATE TYPE "KotPrintStatus" AS ENUM ('NOT_PRINTED', 'QUEUED', 'PRINTED', 'FAILED');

-- AlterTable: order_item
ALTER TABLE "order_item"
    ADD COLUMN "sent_qty" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "kitchen_status" "OrderItemKitchenStatus" NOT NULL DEFAULT 'PENDING';

CREATE UNIQUE INDEX "order_item_tenant_id_id_key" ON "order_item"("tenant_id", "id");

-- CreateTable: kitchen_station
CREATE TABLE "kitchen_station" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "outlet_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "kitchen_station_pkey" PRIMARY KEY ("id")
);

-- CreateTable: station_route
CREATE TABLE "station_route" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "outlet_id" UUID NOT NULL,
    "station_id" UUID NOT NULL,
    "category_id" UUID,
    "item_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "station_route_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "station_route_target_check" CHECK (
        ("category_id" IS NOT NULL AND "item_id" IS NULL)
        OR ("category_id" IS NULL AND "item_id" IS NOT NULL)
    )
);

-- CreateTable: station_printer
CREATE TABLE "station_printer" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "station_id" UUID NOT NULL,
    "printer_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "station_printer_pkey" PRIMARY KEY ("id")
);

-- CreateTable: kot
CREATE TABLE "kot" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "outlet_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "station_id" UUID NOT NULL,
    "kot_number" INTEGER NOT NULL,
    "business_date" TEXT NOT NULL,
    "kind" "KotKind" NOT NULL DEFAULT 'NEW',
    "status" "KotStatus" NOT NULL DEFAULT 'NEW',
    "created_by" UUID NOT NULL,
    "sent_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ready_at" TIMESTAMP(3),
    "served_at" TIMESTAMP(3),
    "print_status" "KotPrintStatus" NOT NULL DEFAULT 'NOT_PRINTED',
    "reprint_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "kot_pkey" PRIMARY KEY ("id")
);

-- CreateTable: kot_item
CREATE TABLE "kot_item" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "kot_id" UUID NOT NULL,
    "order_item_id" UUID NOT NULL,
    "item_name" TEXT NOT NULL,
    "variant_name" TEXT NOT NULL,
    "addons" JSONB NOT NULL DEFAULT '[]',
    "qty" INTEGER NOT NULL,
    "notes" TEXT,
    "status" "KotStatus" NOT NULL DEFAULT 'NEW',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "kot_item_pkey" PRIMARY KEY ("id")
);

-- CreateTable: kot_sequence
CREATE TABLE "kot_sequence" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "outlet_id" UUID NOT NULL,
    "business_date" TEXT NOT NULL,
    "next_no" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "kot_sequence_pkey" PRIMARY KEY ("id")
);

-- CreateIndexes
CREATE UNIQUE INDEX "kitchen_station_tenant_id_id_key" ON "kitchen_station"("tenant_id", "id");
CREATE UNIQUE INDEX "kitchen_station_one_default_per_outlet_idx" ON "kitchen_station"("tenant_id", "outlet_id") WHERE "is_default" = true AND "archived_at" IS NULL;
CREATE INDEX "kitchen_station_tenant_id_idx" ON "kitchen_station"("tenant_id");
CREATE INDEX "kitchen_station_tenant_id_outlet_id_idx" ON "kitchen_station"("tenant_id", "outlet_id");

CREATE UNIQUE INDEX "station_route_outlet_id_category_id_key" ON "station_route"("outlet_id", "category_id");
CREATE UNIQUE INDEX "station_route_outlet_id_item_id_key" ON "station_route"("outlet_id", "item_id");
CREATE UNIQUE INDEX "station_route_tenant_id_id_key" ON "station_route"("tenant_id", "id");
CREATE INDEX "station_route_tenant_id_idx" ON "station_route"("tenant_id");
CREATE INDEX "station_route_tenant_id_outlet_id_idx" ON "station_route"("tenant_id", "outlet_id");
CREATE INDEX "station_route_tenant_id_station_id_idx" ON "station_route"("tenant_id", "station_id");

CREATE UNIQUE INDEX "station_printer_station_id_printer_id_key" ON "station_printer"("station_id", "printer_id");
CREATE UNIQUE INDEX "station_printer_tenant_id_id_key" ON "station_printer"("tenant_id", "id");
CREATE INDEX "station_printer_tenant_id_idx" ON "station_printer"("tenant_id");
CREATE INDEX "station_printer_tenant_id_station_id_idx" ON "station_printer"("tenant_id", "station_id");

CREATE UNIQUE INDEX "kot_outlet_id_business_date_kot_number_key" ON "kot"("outlet_id", "business_date", "kot_number");
CREATE UNIQUE INDEX "kot_tenant_id_id_key" ON "kot"("tenant_id", "id");
CREATE INDEX "kot_tenant_id_idx" ON "kot"("tenant_id");
CREATE INDEX "kot_tenant_id_outlet_id_status_idx" ON "kot"("tenant_id", "outlet_id", "status");
CREATE INDEX "kot_tenant_id_outlet_id_business_date_idx" ON "kot"("tenant_id", "outlet_id", "business_date");
CREATE INDEX "kot_tenant_id_order_id_idx" ON "kot"("tenant_id", "order_id");

CREATE UNIQUE INDEX "kot_item_tenant_id_id_key" ON "kot_item"("tenant_id", "id");
CREATE INDEX "kot_item_tenant_id_idx" ON "kot_item"("tenant_id");
CREATE INDEX "kot_item_tenant_id_kot_id_idx" ON "kot_item"("tenant_id", "kot_id");
CREATE INDEX "kot_item_tenant_id_order_item_id_idx" ON "kot_item"("tenant_id", "order_item_id");

CREATE UNIQUE INDEX "kot_sequence_outlet_id_business_date_key" ON "kot_sequence"("outlet_id", "business_date");
CREATE INDEX "kot_sequence_tenant_id_idx" ON "kot_sequence"("tenant_id");

-- AddForeignKeys
ALTER TABLE "kitchen_station" ADD CONSTRAINT "kitchen_station_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "kitchen_station" ADD CONSTRAINT "kitchen_station_tenant_id_outlet_id_fkey" FOREIGN KEY ("tenant_id", "outlet_id") REFERENCES "outlet"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "station_route" ADD CONSTRAINT "station_route_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "station_route" ADD CONSTRAINT "station_route_tenant_id_outlet_id_fkey" FOREIGN KEY ("tenant_id", "outlet_id") REFERENCES "outlet"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "station_route" ADD CONSTRAINT "station_route_tenant_id_station_id_fkey" FOREIGN KEY ("tenant_id", "station_id") REFERENCES "kitchen_station"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "station_route" ADD CONSTRAINT "station_route_tenant_id_category_id_fkey" FOREIGN KEY ("tenant_id", "category_id") REFERENCES "menu_category"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "station_route" ADD CONSTRAINT "station_route_tenant_id_item_id_fkey" FOREIGN KEY ("tenant_id", "item_id") REFERENCES "menu_item"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "station_printer" ADD CONSTRAINT "station_printer_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "station_printer" ADD CONSTRAINT "station_printer_tenant_id_station_id_fkey" FOREIGN KEY ("tenant_id", "station_id") REFERENCES "kitchen_station"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "station_printer" ADD CONSTRAINT "station_printer_tenant_id_printer_id_fkey" FOREIGN KEY ("tenant_id", "printer_id") REFERENCES "printer"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "kot" ADD CONSTRAINT "kot_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "kot" ADD CONSTRAINT "kot_tenant_id_outlet_id_fkey" FOREIGN KEY ("tenant_id", "outlet_id") REFERENCES "outlet"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "kot" ADD CONSTRAINT "kot_tenant_id_order_id_fkey" FOREIGN KEY ("tenant_id", "order_id") REFERENCES "pos_order"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "kot" ADD CONSTRAINT "kot_tenant_id_station_id_fkey" FOREIGN KEY ("tenant_id", "station_id") REFERENCES "kitchen_station"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "kot" ADD CONSTRAINT "kot_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "app_user"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "kot_item" ADD CONSTRAINT "kot_item_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "kot_item" ADD CONSTRAINT "kot_item_tenant_id_kot_id_fkey" FOREIGN KEY ("tenant_id", "kot_id") REFERENCES "kot"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "kot_item" ADD CONSTRAINT "kot_item_tenant_id_order_item_id_fkey" FOREIGN KEY ("tenant_id", "order_item_id") REFERENCES "order_item"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "kot_sequence" ADD CONSTRAINT "kot_sequence_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "kot_sequence" ADD CONSTRAINT "kot_sequence_tenant_id_outlet_id_fkey" FOREIGN KEY ("tenant_id", "outlet_id") REFERENCES "outlet"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Backfill default "Kitchen" station for every existing outlet
INSERT INTO "kitchen_station" ("tenant_id", "outlet_id", "name", "is_default", "sort_order", "updated_at")
SELECT o."tenant_id", o."id", 'Kitchen', true, 0, NOW()
FROM "outlet" o
WHERE NOT EXISTS (
    SELECT 1 FROM "kitchen_station" ks
    WHERE ks."tenant_id" = o."tenant_id" AND ks."outlet_id" = o."id" AND ks."is_default" = true
);

-- Grants to app_user
GRANT SELECT, INSERT, UPDATE, DELETE ON "station_route", "station_printer" TO app_user;
GRANT SELECT, INSERT, UPDATE ON "kitchen_station", "kot", "kot_item", "kot_sequence" TO app_user;

-- Enable and Force Row Level Security
ALTER TABLE "kitchen_station" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "kitchen_station" FORCE ROW LEVEL SECURITY;
CREATE POLICY kitchen_station_tenant_isolation ON "kitchen_station"
    AS PERMISSIVE FOR ALL TO app_user
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE "station_route" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "station_route" FORCE ROW LEVEL SECURITY;
CREATE POLICY station_route_tenant_isolation ON "station_route"
    AS PERMISSIVE FOR ALL TO app_user
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE "station_printer" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "station_printer" FORCE ROW LEVEL SECURITY;
CREATE POLICY station_printer_tenant_isolation ON "station_printer"
    AS PERMISSIVE FOR ALL TO app_user
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE "kot" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "kot" FORCE ROW LEVEL SECURITY;
CREATE POLICY kot_tenant_isolation ON "kot"
    AS PERMISSIVE FOR ALL TO app_user
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE "kot_item" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "kot_item" FORCE ROW LEVEL SECURITY;
CREATE POLICY kot_item_tenant_isolation ON "kot_item"
    AS PERMISSIVE FOR ALL TO app_user
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE "kot_sequence" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "kot_sequence" FORCE ROW LEVEL SECURITY;
CREATE POLICY kot_sequence_tenant_isolation ON "kot_sequence"
    AS PERMISSIVE FOR ALL TO app_user
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
