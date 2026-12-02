-- CreateEnum
CREATE TYPE "FoodType" AS ENUM ('VEG', 'NON_VEG', 'EGG', 'NONE');

-- AlterTable: add menu_version to tenant
ALTER TABLE "tenant" ADD COLUMN "menu_version" INTEGER NOT NULL DEFAULT 1;

-- CreateIndex: composite unique on outlet(tenant_id, id) for composite FKs
CREATE UNIQUE INDEX "outlet_tenant_id_id_key" ON "outlet"("tenant_id", "id");

-- CreateTable: sales_channel
CREATE TABLE "sales_channel" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sales_channel_pkey" PRIMARY KEY ("id")
);

-- CreateTable: tax_rule
CREATE TABLE "tax_rule" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "rate_bp" INTEGER NOT NULL,
    "hsn_code" TEXT,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tax_rule_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "tax_rule_rate_bp_check" CHECK ("rate_bp" >= 0 AND "rate_bp" <= 4000)
);

-- CreateTable: menu_category
CREATE TABLE "menu_category" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "menu_category_pkey" PRIMARY KEY ("id")
);

-- CreateTable: menu_item
CREATE TABLE "menu_item" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "category_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "food_type" "FoodType" NOT NULL DEFAULT 'NONE',
    "tax_rule_id" UUID NOT NULL,
    "image_key" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "menu_item_pkey" PRIMARY KEY ("id")
);

-- CreateTable: variant
CREATE TABLE "variant" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "price_paise" INTEGER NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "variant_pkey" PRIMARY KEY ("id")
);

-- CreateTable: channel_price
CREATE TABLE "channel_price" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "variant_id" UUID NOT NULL,
    "channel_id" UUID NOT NULL,
    "price_paise" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "channel_price_pkey" PRIMARY KEY ("id")
);

-- CreateTable: addon_group
CREATE TABLE "addon_group" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "min_select" INTEGER NOT NULL DEFAULT 0,
    "max_select" INTEGER NOT NULL DEFAULT 1,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "addon_group_pkey" PRIMARY KEY ("id")
);

-- CreateTable: addon
CREATE TABLE "addon" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "group_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "price_paise" INTEGER NOT NULL,
    "food_type" "FoodType" NOT NULL DEFAULT 'NONE',
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "addon_pkey" PRIMARY KEY ("id")
);

-- CreateTable: item_addon_group
CREATE TABLE "item_addon_group" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "group_id" UUID NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "item_addon_group_pkey" PRIMARY KEY ("id")
);

-- CreateTable: item_outlet_availability
CREATE TABLE "item_outlet_availability" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "outlet_id" UUID NOT NULL,
    "is_available" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "item_outlet_availability_pkey" PRIMARY KEY ("id")
);

-- Indexes & Composite Unique Keys
CREATE INDEX "sales_channel_tenant_id_idx" ON "sales_channel"("tenant_id");
CREATE UNIQUE INDEX "sales_channel_tenant_id_code_key" ON "sales_channel"("tenant_id", "code");
CREATE UNIQUE INDEX "sales_channel_tenant_id_id_key" ON "sales_channel"("tenant_id", "id");

CREATE INDEX "tax_rule_tenant_id_idx" ON "tax_rule"("tenant_id");
CREATE UNIQUE INDEX "tax_rule_tenant_id_id_key" ON "tax_rule"("tenant_id", "id");

CREATE INDEX "menu_category_tenant_id_idx" ON "menu_category"("tenant_id");
CREATE UNIQUE INDEX "menu_category_tenant_id_id_key" ON "menu_category"("tenant_id", "id");

CREATE INDEX "menu_item_tenant_id_idx" ON "menu_item"("tenant_id");
CREATE INDEX "menu_item_tenant_id_category_id_idx" ON "menu_item"("tenant_id", "category_id");
CREATE INDEX "menu_item_tenant_id_tax_rule_id_idx" ON "menu_item"("tenant_id", "tax_rule_id");
CREATE UNIQUE INDEX "menu_item_tenant_id_id_key" ON "menu_item"("tenant_id", "id");

