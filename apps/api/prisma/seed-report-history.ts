import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { OrderType, PaymentMethod } from '@prisma/client';
import * as argon2 from 'argon2';
import { randomInt, randomUUID } from 'crypto';
import { AppModule } from '../src/app.module.js';
import type { AuthenticatedUser } from '../src/auth/decorators/current-user.decorator.js';
import { SYSTEM_ROLE_PERMISSIONS } from '../src/auth/rbac.constants.js';
import { InvoicesService } from '../src/invoices/invoices.service.js';
import { OrdersService } from '../src/orders/orders.service.js';
import { PrismaMigrateService } from '../src/prisma/prisma-migrate.service.js';

if (process.env.NODE_ENV === 'production') {
  console.error('❌ Refusing to run seed-report-history in production (NODE_ENV=production).');
  process.exit(1);
}

const IST_OFFSET_MS = 330 * 60_000;

function istDateDaysAgo(daysAgo: number): string {
  const nowIst = Date.now() + IST_OFFSET_MS;
  const target = new Date(nowIst - daysAgo * 86_400_000);
  return target.toISOString().slice(0, 10);
}

function randomPeakTimestampUtc(businessDate: string): Date {
  const [y, m, d] = businessDate.split('-').map(Number);
  // 45% lunch (12:00-15:00 IST), 45% dinner (19:00-23:00 IST), 10% off-peak
  const roll = Math.random();
  let istHour: number;
  if (roll < 0.45) {
    istHour = randomInt(12, 15);
  } else if (roll < 0.9) {
    istHour = randomInt(19, 23);
  } else {
    istHour = randomInt(15, 19);
  }
  const istMinute = randomInt(0, 60);
  const utcMs = Date.UTC(y, m - 1, d, istHour, istMinute, randomInt(0, 60)) - IST_OFFSET_MS;
  return new Date(utcMs);
}

