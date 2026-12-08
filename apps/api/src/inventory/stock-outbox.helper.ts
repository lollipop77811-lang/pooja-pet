import { OutboxEventStatus, type Prisma } from '@prisma/client';

export const INVENTORY_OUTBOX_EVENT_TYPES = {
  INVOICE_ISSUED: 'INVOICE_ISSUED',
  CREDIT_NOTE_ISSUED: 'CREDIT_NOTE_ISSUED',
} as const;

export type InventoryOutboxEventType =
  (typeof INVENTORY_OUTBOX_EVENT_TYPES)[keyof typeof INVENTORY_OUTBOX_EVENT_TYPES];

/**
 * Enqueues an inventory outbox event inside an existing billing transaction.
 * Billing never waits on or fails because of background stock processing.
 */
export async function enqueueInventoryOutboxEvent(
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    type: InventoryOutboxEventType;
    payload: Prisma.InputJsonValue;
  },
): Promise<void> {
  await tx.outboxEvent.create({
    data: {
      tenantId: params.tenantId,
      type: params.type,
      payload: params.payload,
      status: OutboxEventStatus.PENDING,
    },
  });
}