CREATE INDEX "variant_tenant_id_idx" ON "variant"("tenant_id");
CREATE INDEX "variant_tenant_id_item_id_idx" ON "variant"("tenant_id", "item_id");
CREATE UNIQUE INDEX "variant_tenant_id_id_key" ON "variant"("tenant_id", "id");

CREATE INDEX "channel_price_tenant_id_idx" ON "channel_price"("tenant_id");
CREATE UNIQUE INDEX "channel_price_variant_id_channel_id_key" ON "channel_price"("variant_id", "channel_id");

CREATE INDEX "addon_group_tenant_id_idx" ON "addon_group"("tenant_id");
CREATE UNIQUE INDEX "addon_group_tenant_id_id_key" ON "addon_group"("tenant_id", "id");

CREATE INDEX "addon_tenant_id_idx" ON "addon"("tenant_id");
CREATE INDEX "addon_tenant_id_group_id_idx" ON "addon"("tenant_id", "group_id");

CREATE INDEX "item_addon_group_tenant_id_idx" ON "item_addon_group"("tenant_id");
CREATE UNIQUE INDEX "item_addon_group_item_id_group_id_key" ON "item_addon_group"("item_id", "group_id");

CREATE INDEX "item_outlet_availability_tenant_id_idx" ON "item_outlet_availability"("tenant_id");
CREATE INDEX "item_outlet_availability_tenant_id_outlet_id_idx" ON "item_outlet_availability"("tenant_id", "outlet_id");
CREATE UNIQUE INDEX "item_outlet_availability_item_id_outlet_id_key" ON "item_outlet_availability"("item_id", "outlet_id");

-- Foreign Keys (Composite tenant_id, id FKs prevent cross-tenant references)
ALTER TABLE "sales_channel" ADD CONSTRAINT "sales_channel_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "tax_rule" ADD CONSTRAINT "tax_rule_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "menu_category" ADD CONSTRAINT "menu_category_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "menu_item" ADD CONSTRAINT "menu_item_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "menu_item" ADD CONSTRAINT "menu_item_tenant_id_category_id_fkey" FOREIGN KEY ("tenant_id", "category_id") REFERENCES "menu_category"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "menu_item" ADD CONSTRAINT "menu_item_tenant_id_tax_rule_id_fkey" FOREIGN KEY ("tenant_id", "tax_rule_id") REFERENCES "tax_rule"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "variant" ADD CONSTRAINT "variant_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "variant" ADD CONSTRAINT "variant_tenant_id_item_id_fkey" FOREIGN KEY ("tenant_id", "item_id") REFERENCES "menu_item"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "channel_price" ADD CONSTRAINT "channel_price_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "channel_price" ADD CONSTRAINT "channel_price_tenant_id_variant_id_fkey" FOREIGN KEY ("tenant_id", "variant_id") REFERENCES "variant"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "channel_price" ADD CONSTRAINT "channel_price_tenant_id_channel_id_fkey" FOREIGN KEY ("tenant_id", "channel_id") REFERENCES "sales_channel"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "addon_group" ADD CONSTRAINT "addon_group_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "addon" ADD CONSTRAINT "addon_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "addon" ADD CONSTRAINT "addon_tenant_id_group_id_fkey" FOREIGN KEY ("tenant_id", "group_id") REFERENCES "addon_group"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "item_addon_group" ADD CONSTRAINT "item_addon_group_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "item_addon_group" ADD CONSTRAINT "item_addon_group_tenant_id_item_id_fkey" FOREIGN KEY ("tenant_id", "item_id") REFERENCES "menu_item"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "item_addon_group" ADD CONSTRAINT "item_addon_group_tenant_id_group_id_fkey" FOREIGN KEY ("tenant_id", "group_id") REFERENCES "addon_group"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "item_outlet_availability" ADD CONSTRAINT "item_outlet_availability_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "item_outlet_availability" ADD CONSTRAINT "item_outlet_availability_tenant_id_item_id_fkey" FOREIGN KEY ("tenant_id", "item_id") REFERENCES "menu_item"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "item_outlet_availability" ADD CONSTRAINT "item_outlet_availability_tenant_id_outlet_id_fkey" FOREIGN KEY ("tenant_id", "outlet_id") REFERENCES "outlet"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Grants to app_user (no DELETE on archived_at tables)
GRANT SELECT, INSERT, UPDATE ON TABLE "sales_channel" TO app_user;
GRANT SELECT, INSERT, UPDATE ON TABLE "tax_rule" TO app_user;
GRANT SELECT, INSERT, UPDATE ON TABLE "menu_category" TO app_user;
GRANT SELECT, INSERT, UPDATE ON TABLE "menu_item" TO app_user;
GRANT SELECT, INSERT, UPDATE ON TABLE "variant" TO app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "channel_price" TO app_user;
GRANT SELECT, INSERT, UPDATE ON TABLE "addon_group" TO app_user;
GRANT SELECT, INSERT, UPDATE ON TABLE "addon" TO app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "item_addon_group" TO app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "item_outlet_availability" TO app_user;

