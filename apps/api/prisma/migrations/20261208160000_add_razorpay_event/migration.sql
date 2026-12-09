-- AlterTable: tenant pending downgrade & cancel flags
ALTER TABLE "tenant"
    ADD COLUMN "pending_plan_id" UUID,
    ADD COLUMN "pending_outlets" INTEGER,
    ADD COLUMN "cancel_at_period_end" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable: razorpay_event
CREATE TABLE "razorpay_event" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "event_id" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "subscription_id" TEXT,
    "payload" JSONB NOT NULL,
    "processed_at" TIMESTAMP(3),
    "error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "razorpay_event_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "razorpay_event_event_id_key" ON "razorpay_event"("event_id");
CREATE INDEX "razorpay_event_subscription_id_idx" ON "razorpay_event"("subscription_id");
