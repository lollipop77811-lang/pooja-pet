-- CreateEnum
CREATE TYPE "ActivationEventType" AS ENUM ('SIGNUP', 'WIZARD_FINISHED', 'FIRST_BILL', 'FIRST_DAY_CLOSED');

-- CreateTable
CREATE TABLE "activation_event" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "event_type" "ActivationEventType" NOT NULL,
    "occurred_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "metadata" JSONB NOT NULL DEFAULT '{}',

    CONSTRAINT "activation_event_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "activation_event_tenant_id_idx" ON "activation_event"("tenant_id");

-- CreateIndex
CREATE INDEX "activation_event_event_type_idx" ON "activation_event"("event_type");

-- CreateIndex
CREATE UNIQUE INDEX "activation_event_tenant_id_event_type_key" ON "activation_event"("tenant_id", "event_type");

-- AddForeignKey
ALTER TABLE "activation_event" ADD CONSTRAINT "activation_event_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- RLS
ALTER TABLE "activation_event" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "activation_event" FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation_activation_event ON "activation_event"
  USING ("tenant_id" = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
  WITH CHECK ("tenant_id" = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);
