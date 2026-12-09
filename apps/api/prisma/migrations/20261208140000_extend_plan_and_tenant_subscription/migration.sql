-- CreateEnum
CREATE TYPE "BillingPeriod" AS ENUM ('MONTHLY', 'YEARLY');

-- AlterEnum
ALTER TYPE "TenantStatus" ADD VALUE IF NOT EXISTS 'TRIALING';
ALTER TYPE "TenantStatus" ADD VALUE IF NOT EXISTS 'PAST_DUE';
ALTER TYPE "TenantStatus" ADD VALUE IF NOT EXISTS 'CANCELLED';

-- AlterTable: plan
ALTER TABLE "plan"
    ADD COLUMN "price_per_outlet_paise" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "billing_period" "BillingPeriod" NOT NULL DEFAULT 'MONTHLY',
    ADD COLUMN "max_users_per_outlet" INTEGER NOT NULL DEFAULT 20,
    ADD COLUMN "is_public" BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN "razorpay_plan_id" TEXT,
    ADD COLUMN "sort_order" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "archived_at" TIMESTAMP(3),
    ALTER COLUMN "max_users" SET DEFAULT 20,
    ALTER COLUMN "price_monthly_paise" SET DEFAULT 0,
    ALTER COLUMN "modules" SET DEFAULT '["inventory","kds","payroll","multiOutlet","reports","orders"]'::jsonb;

-- AlterTable: tenant
ALTER TABLE "tenant"
    ADD COLUMN "current_period_end" TIMESTAMP(3),
    ADD COLUMN "grace_ends_at" TIMESTAMP(3),
    ADD COLUMN "outlets_purchased" INTEGER,
    ADD COLUMN "razorpay_customer_id" TEXT,
    ADD COLUMN "razorpay_subscription_id" TEXT;
