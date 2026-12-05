-- AlterTable: pos_order
ALTER TABLE "pos_order"
    ADD COLUMN "ready_at" TIMESTAMP(3);

-- AlterTable: kot
ALTER TABLE "kot"
    ADD COLUMN "acknowledged_at" TIMESTAMP(3),
    ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1;
