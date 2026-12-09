import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ActivationEventType,
  ApprovalAction,
  type CashMovement,
  CashMovementType,
  type DaySession,
  PaymentMethod,
  PrintJobKind,
  PrintJobStatus,
  PrinterConnection,
  PrinterRole,
  type Prisma,
} from '@prisma/client';
import {
  buildDayCloseDocument,
  toEscPos,
  toHtml,
} from '@restaurant-saas/receipt';
import { ApprovalsService } from '../approvals/approvals.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthenticatedUser } from '../auth/decorators/current-user.decorator.js';
import { computeBusinessDate } from '../orders/orders.service.js';
import { DEFAULT_OUTLET_SETTINGS } from '../outlets/dto/outlet.dto.js';
import { PrintingService } from '../printing/printing.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  CloseDaySessionDto,
  CreateCashMovementDto,
  ListDaySessionsQueryDto,
  OpenDaySessionDto,
  ReopenDaySessionDto,
} from './dto/day-close.dto.js';

const IST_OFFSET_MS = 330 * 60_000;

export function businessDayWindowUtc(
  businessDate: string,
  businessDayStartHour: number,
): { startUtc: Date; endUtc: Date } {
  const [y, m, d] = businessDate.split('-').map(Number);
  const startMs = Date.UTC(y, m - 1, d, businessDayStartHour, 0, 0) - IST_OFFSET_MS;
  const endMs = startMs + 24 * 3_600_000;
  return { startUtc: new Date(startMs), endUtc: new Date(endMs) };
}

export function nextBusinessDate(businessDate: string): string {
  const [y, m, d] = businessDate.split('-').map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + 1, 0, 0, 0));
  return next.toISOString().slice(0, 10);
}

interface ParsedDayCloseOutletSettings {
  businessDayStartHour: number;
  requireDayOpen: boolean;
  payOutApprovalThresholdPaise: number;
  cashDifferenceThresholdPaise: number;
}

export interface DayCloseSummarySnapshot {
  businessDate: string;
  outletId: string;
  generatedAt: string;
  billsCount: number;
  grossPaise: number;
  discountsPaise: number;
  netPaise: number;
  taxPaise: number;
  serviceChargePaise: number;
  roundOffPaise: number;
  grandTotalPaise: number;
  paymentMethodTotals: Record<PaymentMethod, number>;
  cancellationsCount: number;
  creditNotesCount: number;
  creditNotesPaise: number;
  voidsCount: number;
  voidsPaise: number;
  firstInvoiceNumber: string | null;
  lastInvoiceNumber: string | null;
}

export interface CurrentDaySessionResponse {
  businessDate: string;
  outletId: string;
  status: 'NOT_OPENED' | 'OPEN' | 'CLOSED';
  session: (DaySession & { cashMovements?: CashMovement[] }) | null;
  openingCashPaise: number;
  cashSalesPaise: number;
  cashRefundsPaise: number;
  payInsPaise: number;
  payOutsPaise: number;
  expectedCashPaise: number;
  requireDayOpen: boolean;
  payOutApprovalThresholdPaise: number;
  cashDifferenceThresholdPaise: number;
}

export interface PrintDayCloseResult {
  mode: 'AGENT' | 'BROWSER';
  html: string;
  jobId: string | null;
}

