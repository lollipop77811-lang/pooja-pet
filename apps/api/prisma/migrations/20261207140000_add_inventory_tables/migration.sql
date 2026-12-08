-- Stage 5 Inventory schema: 13 tenant-owned tables with composite FKs, RLS enabled + forced, and app_user grants

-- Prerequisite unique index on addon(tenant_id, id) for composite FK from recipe
CREATE UNIQUE INDEX "addon_tenant_id_id_key" ON "addon"("tenant_id", "id");

-- Enums
CREATE TYPE "IngredientBaseUnit" AS ENUM ('G', 'ML', 'PC');
CREATE TYPE "PurchaseStatus" AS ENUM ('DRAFT', 'POSTED', 'CANCELLED');
CREATE TYPE "StockMovementType" AS ENUM ('OPENING', 'PURCHASE', 'SALE', 'SALE_REVERSAL', 'WASTAGE', 'ADJUSTMENT', 'COUNT');
CREATE TYPE "StockCountStatus" AS ENUM ('DRAFT', 'POSTED');
CREATE TYPE "OutboxEventStatus" AS ENUM ('PENDING', 'DONE', 'FAILED');

-- 1. ingredient
CREATE TABLE "ingredient" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "sku" TEXT,
    "base_unit" "IngredientBaseUnit" NOT NULL,
    "category" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ingredient_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ingredient_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ingredient_tenant_id_id_key" ON "ingredient"("tenant_id", "id");
CREATE UNIQUE INDEX "ingredient_tenant_id_name_key" ON "ingredient"("tenant_id", "name");
CREATE INDEX "ingredient_tenant_id_idx" ON "ingredient"("tenant_id");

-- 2. ingredient_unit
CREATE TABLE "ingredient_unit" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "ingredient_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "factor" DECIMAL(14,3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ingredient_unit_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ingredient_unit_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ingredient_unit_tenant_id_ingredient_id_fkey" FOREIGN KEY ("tenant_id", "ingredient_id") REFERENCES "ingredient"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ingredient_unit_tenant_id_id_key" ON "ingredient_unit"("tenant_id", "id");
CREATE UNIQUE INDEX "ingredient_unit_tenant_id_ingredient_id_name_key" ON "ingredient_unit"("tenant_id", "ingredient_id", "name");
CREATE INDEX "ingredient_unit_tenant_id_idx" ON "ingredient_unit"("tenant_id");

-- 3. ingredient_outlet
CREATE TABLE "ingredient_outlet" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "ingredient_id" UUID NOT NULL,
    "outlet_id" UUID NOT NULL,
    "reorder_level" DECIMAL(14,3) NOT NULL DEFAULT 0,
    "par_level" DECIMAL(14,3),
    "is_tracked" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ingredient_outlet_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ingredient_outlet_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ingredient_outlet_tenant_id_ingredient_id_fkey" FOREIGN KEY ("tenant_id", "ingredient_id") REFERENCES "ingredient"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ingredient_outlet_tenant_id_outlet_id_fkey" FOREIGN KEY ("tenant_id", "outlet_id") REFERENCES "outlet"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ingredient_outlet_tenant_id_outlet_id_ingredient_id_key" ON "ingredient_outlet"("tenant_id", "outlet_id", "ingredient_id");
CREATE INDEX "ingredient_outlet_tenant_id_idx" ON "ingredient_outlet"("tenant_id");

-- 4. supplier
CREATE TABLE "supplier" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "gstin" TEXT,
    "address" TEXT,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "supplier_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "supplier_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "supplier_tenant_id_id_key" ON "supplier"("tenant_id", "id");
CREATE INDEX "supplier_tenant_id_idx" ON "supplier"("tenant_id");

