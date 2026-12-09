-- CreateEnum
CREATE TYPE "SupportTicketCategory" AS ENUM ('BILLING', 'PRINTING', 'MENU', 'ACCOUNT', 'OTHER');

-- AlterTable: support_ticket
ALTER TABLE "support_ticket"
    ADD COLUMN "user_id" UUID,
    ADD COLUMN "outlet_id" UUID,
    ADD COLUMN "message" TEXT NOT NULL DEFAULT '',
    ADD COLUMN "category" "SupportTicketCategory" NOT NULL DEFAULT 'OTHER',
    ADD COLUMN "app" TEXT,
    ADD COLUMN "app_version" TEXT,
    ADD COLUMN "current_page" TEXT,
    ADD COLUMN "screenshot" TEXT,
    ADD COLUMN "helpdesk_ticket_id" TEXT,
    ADD COLUMN "provider_error" TEXT,
    ADD COLUMN "context" JSONB NOT NULL DEFAULT '{}';