@Injectable()
export class DayCloseService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly approvalsService: ApprovalsService,
    private readonly printingService: PrintingService,
  ) {}

  async openDay(
    user: AuthenticatedUser,
    dto: OpenDaySessionDto,
    ip: string,
  ): Promise<DaySession> {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const outlet = await this.assertOutletAccess(tx, user, dto.outletId);
      const settings = this.parseSettings(outlet.settings);
      const businessDate = computeBusinessDate(new Date(), settings.businessDayStartHour);

      const existing = await tx.daySession.findUnique({
        where: {
          outletId_businessDate: { outletId: outlet.id, businessDate },
        },
      });
      if (existing) {
        throw new ConflictException(
          `Day session already exists for ${businessDate} (status: ${existing.status})`,
        );
      }

      const session = await tx.daySession.create({
        data: {
          tenantId: user.tenantId,
          outletId: outlet.id,
          businessDate,
          status: 'OPEN',
          openedBy: user.userId,
          openingCashPaise: dto.openingCashPaise,
        },
      });

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'DAY_SESSION_OPENED',
        entityType: 'day_session',
        entityId: session.id,
        metadata: {
          outletId: outlet.id,
          businessDate,
          openingCashPaise: dto.openingCashPaise,
        },
        ip,
        tx,
      });

      return session;
    });
  }

  async getCurrent(
    user: AuthenticatedUser,
    outletId: string,
  ): Promise<CurrentDaySessionResponse> {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const outlet = await this.assertOutletAccess(tx, user, outletId);
      const settings = this.parseSettings(outlet.settings);
      const businessDate = computeBusinessDate(new Date(), settings.businessDayStartHour);

      const session = await tx.daySession.findUnique({
        where: {
          outletId_businessDate: { outletId: outlet.id, businessDate },
        },
        include: {
          cashMovements: { orderBy: { createdAt: 'asc' } },
        },
      });

      const cashFigures = await this.computeCashFiguresInTx(
        tx,
        user.tenantId,
        outlet.id,
        businessDate,
        settings.businessDayStartHour,
        session?.id ?? null,
        session?.openingCashPaise ?? 0,
      );

      return {
        businessDate,
        outletId: outlet.id,
        status: session ? session.status : 'NOT_OPENED',
        session,
        ...cashFigures,
        requireDayOpen: settings.requireDayOpen,
        payOutApprovalThresholdPaise: settings.payOutApprovalThresholdPaise,
        cashDifferenceThresholdPaise: settings.cashDifferenceThresholdPaise,
      };
    });
  }

  async recordCashMovement(
    user: AuthenticatedUser,
    sessionId: string,
    dto: CreateCashMovementDto,
    ip: string,
  ): Promise<CashMovement> {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const existingByClientId = await tx.cashMovement.findUnique({
        where: {
          tenantId_clientId: { tenantId: user.tenantId, clientId: dto.clientId },
        },
      });
      if (existingByClientId) {
        return existingByClientId;
      }

      const session = await tx.daySession.findFirst({
        where: { id: sessionId, tenantId: user.tenantId },
      });
      if (!session) {
        throw new NotFoundException('Day session not found');
      }

      const outlet = await this.assertOutletAccess(tx, user, session.outletId);
      if (session.status === 'CLOSED') {
        throw new ConflictException(
          `Business day ${session.businessDate} is closed; cash movements are not allowed`,
        );
      }

      const settings = this.parseSettings(outlet.settings);
      if (
        dto.type === CashMovementType.PAY_OUT &&
        dto.amountPaise > settings.payOutApprovalThresholdPaise
      ) {
        if (!dto.approvalId) {
          throw new ForbiddenException(
            `Pay-outs above ${settings.payOutApprovalThresholdPaise} paise require manager approval`,
          );
        }
        await this.approvalsService.consumeApproval(tx, {
          tenantId: user.tenantId,
          outletId: outlet.id,
          action: ApprovalAction.PAY_OUT,
          approvalId: dto.approvalId,
        });
      }

      const movement = await tx.cashMovement.create({
        data: {
          tenantId: user.tenantId,
          outletId: outlet.id,
          daySessionId: session.id,
          type: dto.type,
          amountPaise: dto.amountPaise,
          reason: dto.reason.trim(),
          approvalId: dto.approvalId ?? null,
          createdBy: user.userId,
          clientId: dto.clientId,
        },
      });

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'CASH_MOVEMENT_RECORDED',
        entityType: 'cash_movement',
        entityId: movement.id,
        metadata: {
          outletId: outlet.id,
          daySessionId: session.id,
          businessDate: session.businessDate,
          type: dto.type,
          amountPaise: dto.amountPaise,
          reason: movement.reason,
          approvalId: dto.approvalId ?? null,
        },
        ip,
        tx,
      });

      return movement;
    });
  }

  async closeDay(
    user: AuthenticatedUser,
    sessionId: string,
    dto: CloseDaySessionDto,
    ip: string,
  ): Promise<DaySession> {
    if (user.role !== 'Owner' && user.role !== 'Manager') {
      throw new ForbiddenException('Only a Manager or Owner can close a business day');
    }

    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const session = await tx.daySession.findFirst({
        where: { id: sessionId, tenantId: user.tenantId },
      });
      if (!session) {
        throw new NotFoundException('Day session not found');
      }

      const outlet = await this.assertOutletAccess(tx, user, session.outletId);
      if (session.status === 'CLOSED') {
        throw new ConflictException(`Business day ${session.businessDate} is already closed`);
      }

      const settings = this.parseSettings(outlet.settings);

      const unpaidOrders = await tx.posOrder.findMany({
        where: {
          tenantId: user.tenantId,
          outletId: outlet.id,
          businessDate: session.businessDate,
          status: { in: ['OPEN', 'HELD', 'BILLED'] },
        },
        select: { id: true, orderNumber: true, status: true },
      });

      if (unpaidOrders.length > 0) {
        if (!dto.carryForward) {
          throw new ConflictException(
            `Cannot close business day with ${unpaidOrders.length} open or unpaid order(s); settle, cancel, or pass carryForward: true`,
          );
        }

        const nextDate = nextBusinessDate(session.businessDate);
        const orderIds = unpaidOrders.map((o) => o.id);
        await tx.posOrder.updateMany({
          where: {
            id: { in: orderIds },
            tenantId: user.tenantId,
          },
          data: { businessDate: nextDate },
        });
        await tx.orderItem.updateMany({
          where: {
            orderId: { in: orderIds },
            tenantId: user.tenantId,
          },
          data: { businessDate: nextDate },
        });

        await this.auditService.record({
          tenantId: user.tenantId,
          userId: user.userId,
          action: 'DAY_CLOSE_CARRY_FORWARD',
          entityType: 'day_session',
          entityId: session.id,
          metadata: {
            outletId: outlet.id,
            fromBusinessDate: session.businessDate,
            toBusinessDate: nextDate,
            carriedForwardOrderIds: unpaidOrders.map((o) => o.id),
            count: unpaidOrders.length,
          },
          ip,
          tx,
        });
      }

      const cashFigures = await this.computeCashFiguresInTx(
        tx,
        user.tenantId,
        outlet.id,
        session.businessDate,
        settings.businessDayStartHour,
        session.id,
        session.openingCashPaise,
      );

      const differencePaise = dto.countedCashPaise - cashFigures.expectedCashPaise;
      if (
        Math.abs(differencePaise) > settings.cashDifferenceThresholdPaise &&
        !dto.differenceReason?.trim()
      ) {
        throw new BadRequestException(
          `Cash difference (${differencePaise} paise) exceeds threshold (${settings.cashDifferenceThresholdPaise} paise); differenceReason is required`,
        );
      }

      const summary = await this.buildDayCloseSummaryInTx(
        tx,
        user.tenantId,
        outlet.id,
        session.businessDate,
        settings.businessDayStartHour,
      );

      const closed = await tx.daySession.update({
        where: { id: session.id },
        data: {
          status: 'CLOSED',
          closedBy: user.userId,
          closedAt: new Date(),
          countedCashPaise: dto.countedCashPaise,
          ...(dto.denominations
            ? { denominations: dto.denominations as Prisma.InputJsonValue }
            : {}),
          expectedCashPaise: cashFigures.expectedCashPaise,
          differencePaise,
          differenceReason: dto.differenceReason?.trim() || null,
          summary: summary as unknown as Prisma.InputJsonValue,
        },
      });

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'DAY_SESSION_CLOSED',
        entityType: 'day_session',
        entityId: closed.id,
        metadata: {
          outletId: outlet.id,
          businessDate: session.businessDate,
          expectedCashPaise: cashFigures.expectedCashPaise,
          countedCashPaise: dto.countedCashPaise,
          differencePaise,
          differenceReason: closed.differenceReason,
        },
        ip,
        tx,
      });

      await this.auditService.recordActivationEvent(
        user.tenantId,
        ActivationEventType.FIRST_DAY_CLOSED,
        { sessionId: closed.id, outletId: outlet.id, businessDate: session.businessDate },
        tx,
      );

      return closed;
    });
  }

  async reopenDay(
    user: AuthenticatedUser,
    sessionId: string,
    dto: ReopenDaySessionDto,
    ip: string,
  ): Promise<DaySession> {
    if (user.role !== 'Owner') {
      throw new ForbiddenException('Only an Owner can reopen a closed business day');
    }

    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const session = await tx.daySession.findFirst({
        where: { id: sessionId, tenantId: user.tenantId },
      });
      if (!session) {
        throw new NotFoundException('Day session not found');
      }
      await this.assertOutletAccess(tx, user, session.outletId);

      if (session.status !== 'CLOSED') {
        throw new ConflictException(`Day session for ${session.businessDate} is already OPEN`);
      }

      const reopened = await tx.daySession.update({
        where: { id: session.id },
        data: {
          status: 'OPEN',
          reopenedBy: user.userId,
          reopenedAt: new Date(),
          reopenReason: dto.reason.trim(),
        },
      });

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'DAY_SESSION_REOPENED',
        entityType: 'day_session',
        entityId: reopened.id,
        metadata: {
          outletId: session.outletId,
          businessDate: session.businessDate,
          reason: reopened.reopenReason,
        },
        ip,
        tx,
      });

      return reopened;
    });
  }

  async listHistory(
    user: AuthenticatedUser,
    query: ListDaySessionsQueryDto,
  ): Promise<DaySession[]> {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      await this.assertOutletAccess(tx, user, query.outletId);

      return tx.daySession.findMany({
        where: {
          tenantId: user.tenantId,
          outletId: query.outletId,
          ...(query.from || query.to
            ? {
                businessDate: {
                  ...(query.from ? { gte: query.from } : {}),
                  ...(query.to ? { lte: query.to } : {}),
                },
              }
            : {}),
        },
        orderBy: { businessDate: 'desc' },
      });
    });
  }

  private async computeCashFiguresInTx(
    tx: Prisma.TransactionClient,
    tenantId: string,
    outletId: string,
    businessDate: string,
    businessDayStartHour: number,
    daySessionId: string | null,
    openingCashPaise: number,
  ): Promise<{
    openingCashPaise: number;
    cashSalesPaise: number;
    cashRefundsPaise: number;
    payInsPaise: number;
    payOutsPaise: number;
    expectedCashPaise: number;
  }> {
    const { startUtc, endUtc } = businessDayWindowUtc(businessDate, businessDayStartHour);

    const [cashPayments, cashCreditNotes, movements] = await Promise.all([
      tx.payment.findMany({
        where: {
          tenantId,
          method: PaymentMethod.CASH,
          status: 'COMPLETED',
          order: { outletId, businessDate },
        },
        select: { amountPaise: true },
      }),
      tx.creditNote.findMany({
        where: {
          tenantId,
          outletId,
          refundMethod: PaymentMethod.CASH,
          createdAt: { gte: startUtc, lt: endUtc },
        },
        select: { totals: true },
      }),
      daySessionId
        ? tx.cashMovement.findMany({
            where: { tenantId, daySessionId },
            select: { type: true, amountPaise: true },
          })
        : Promise.resolve([]),
    ]);

    const cashSalesPaise = cashPayments.reduce((sum, p) => sum + p.amountPaise, 0);
    const cashRefundsPaise = cashCreditNotes.reduce(
      (sum, cn) => sum + this.extractPaise(cn.totals, 'grandTotalPaise'),
      0,
    );
    const payInsPaise = movements
      .filter((m) => m.type === CashMovementType.PAY_IN)
      .reduce((sum, m) => sum + m.amountPaise, 0);
    const payOutsPaise = movements
      .filter((m) => m.type === CashMovementType.PAY_OUT)
      .reduce((sum, m) => sum + m.amountPaise, 0);

    const expectedCashPaise =
      openingCashPaise + cashSalesPaise - cashRefundsPaise + payInsPaise - payOutsPaise;

    return {
      openingCashPaise,
      cashSalesPaise,
      cashRefundsPaise,
      payInsPaise,
      payOutsPaise,
      expectedCashPaise,
    };
  }

  private async buildDayCloseSummaryInTx(
    tx: Prisma.TransactionClient,
    tenantId: string,
    outletId: string,
    businessDate: string,
    businessDayStartHour: number,
  ): Promise<DayCloseSummarySnapshot> {
    const { startUtc, endUtc } = businessDayWindowUtc(businessDate, businessDayStartHour);

    const [invoices, creditNotes, payments, voidedItems] = await Promise.all([
      tx.invoice.findMany({
        where: {
          tenantId,
          outletId,
          issuedAt: { gte: startUtc, lt: endUtc },
        },
        orderBy: [{ issuedAt: 'asc' }, { sequenceNo: 'asc' }],
        select: {
          invoiceNumber: true,
          status: true,
          totals: true,
        },
      }),
      tx.creditNote.findMany({
        where: {
          tenantId,
          outletId,
          createdAt: { gte: startUtc, lt: endUtc },
        },
        select: { totals: true },
      }),
      tx.payment.findMany({
        where: {
          tenantId,
          status: 'COMPLETED',
          order: { outletId, businessDate },
        },
        select: { method: true, amountPaise: true },
      }),
      tx.orderItem.findMany({
        where: {
          tenantId,
          status: 'VOIDED',
          order: { outletId, businessDate },
        },
        select: { unitPricePaise: true, qty: true },
      }),
    ]);

    let grossPaise = 0;
    let discountsPaise = 0;
    let netPaise = 0;
    let taxPaise = 0;
    let serviceChargePaise = 0;
    let roundOffPaise = 0;
    let grandTotalPaise = 0;
    let cancellationsCount = 0;

    for (const inv of invoices) {
      grossPaise += this.extractPaise(inv.totals, 'grossPaise');
      discountsPaise += this.extractPaise(inv.totals, 'discountPaise');
      netPaise += this.extractPaise(inv.totals, 'taxablePaise');
      taxPaise +=
        this.extractPaise(inv.totals, 'cgstPaise') +
        this.extractPaise(inv.totals, 'sgstPaise') +
        this.extractPaise(inv.totals, 'serviceChargeTaxPaise');
      serviceChargePaise += this.extractPaise(inv.totals, 'serviceChargePaise');
      roundOffPaise += this.extractPaise(inv.totals, 'roundOffPaise');
      grandTotalPaise += this.extractPaise(inv.totals, 'grandTotalPaise');
      if (inv.status === 'CANCELLED') {
        cancellationsCount += 1;
      }
    }

    let creditNotesPaise = 0;
    for (const cn of creditNotes) {
      const cnGrand = this.extractPaise(cn.totals, 'grandTotalPaise');
      const cnNet = this.extractPaise(cn.totals, 'taxablePaise');
      const cnTax =
        this.extractPaise(cn.totals, 'cgstPaise') +
        this.extractPaise(cn.totals, 'sgstPaise') +
        this.extractPaise(cn.totals, 'serviceChargeTaxPaise');
      creditNotesPaise += cnGrand;
      netPaise -= cnNet;
      taxPaise -= cnTax;
      grandTotalPaise -= cnGrand;
    }

    const paymentMethodTotals: Record<PaymentMethod, number> = {
      CASH: 0,
      UPI: 0,
      CARD: 0,
      OTHER: 0,
    };
    for (const p of payments) {
      paymentMethodTotals[p.method] += p.amountPaise;
    }

    const voidsCount = voidedItems.length;
    const voidsPaise = voidedItems.reduce((sum, v) => sum + v.unitPricePaise * v.qty, 0);

    return {
      businessDate,
      outletId,
      generatedAt: new Date().toISOString(),
      billsCount: invoices.length,
      grossPaise,
      discountsPaise,
      netPaise,
      taxPaise,
      serviceChargePaise,
      roundOffPaise,
      grandTotalPaise,
      paymentMethodTotals,
      cancellationsCount,
      creditNotesCount: creditNotes.length,
      creditNotesPaise,
      voidsCount,
      voidsPaise,
      firstInvoiceNumber: invoices[0]?.invoiceNumber ?? null,
      lastInvoiceNumber: invoices[invoices.length - 1]?.invoiceNumber ?? null,
    };
  }

  private extractPaise(totals: Prisma.JsonValue, field: string): number {
    if (totals && typeof totals === 'object' && !Array.isArray(totals)) {
      const val = (totals as Record<string, unknown>)[field];
      if (typeof val === 'number' && Number.isSafeInteger(val)) {
        return val;
      }
    }
    return 0;
  }

  async printDayClose(
    user: AuthenticatedUser,
    sessionId: string,
  ): Promise<PrintDayCloseResult> {
    const prepared = await this.prisma.withTenant(user.tenantId, async (tx) => {
      const session = await tx.daySession.findFirst({
        where: { id: sessionId, tenantId: user.tenantId },
      });
      if (!session) {
        throw new NotFoundException('Day session not found');
      }
      await this.assertOutletAccess(tx, user, session.outletId);

      if (session.status !== 'CLOSED' || !session.summary) {
        throw new ConflictException('Day session must be closed before printing Z-report');
      }

      const outlet = await tx.outlet.findUniqueOrThrow({
        where: { id: session.outletId },
        select: { id: true, name: true, code: true, settings: true },
      });
      const settings = this.parseSettings(outlet.settings);

      const userIds = [session.openedBy, session.closedBy].filter(
        (id): id is string => typeof id === 'string',
      );
      const users = await tx.appUser.findMany({
        where: { tenantId: user.tenantId, id: { in: userIds } },
        select: { id: true, name: true },
      });
      const nameById = new Map(users.map((u) => [u.id, u.name]));

      const cashFigures = await this.computeCashFiguresInTx(
        tx,
        user.tenantId,
        session.outletId,
        session.businessDate,
        settings.businessDayStartHour,
        session.id,
        session.openingCashPaise,
      );

      const summary = session.summary as unknown as DayCloseSummarySnapshot;
      const doc = buildDayCloseDocument({
        outletName: outlet.name,
        outletCode: outlet.code,
        businessDate: session.businessDate,
        openedByName: nameById.get(session.openedBy) ?? 'Staff',
        openedAt: session.openedAt,
        closedByName: (session.closedBy ? nameById.get(session.closedBy) : null) ?? 'Manager',
        closedAt: session.closedAt ?? new Date(),
        generatedAt: summary.generatedAt,
        billsCount: summary.billsCount,
        grossPaise: summary.grossPaise,
        discountsPaise: summary.discountsPaise,
        netPaise: summary.netPaise,
        taxPaise: summary.taxPaise,
        serviceChargePaise: summary.serviceChargePaise,
        roundOffPaise: summary.roundOffPaise,
        grandTotalPaise: summary.grandTotalPaise,
        paymentMethodTotals: summary.paymentMethodTotals,
        cancellationsCount: summary.cancellationsCount,
        creditNotesCount: summary.creditNotesCount,
        creditNotesPaise: summary.creditNotesPaise,
        voidsCount: summary.voidsCount,
        voidsPaise: summary.voidsPaise,
        firstInvoiceNumber: summary.firstInvoiceNumber,
        lastInvoiceNumber: summary.lastInvoiceNumber,
        openingCashPaise: cashFigures.openingCashPaise,
        cashSalesPaise: cashFigures.cashSalesPaise,
        cashRefundsPaise: cashFigures.cashRefundsPaise,
        payInsPaise: cashFigures.payInsPaise,
        payOutsPaise: cashFigures.payOutsPaise,
        expectedCashPaise: session.expectedCashPaise ?? cashFigures.expectedCashPaise,
        countedCashPaise: session.countedCashPaise ?? cashFigures.expectedCashPaise,
        differencePaise: session.differencePaise ?? 0,
        differenceReason: session.differenceReason,
      });

      const printer = await tx.printer.findFirst({
        where: {
          tenantId: user.tenantId,
          outletId: session.outletId,
          role: PrinterRole.RECEIPT,
          archivedAt: null,
        },
        orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
      });

      const paperWidth = printer?.paperWidth === 58 ? 58 : 80;
      const html = toHtml(doc, { paperWidth });

      if (!printer || printer.connection === PrinterConnection.BROWSER) {
        return {
          mode: 'BROWSER' as const,
          html,
          jobId: null,
          outletId: session.outletId,
        };
      }

      const escPosBuf = toEscPos(doc, { paperWidth });
      const job = await tx.printJob.create({
        data: {
          tenantId: user.tenantId,
          outletId: session.outletId,
          printerId: printer.id,
          kind: PrintJobKind.RECEIPT,
          payload: escPosBuf.toString('base64'),
          status: PrintJobStatus.QUEUED,
          createdBy: user.userId,
        },
      });

      return {
        mode: 'AGENT' as const,
        html,
        jobId: job.id,
        outletId: session.outletId,
      };
    });

    if (prepared.mode === 'AGENT') {
      await this.printingService.dispatchQueuedJobsForOutlet(user.tenantId, prepared.outletId);
    }

    return {
      mode: prepared.mode,
      html: prepared.html,
      jobId: prepared.jobId,
    };
  }

  private parseSettings(raw: Prisma.JsonValue): ParsedDayCloseOutletSettings {
    const obj =
      raw && typeof raw === 'object' && !Array.isArray(raw)
        ? (raw as Record<string, unknown>)
        : {};
    return {
      businessDayStartHour:
        typeof obj.businessDayStartHour === 'number' &&
        Number.isInteger(obj.businessDayStartHour) &&
        obj.businessDayStartHour >= 0 &&
        obj.businessDayStartHour <= 23
          ? obj.businessDayStartHour
          : DEFAULT_OUTLET_SETTINGS.businessDayStartHour,
      requireDayOpen:
        typeof obj.requireDayOpen === 'boolean'
          ? obj.requireDayOpen
          : DEFAULT_OUTLET_SETTINGS.requireDayOpen,
      payOutApprovalThresholdPaise:
        typeof obj.payOutApprovalThresholdPaise === 'number' &&
        Number.isInteger(obj.payOutApprovalThresholdPaise) &&
        obj.payOutApprovalThresholdPaise >= 0
          ? obj.payOutApprovalThresholdPaise
          : DEFAULT_OUTLET_SETTINGS.payOutApprovalThresholdPaise,
      cashDifferenceThresholdPaise:
        typeof obj.cashDifferenceThresholdPaise === 'number' &&
        Number.isInteger(obj.cashDifferenceThresholdPaise) &&
        obj.cashDifferenceThresholdPaise >= 0
          ? obj.cashDifferenceThresholdPaise
          : DEFAULT_OUTLET_SETTINGS.cashDifferenceThresholdPaise,
    };
  }

  private async assertOutletAccess(
    tx: Prisma.TransactionClient,
    user: AuthenticatedUser,
    outletId: string,
  ): Promise<{ id: string; settings: Prisma.JsonValue }> {
    const outlet = await tx.outlet.findFirst({
      where: { id: outletId, tenantId: user.tenantId, archivedAt: null },
      select: { id: true, settings: true },
    });
    if (!outlet) {
      throw new NotFoundException('Outlet not found');
    }

    const canAccessAllOutlets =
      user.role === 'Owner' || user.permissions.includes('outlet.manage');
    if (!canAccessAllOutlets) {
      const assignment = await tx.userOutlet.findUnique({
        where: {
          userId_outletId: {
            userId: user.userId,
            outletId,
          },
        },
        select: { id: true },
      });
      if (!assignment) {
        throw new ForbiddenException('You are not assigned to this outlet');
      }
    }
    return outlet;
  }
}
