-- CreateEnum
CREATE TYPE "AttendanceSource" AS ENUM ('POS_PIN', 'MANUAL', 'AUTO_CLOSE');

-- AlterTable: tenant settings
ALTER TABLE "tenant" ADD COLUMN "settings" JSONB NOT NULL DEFAULT '{}';

-- CreateTable: shift
CREATE TABLE "shift" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "outlet_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "start_time" TEXT NOT NULL,
    "end_time" TEXT NOT NULL,
    "break_minutes" INTEGER NOT NULL DEFAULT 0,
    "grace_minutes" INTEGER NOT NULL DEFAULT 10,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shift_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "shift_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "shift_tenant_id_outlet_id_fkey" FOREIGN KEY ("tenant_id", "outlet_id") REFERENCES "outlet"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "shift_tenant_id_id_key" ON "shift"("tenant_id", "id");
CREATE INDEX "shift_tenant_id_idx" ON "shift"("tenant_id");
CREATE INDEX "shift_tenant_id_outlet_id_idx" ON "shift"("tenant_id", "outlet_id");

-- CreateTable: roster
CREATE TABLE "roster" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "outlet_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "shift_id" UUID,
    "weekday" INTEGER,
    "date" TEXT,
    "is_week_off" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "roster_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "roster_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "roster_tenant_id_outlet_id_fkey" FOREIGN KEY ("tenant_id", "outlet_id") REFERENCES "outlet"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "roster_tenant_id_user_id_fkey" FOREIGN KEY ("tenant_id", "user_id") REFERENCES "app_user"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "roster_tenant_id_shift_id_fkey" FOREIGN KEY ("tenant_id", "shift_id") REFERENCES "shift"("tenant_id", "id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "roster_tenant_id_id_key" ON "roster"("tenant_id", "id");
CREATE UNIQUE INDEX "roster_tenant_outlet_user_weekday_key" ON "roster"("tenant_id", "outlet_id", "user_id", "weekday") WHERE "weekday" IS NOT NULL;
CREATE UNIQUE INDEX "roster_tenant_outlet_user_date_key" ON "roster"("tenant_id", "outlet_id", "user_id", "date") WHERE "date" IS NOT NULL;
CREATE INDEX "roster_tenant_id_idx" ON "roster"("tenant_id");
CREATE INDEX "roster_tenant_id_outlet_id_user_id_idx" ON "roster"("tenant_id", "outlet_id", "user_id");

-- CreateTable: attendance
CREATE TABLE "attendance" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "outlet_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "business_date" TEXT NOT NULL,
    "clock_in_at" TIMESTAMP(3) NOT NULL,
    "clock_out_at" TIMESTAMP(3),
    "source" "AttendanceSource" NOT NULL DEFAULT 'POS_PIN',
    "is_late" BOOLEAN NOT NULL DEFAULT false,
    "worked_minutes" INTEGER,
    "corrected_by" UUID,
    "correction_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attendance_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "attendance_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "attendance_tenant_id_outlet_id_fkey" FOREIGN KEY ("tenant_id", "outlet_id") REFERENCES "outlet"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "attendance_tenant_id_user_id_fkey" FOREIGN KEY ("tenant_id", "user_id") REFERENCES "app_user"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "attendance_tenant_id_corrected_by_fkey" FOREIGN KEY ("tenant_id", "corrected_by") REFERENCES "app_user"("tenant_id", "id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "attendance_tenant_id_id_key" ON "attendance"("tenant_id", "id");
CREATE UNIQUE INDEX "attendance_one_open_clockin_key" ON "attendance"("tenant_id", "user_id") WHERE "clock_out_at" IS NULL;
CREATE INDEX "attendance_tenant_id_idx" ON "attendance"("tenant_id");
CREATE INDEX "attendance_tenant_id_outlet_id_business_date_idx" ON "attendance"("tenant_id", "outlet_id", "business_date");
CREATE INDEX "attendance_tenant_id_user_id_business_date_idx" ON "attendance"("tenant_id", "user_id", "business_date");

-- CreateTable: leave_type
CREATE TABLE "leave_type" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "is_paid" BOOLEAN NOT NULL DEFAULT true,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "leave_type_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "leave_type_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "leave_type_tenant_id_id_key" ON "leave_type"("tenant_id", "id");
CREATE UNIQUE INDEX "leave_type_tenant_id_name_key" ON "leave_type"("tenant_id", "name");
CREATE INDEX "leave_type_tenant_id_idx" ON "leave_type"("tenant_id");

-- CreateTable: leave_record
CREATE TABLE "leave_record" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "outlet_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "date" TEXT NOT NULL,
    "leave_type_id" UUID NOT NULL,
    "half_day" BOOLEAN NOT NULL DEFAULT false,
    "note" TEXT,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "leave_record_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "leave_record_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "leave_record_tenant_id_outlet_id_fkey" FOREIGN KEY ("tenant_id", "outlet_id") REFERENCES "outlet"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "leave_record_tenant_id_user_id_fkey" FOREIGN KEY ("tenant_id", "user_id") REFERENCES "app_user"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "leave_record_tenant_id_leave_type_id_fkey" FOREIGN KEY ("tenant_id", "leave_type_id") REFERENCES "leave_type"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "leave_record_tenant_id_created_by_fkey" FOREIGN KEY ("tenant_id", "created_by") REFERENCES "app_user"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "leave_record_tenant_id_id_key" ON "leave_record"("tenant_id", "id");
CREATE UNIQUE INDEX "leave_record_tenant_id_outlet_id_user_id_date_key" ON "leave_record"("tenant_id", "outlet_id", "user_id", "date");
CREATE INDEX "leave_record_tenant_id_idx" ON "leave_record"("tenant_id");
CREATE INDEX "leave_record_tenant_id_outlet_id_date_idx" ON "leave_record"("tenant_id", "outlet_id", "date");

-- CreateTable: holiday
CREATE TABLE "holiday" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenant_id" UUID NOT NULL,
    "outlet_id" UUID,
    "date" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "is_paid" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "holiday_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "holiday_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "holiday_tenant_id_outlet_id_fkey" FOREIGN KEY ("tenant_id", "outlet_id") REFERENCES "outlet"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "holiday_tenant_id_id_key" ON "holiday"("tenant_id", "id");
CREATE INDEX "holiday_tenant_id_idx" ON "holiday"("tenant_id");
CREATE INDEX "holiday_tenant_id_date_idx" ON "holiday"("tenant_id", "date");

-- Grants & RLS (enable + force) for all 6 tables
DO $$
DECLARE
  tbl TEXT;
  tbls TEXT[] := ARRAY[
    'shift',
    'roster',
    'attendance',
    'leave_type',
    'leave_record',
    'holiday'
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