-- Enable and force Row-Level Security on all new tenant tables
ALTER TABLE "sales_channel" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "sales_channel" FORCE ROW LEVEL SECURITY;

ALTER TABLE "tax_rule" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tax_rule" FORCE ROW LEVEL SECURITY;

ALTER TABLE "menu_category" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "menu_category" FORCE ROW LEVEL SECURITY;

ALTER TABLE "menu_item" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "menu_item" FORCE ROW LEVEL SECURITY;

ALTER TABLE "variant" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "variant" FORCE ROW LEVEL SECURITY;

ALTER TABLE "channel_price" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "channel_price" FORCE ROW LEVEL SECURITY;

ALTER TABLE "addon_group" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "addon_group" FORCE ROW LEVEL SECURITY;

ALTER TABLE "addon" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "addon" FORCE ROW LEVEL SECURITY;

ALTER TABLE "item_addon_group" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "item_addon_group" FORCE ROW LEVEL SECURITY;

ALTER TABLE "item_outlet_availability" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "item_outlet_availability" FORCE ROW LEVEL SECURITY;

-- RLS Policies for app_user
CREATE POLICY sales_channel_isolation_policy ON "sales_channel"
  AS PERMISSIVE FOR ALL TO app_user
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

CREATE POLICY tax_rule_isolation_policy ON "tax_rule"
  AS PERMISSIVE FOR ALL TO app_user
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

CREATE POLICY menu_category_isolation_policy ON "menu_category"
  AS PERMISSIVE FOR ALL TO app_user
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

CREATE POLICY menu_item_isolation_policy ON "menu_item"
  AS PERMISSIVE FOR ALL TO app_user
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

CREATE POLICY variant_isolation_policy ON "variant"
  AS PERMISSIVE FOR ALL TO app_user
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

CREATE POLICY channel_price_isolation_policy ON "channel_price"
  AS PERMISSIVE FOR ALL TO app_user
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

CREATE POLICY addon_group_isolation_policy ON "addon_group"
  AS PERMISSIVE FOR ALL TO app_user
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

CREATE POLICY addon_isolation_policy ON "addon"
  AS PERMISSIVE FOR ALL TO app_user
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

CREATE POLICY item_addon_group_isolation_policy ON "item_addon_group"
  AS PERMISSIVE FOR ALL TO app_user
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

CREATE POLICY item_outlet_availability_isolation_policy ON "item_outlet_availability"
  AS PERMISSIVE FOR ALL TO app_user
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