async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });

  try {
    const ownerPrisma = app.get(PrismaMigrateService);
    const ordersService = app.get(OrdersService);
    const invoicesService = app.get(InvoicesService);

    const tenants = await ownerPrisma.tenant.findMany({
      take: 2,
      orderBy: { createdAt: 'asc' },
      include: {
        outlets: { where: { archivedAt: null }, take: 1 },
        users: {
          where: { archivedAt: null },
          include: { role: true },
          take: 5,
        },
        variants: {
          where: { archivedAt: null },
          take: 10,
        },
        salesChannels: {
          where: { archivedAt: null },
        },
      },
    });

    if (tenants.length === 0) {
      console.log('No tenants found to seed report history.');
      return;
    }

    const daysArg = Number.parseInt(
      process.argv.find((a) => a.startsWith('--days='))?.split('=')[1] ?? '90',
      10,
    );
    const days = Number.isFinite(daysArg) && daysArg > 0 ? daysArg : 90;

    for (const tenant of tenants) {
      const outlet = tenant.outlets[0];
      if (!outlet || tenant.variants.length === 0) {
        console.log(`Skipping tenant ${tenant.name}: missing outlet or menu variants.`);
        continue;
      }

      const ownerUser =
        tenant.users.find((u) => u.role.name === 'Owner') ?? tenant.users[0];
      if (!ownerUser) {
        console.log(`Skipping tenant ${tenant.name}: missing active user.`);
        continue;
      }

      const authUser: AuthenticatedUser = {
        userId: ownerUser.id,
        tenantId: tenant.id,
        role: ownerUser.role.name,
        permissions: SYSTEM_ROLE_PERMISSIONS.Owner ?? [],
      };

      // Ensure manager approval PIN exists for discounts/voids/credit-notes
      const approvalPin = '9999';
      await ownerPrisma.appUser.update({
        where: { id: ownerUser.id },
        data: { pinHash: await argon2.hash(approvalPin) },
      });

      const availableChannels = new Set(tenant.salesChannels.map((c) => c.code));
      const orderTypes: Array<{ orderType: OrderType; channelCode: string }> = [];
      if (outlet.businessType !== 'CLOUD_KITCHEN' && availableChannels.has('DINE_IN')) {
        orderTypes.push({ orderType: OrderType.DINE_IN, channelCode: 'DINE_IN' });
      }
      if (availableChannels.has('TAKEAWAY')) {
        orderTypes.push({ orderType: OrderType.TAKEAWAY, channelCode: 'TAKEAWAY' });
      }
      if (availableChannels.has('ONLINE')) {
        orderTypes.push({ orderType: OrderType.DELIVERY, channelCode: 'ONLINE' });
      }
      if (orderTypes.length === 0) {
        const fallbackCode = tenant.salesChannels[0]?.code ?? 'TAKEAWAY';
        orderTypes.push({ orderType: OrderType.TAKEAWAY, channelCode: fallbackCode });
      }

      const paymentMethods: PaymentMethod[] = [
        PaymentMethod.UPI,
        PaymentMethod.CASH,
        PaymentMethod.CARD,
      ];

      let totalBills = 0;
      console.log(`Seeding ${days} days of history for "${tenant.name}" (${outlet.name})...`);

      for (let d = days - 1; d >= 0; d -= 1) {
        const businessDate = istDateDaysAgo(d);
        const billsToday = randomInt(100, 301);

        for (let b = 0; b < billsToday; b += 1) {
          const pickedType = orderTypes[b % orderTypes.length];
          const itemCount = randomInt(1, 4);
          const items = Array.from({ length: itemCount }, () => {
            const v = tenant.variants[randomInt(0, tenant.variants.length)];
            return {
              clientId: randomUUID(),
              variantId: v.id,
              qty: randomInt(1, 3),
            };
          });

          const order = await ordersService.create(
            authUser,
            {
              clientId: randomUUID(),
              outletId: outlet.id,
              orderType: pickedType.orderType,
              channelCode: pickedType.channelCode,
              ...(pickedType.channelCode === 'ONLINE'
                ? { aggregator: 'ZOMATO', aggregatorOrderRef: `ZOM-${businessDate}-${b}` }
                : {}),
              items,
            },
            '127.0.0.1',
          );

          let currentVersion = order.version;

          // ~10% discounts
          if (b % 10 === 0) {
            const approval = await ownerPrisma.approval.create({
              data: {
                tenantId: tenant.id,
                outletId: outlet.id,
                action: 'DISCOUNT',
                orderId: order.id,
                approvedBy: ownerUser.id,
                requestedBy: ownerUser.id,
                expiresAt: new Date(Date.now() + 60_000),
              },
            });
            const discounted = await ordersService.applyDiscount(
              authUser,
              order.id,
              {
                version: currentVersion,
                orderDiscount: { type: 'PERCENT', value: 10 },
                reason: 'Happy hour 10%',
                approvalId: approval.id,
              },
              '127.0.0.1',
            );
            currentVersion = discounted.version;
          }

          // ~3% voids (when order has >= 2 items)
          if (b % 33 === 0 && order.items.length >= 2) {
            const approval = await ownerPrisma.approval.create({
              data: {
                tenantId: tenant.id,
                outletId: outlet.id,
                action: 'VOID_ITEM',
                orderId: order.id,
                approvedBy: ownerUser.id,
                requestedBy: ownerUser.id,
                expiresAt: new Date(Date.now() + 60_000),
              },
            });
            const voided = await ordersService.voidItem(
              authUser,
              order.id,
              order.items[0].id,
              {
                version: currentVersion,
                reason: 'Guest changed mind',
                approvalId: approval.id,
              },
              '127.0.0.1',
            );
            currentVersion = voided.version;
          }

          const refreshed = await ordersService.findOne(authUser, order.id);
          const grandTotalPaise = (refreshed.totals as { grandTotalPaise: number }).grandTotalPaise;
          const method = paymentMethods[b % paymentMethods.length];

          const settled = await ordersService.settle(
            authUser,
            order.id,
            {
              version: currentVersion,
              payments: [
                {
                  clientId: randomUUID(),
                  method,
                  amountPaise: grandTotalPaise,
                  ...(method === PaymentMethod.CASH ? { tenderedPaise: grandTotalPaise } : {}),
                },
              ],
            },
            '127.0.0.1',
          );

          // ~2% credit notes
          if (b % 50 === 0 && settled.invoice && settled.items.some((i) => i.status === 'ACTIVE')) {
            const activeItem = settled.items.find((i) => i.status === 'ACTIVE');
            if (activeItem) {
              const approval = await ownerPrisma.approval.create({
                data: {
                  tenantId: tenant.id,
                  outletId: outlet.id,
                  action: 'REFUND',
                  orderId: order.id,
                  approvedBy: ownerUser.id,
                  requestedBy: ownerUser.id,
                  expiresAt: new Date(Date.now() + 60_000),
                },
              });
              const cnResult = await invoicesService.createCreditNote(
                authUser,
                settled.invoice.id,
                {
                  lines: [{ orderItemId: activeItem.id, qty: 1 }],
                  refundMethod: method,
                  reason: 'Quality adjustment',
                  approvalId: approval.id,
                },
                '127.0.0.1',
              );
              await ownerPrisma.creditNote.update({
                where: { id: cnResult.id },
                data: { businessDate, createdAt: randomPeakTimestampUtc(businessDate) },
              });
            }
          }

          // Re-stamp historical businessDate and peak timestamp on order, items, invoice, payment
          const peakTs = randomPeakTimestampUtc(businessDate);
          await Promise.all([
            ownerPrisma.posOrder.update({
              where: { id: order.id },
              data: { businessDate, createdAt: peakTs, closedAt: peakTs },
            }),
            ownerPrisma.orderItem.updateMany({
              where: { orderId: order.id, tenantId: tenant.id },
              data: { businessDate, createdAt: peakTs },
            }),
            ownerPrisma.payment.updateMany({
              where: { orderId: order.id, tenantId: tenant.id },
              data: { businessDate, createdAt: peakTs },
            }),
            settled.invoice
              ? ownerPrisma.invoice.update({
                  where: { id: settled.invoice.id },
                  data: { businessDate, issuedAt: peakTs, createdAt: peakTs },
                })
              : Promise.resolve(),
          ]);

          totalBills += 1;
        }
      }

      console.log(`✅ Seeded ${totalBills} bills across ${days} days for "${tenant.name}".`);
    }

    await ownerPrisma.$executeRaw`ANALYZE pos_order, order_item, invoice, payment, credit_note;`;
  } finally {
    await app.close();
  }
}

void main();