-- 5. purchase
CREATE TABLE "purchase" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "outlet_id" UUID NOT NULL,
    "supplier_id" UUID NOT NULL,
    "invoice_no" TEXT NOT NULL,
    "invoice_date" TEXT NOT NULL,
    "business_date" TEXT NOT NULL,
    "status" "PurchaseStatus" NOT NULL DEFAULT 'DRAFT',
    "subtotal_paise" INTEGER NOT NULL DEFAULT 0,
    "tax_paise" INTEGER NOT NULL DEFAULT 0,
    "other_charges_paise" INTEGER NOT NULL DEFAULT 0,
    "total_paise" INTEGER NOT NULL DEFAULT 0,
    "notes" TEXT,
    "created_by" UUID NOT NULL,
    "posted_by" UUID,
    "posted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "purchase_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "purchase_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "purchase_tenant_id_outlet_id_fkey" FOREIGN KEY ("tenant_id", "outlet_id") REFERENCES "outlet"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "purchase_tenant_id_supplier_id_fkey" FOREIGN KEY ("tenant_id", "supplier_id") REFERENCES "supplier"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "purchase_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "app_user"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "purchase_tenant_id_posted_by_fkey" FOREIGN KEY ("tenant_id", "posted_by") REFERENCES "app_user"("tenant_id", "id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "purchase_tenant_id_id_key" ON "purchase"("tenant_id", "id");
CREATE INDEX "purchase_tenant_id_idx" ON "purchase"("tenant_id");
CREATE INDEX "purchase_tenant_id_outlet_id_business_date_idx" ON "purchase"("tenant_id", "outlet_id", "business_date");

-- 6. purchase_line
CREATE TABLE "purchase_line" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "purchase_id" UUID NOT NULL,
    "ingredient_id" UUID NOT NULL,
    "unit_id" UUID NOT NULL,
    "qty" DECIMAL(14,3) NOT NULL,
    "qty_base" DECIMAL(14,3) NOT NULL,
    "unit_price_paise" INTEGER NOT NULL,
    "tax_rate_bp" INTEGER NOT NULL DEFAULT 0,
    "line_total_paise" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "purchase_line_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "purchase_line_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "purchase_line_tenant_id_purchase_id_fkey" FOREIGN KEY ("tenant_id", "purchase_id") REFERENCES "purchase"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "purchase_line_tenant_id_ingredient_id_fkey" FOREIGN KEY ("tenant_id", "ingredient_id") REFERENCES "ingredient"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "purchase_line_tenant_id_unit_id_fkey" FOREIGN KEY ("tenant_id", "unit_id") REFERENCES "ingredient_unit"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "purchase_line_tenant_id_idx" ON "purchase_line"("tenant_id");
CREATE INDEX "purchase_line_tenant_id_purchase_id_idx" ON "purchase_line"("tenant_id", "purchase_id");

-- 7. stock_movement
CREATE TABLE "stock_movement" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "outlet_id" UUID NOT NULL,
    "ingredient_id" UUID NOT NULL,
    "type" "StockMovementType" NOT NULL,
    "qty_base" DECIMAL(14,3) NOT NULL,
    "unit_cost_paise" DECIMAL(14,4) NOT NULL,
    "value_paise" INTEGER NOT NULL,
    "reference_type" TEXT NOT NULL,
    "reference_id" TEXT NOT NULL,
    "business_date" TEXT NOT NULL,
    "reason" TEXT,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_movement_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "stock_movement_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "stock_movement_tenant_id_outlet_id_fkey" FOREIGN KEY ("tenant_id", "outlet_id") REFERENCES "outlet"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "stock_movement_tenant_id_ingredient_id_fkey" FOREIGN KEY ("tenant_id", "ingredient_id") REFERENCES "ingredient"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "stock_movement_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "app_user"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "stock_movement_reference_type_reference_id_ingredient_id_ty_key" ON "stock_movement"("reference_type", "reference_id", "ingredient_id", "type");
CREATE INDEX "stock_movement_tenant_id_idx" ON "stock_movement"("tenant_id");
CREATE INDEX "stock_movement_tenant_id_outlet_id_ingredient_id_created_at_idx" ON "stock_movement"("tenant_id", "outlet_id", "ingredient_id", "created_at");
CREATE INDEX "stock_movement_tenant_id_outlet_id_business_date_idx" ON "stock_movement"("tenant_id", "outlet_id", "business_date");

-- 8. stock_balance
CREATE TABLE "stock_balance" (
    "tenant_id" UUID NOT NULL,
    "outlet_id" UUID NOT NULL,
    "ingredient_id" UUID NOT NULL,
    "qty_base" DECIMAL(14,3) NOT NULL DEFAULT 0,
    "avg_cost_paise" DECIMAL(14,4) NOT NULL DEFAULT 0,
    "value_paise" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_balance_pkey" PRIMARY KEY ("outlet_id", "ingredient_id"),
    CONSTRAINT "stock_balance_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "stock_balance_tenant_id_outlet_id_fkey" FOREIGN KEY ("tenant_id", "outlet_id") REFERENCES "outlet"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "stock_balance_tenant_id_ingredient_id_fkey" FOREIGN KEY ("tenant_id", "ingredient_id") REFERENCES "ingredient"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "stock_balance_tenant_id_idx" ON "stock_balance"("tenant_id");

-- 9. recipe
CREATE TABLE "recipe" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "variant_id" UUID,
    "addon_id" UUID,
    "notes" TEXT,
    "updated_by" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recipe_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "recipe_exactly_one_target_chk" CHECK (((variant_id IS NOT NULL)::int + (addon_id IS NOT NULL)::int) = 1),
    CONSTRAINT "recipe_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "recipe_tenant_id_variant_id_fkey" FOREIGN KEY ("tenant_id", "variant_id") REFERENCES "variant"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "recipe_tenant_id_addon_id_fkey" FOREIGN KEY ("tenant_id", "addon_id") REFERENCES "addon"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "recipe_tenant_id_updated_by_fkey" FOREIGN KEY ("tenant_id", "updated_by") REFERENCES "app_user"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "recipe_tenant_id_id_key" ON "recipe"("tenant_id", "id");
CREATE UNIQUE INDEX "recipe_tenant_id_variant_id_key" ON "recipe"("tenant_id", "variant_id") WHERE "variant_id" IS NOT NULL;
CREATE UNIQUE INDEX "recipe_tenant_id_addon_id_key" ON "recipe"("tenant_id", "addon_id") WHERE "addon_id" IS NOT NULL;
CREATE INDEX "recipe_tenant_id_idx" ON "recipe"("tenant_id");

-- 10. recipe_line
CREATE TABLE "recipe_line" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "recipe_id" UUID NOT NULL,
    "ingredient_id" UUID NOT NULL,
    "qty_base" DECIMAL(14,3) NOT NULL,
    "wastage_bp" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recipe_line_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "recipe_line_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "recipe_line_tenant_id_recipe_id_fkey" FOREIGN KEY ("tenant_id", "recipe_id") REFERENCES "recipe"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "recipe_line_tenant_id_ingredient_id_fkey" FOREIGN KEY ("tenant_id", "ingredient_id") REFERENCES "ingredient"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "recipe_line_tenant_id_idx" ON "recipe_line"("tenant_id");
CREATE INDEX "recipe_line_tenant_id_recipe_id_idx" ON "recipe_line"("tenant_id", "recipe_id");

-- 11. stock_count
CREATE TABLE "stock_count" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "outlet_id" UUID NOT NULL,
    "business_date" TEXT NOT NULL,
    "status" "StockCountStatus" NOT NULL DEFAULT 'DRAFT',
    "counted_by" UUID NOT NULL,
    "posted_by" UUID,
    "posted_at" TIMESTAMP(3),
    "notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_count_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "stock_count_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "stock_count_tenant_id_outlet_id_fkey" FOREIGN KEY ("tenant_id", "outlet_id") REFERENCES "outlet"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "stock_count_tenant_id_counted_by_fkey" FOREIGN KEY ("tenant_id", "counted_by") REFERENCES "app_user"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "stock_count_tenant_id_posted_by_fkey" FOREIGN KEY ("tenant_id", "posted_by") REFERENCES "app_user"("tenant_id", "id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "stock_count_tenant_id_id_key" ON "stock_count"("tenant_id", "id");
CREATE INDEX "stock_count_tenant_id_idx" ON "stock_count"("tenant_id");
CREATE INDEX "stock_count_tenant_id_outlet_id_business_date_idx" ON "stock_count"("tenant_id", "outlet_id", "business_date");

-- 12. stock_count_line
CREATE TABLE "stock_count_line" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "stock_count_id" UUID NOT NULL,
    "ingredient_id" UUID NOT NULL,
    "system_qty" DECIMAL(14,3) NOT NULL,
    "counted_qty" DECIMAL(14,3) NOT NULL,
    "difference_qty" DECIMAL(14,3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_count_line_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "stock_count_line_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "stock_count_line_tenant_id_stock_count_id_fkey" FOREIGN KEY ("tenant_id", "stock_count_id") REFERENCES "stock_count"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "stock_count_line_tenant_id_ingredient_id_fkey" FOREIGN KEY ("tenant_id", "ingredient_id") REFERENCES "ingredient"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "stock_count_line_tenant_id_idx" ON "stock_count_line"("tenant_id");
CREATE INDEX "stock_count_line_tenant_id_stock_count_id_idx" ON "stock_count_line"("tenant_id", "stock_count_id");

-- 13. outbox_event
CREATE TABLE "outbox_event" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" "OutboxEventStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMP(3),

    CONSTRAINT "outbox_event_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "outbox_event_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "outbox_event_tenant_id_idx" ON "outbox_event"("tenant_id");
CREATE INDEX "outbox_event_status_created_at_idx" ON "outbox_event"("status", "created_at");

-- Grants & RLS (enable + force) for all 13 tables
DO $$
DECLARE
  tbl TEXT;
  tbls TEXT[] := ARRAY[
    'ingredient',
    'ingredient_unit',
    'ingredient_outlet',
    'supplier',
    'purchase',
    'purchase_line',
    'stock_movement',
    'stock_balance',
    'recipe',
    'recipe_line',
    'stock_count',
    'stock_count_line',
    'outbox_event'
  ];
BEGIN
  FOREACH tbl IN ARRAY tbls LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE %I TO app_user;', tbl);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY;', tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid);',
      tbl
    );
  END LOOP;
END $$;
