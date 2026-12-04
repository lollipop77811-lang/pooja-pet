-- CreateEnum
CREATE TYPE "PrinterRole" AS ENUM ('RECEIPT', 'KOT');
CREATE TYPE "PrinterConnection" AS ENUM ('LAN', 'AGENT_USB', 'BROWSER');
CREATE TYPE "PrintJobKind" AS ENUM ('RECEIPT', 'KOT', 'TEST');
CREATE TYPE "PrintJobStatus" AS ENUM ('QUEUED', 'SENT', 'PRINTED', 'FAILED');

-- CreateTable: printer
CREATE TABLE "printer" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "outlet_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "role" "PrinterRole" NOT NULL DEFAULT 'RECEIPT',
    "connection" "PrinterConnection" NOT NULL DEFAULT 'LAN',
    "host" TEXT,
    "port" INTEGER NOT NULL DEFAULT 9100,
    "paper_width" INTEGER NOT NULL DEFAULT 80,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "printer_pkey" PRIMARY KEY ("id")
);

-- CreateTable: print_device
CREATE TABLE "print_device" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "outlet_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "last_seen_at" TIMESTAMP(3),
    "revoked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "print_device_pkey" PRIMARY KEY ("id")
);

-- CreateTable: print_job
CREATE TABLE "print_job" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "outlet_id" UUID NOT NULL,
    "printer_id" UUID NOT NULL,
    "kind" "PrintJobKind" NOT NULL,
    "payload" TEXT NOT NULL,
    "status" "PrintJobStatus" NOT NULL DEFAULT 'QUEUED',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "sent_at" TIMESTAMP(3),
    "error" TEXT,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "print_job_pkey" PRIMARY KEY ("id")
);

-- CreateIndexes
CREATE UNIQUE INDEX "printer_tenant_id_id_key" ON "printer"("tenant_id", "id");
CREATE INDEX "printer_tenant_id_idx" ON "printer"("tenant_id");
CREATE INDEX "printer_tenant_id_outlet_id_idx" ON "printer"("tenant_id", "outlet_id");

CREATE UNIQUE INDEX "print_device_token_hash_key" ON "print_device"("token_hash");
CREATE UNIQUE INDEX "print_device_tenant_id_id_key" ON "print_device"("tenant_id", "id");
CREATE INDEX "print_device_tenant_id_idx" ON "print_device"("tenant_id");
CREATE INDEX "print_device_tenant_id_outlet_id_idx" ON "print_device"("tenant_id", "outlet_id");

CREATE INDEX "print_job_tenant_id_idx" ON "print_job"("tenant_id");
CREATE INDEX "print_job_tenant_id_outlet_id_status_idx" ON "print_job"("tenant_id", "outlet_id", "status");

-- AddForeignKeys
ALTER TABLE "printer" ADD CONSTRAINT "printer_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "printer" ADD CONSTRAINT "printer_tenant_id_outlet_id_fkey" FOREIGN KEY ("tenant_id", "outlet_id") REFERENCES "outlet"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "print_device" ADD CONSTRAINT "print_device_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "print_device" ADD CONSTRAINT "print_device_tenant_id_outlet_id_fkey" FOREIGN KEY ("tenant_id", "outlet_id") REFERENCES "outlet"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "print_job" ADD CONSTRAINT "print_job_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "print_job" ADD CONSTRAINT "print_job_tenant_id_outlet_id_fkey" FOREIGN KEY ("tenant_id", "outlet_id") REFERENCES "outlet"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "print_job" ADD CONSTRAINT "print_job_tenant_id_printer_id_fkey" FOREIGN KEY ("tenant_id", "printer_id") REFERENCES "printer"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "print_job" ADD CONSTRAINT "print_job_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "app_user"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Grants to app_user
GRANT SELECT, INSERT, UPDATE ON "printer", "print_device", "print_job" TO app_user;

-- Enable and Force Row Level Security
ALTER TABLE "printer" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "printer" FORCE ROW LEVEL SECURITY;
CREATE POLICY printer_tenant_isolation ON "printer"
    USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

ALTER TABLE "print_device" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "print_device" FORCE ROW LEVEL SECURITY;
CREATE POLICY print_device_tenant_isolation ON "print_device"
    USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

ALTER TABLE "print_job" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "print_job" FORCE ROW LEVEL SECURITY;
CREATE POLICY print_job_tenant_isolation ON "print_job"
    USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
    WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
