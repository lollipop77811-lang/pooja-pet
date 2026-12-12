import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ApprovalAction,
  type CreditNote,
  type Invoice,
  PaymentMethod,
  type Prisma,
} from '@prisma/client';
import {
  type BillDiscountInput,
  type BillServiceChargeInput,
  calculateBill,
  type GstScheme,
} from '@restaurant-saas/pricing';
import { ApprovalsService } from '../approvals/approvals.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthenticatedUser } from '../auth/decorators/current-user.decorator.js';
import {
  enqueueInventoryOutboxEvent,
  INVENTORY_OUTBOX_EVENT_TYPES,
} from '../inventory/stock-outbox.helper.js';
import {
  DEFAULT_OUTLET_SETTINGS,
  OUTLET_GST_SCHEMES,
  type OutletGstScheme,
} from '../outlets/dto/outlet.dto.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  CancelInvoiceDto,
  CreateCreditNoteDto,
  InvoicesSummaryQueryDto,
  ListInvoicesQueryDto,
} from './dto/invoices.dto.js';

const IST_OFFSET_MINUTES = 330;

const INVOICE_LIST_INCLUDE = {
  creditNotes: {
    select: {
      id: true,
      number: true,
      totals: true,
      refundMethod: true,
      createdAt: true,
    },
    orderBy: { createdAt: 'asc' as const },
  },
  order: {
    select: {
      id: true,
      orderNumber: true,
      orderType: true,
      customerName: true,
      payments: {
        select: {
          id: true,
          method: true,
          amountPaise: true,
          status: true,
        },
        orderBy: { createdAt: 'asc' as const },
      },
    },
  },
};

const INVOICE_DETAIL_INCLUDE = {
  outlet: { select: { id: true, name: true, code: true, settings: true } },
  creditNotes: { orderBy: { createdAt: 'asc' as const } },
  order: {
    include: {
      creator: { select: { id: true, name: true, username: true } },
      items: { orderBy: [{ sortOrder: 'asc' as const }, { createdAt: 'asc' as const }] },
      payments: { orderBy: { createdAt: 'asc' as const } },
      table: { select: { id: true, name: true, areaId: true } },
      channel: { select: { id: true, code: true, name: true } },
    },
  },
};

export type InvoiceListItem = Prisma.InvoiceGetPayload<{
  include: typeof INVOICE_LIST_INCLUDE;
}>;

export interface InvoiceAuditTrailItem {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  createdAt: Date;
  user: { id: string; name: string; username: string | null } | null;
  metadata: Prisma.JsonValue;
}

export interface InvoiceApprovalSummary {
  id: string;
  action: ApprovalAction;
  createdAt: Date;
  usedAt: Date | null;
  approver: { id: string; name: string; username: string | null };
  requester: { id: string; name: string; username: string | null };
}

export type InvoiceWithDetails = Prisma.InvoiceGetPayload<{
  include: typeof INVOICE_DETAIL_INCLUDE;
}> & {
  auditTrail: InvoiceAuditTrailItem[];
  approvals: InvoiceApprovalSummary[];
};

export interface InvoicesSummaryResult {
  bills: number;
  cancelledBills: number;
  grossPaise: number;
  discountPaise: number;
  taxPaise: number;
  netPaise: number;
  creditNotesPaise: number;
  byPaymentMethod: Record<PaymentMethod, number>;
}

export interface PaginatedInvoicesResult {
  data: InvoiceListItem[];
  total: number;
  page: number;
  limit: number;
  summary: InvoicesSummaryResult;
}

export function computeFinancialYear(now: Date): string {
  const ist = new Date(now.getTime() + IST_OFFSET_MINUTES * 60_000);
  const year = ist.getUTCFullYear();
  const month = ist.getUTCMonth(); // 0 = Jan, 3 = Apr
  const startYear = month >= 3 ? year : year - 1;
  const endShort = String((startYear + 1) % 100).padStart(2, '0');
  return `${startYear}-${endShort}`;
}

export function toShortFinancialYear(financialYear: string): string {
  // "2026-27" -> "26-27"
  return financialYear.length === 7 ? financialYear.slice(2) : financialYear;
}

@Injectable()
export class InvoicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly approvalsService: ApprovalsService,
  ) {}

  async allocateSequenceNumber(
    tx: Prisma.TransactionClient,
    params: {
      tenantId: string;
      outletId: string;
      series: string;
      financialYear: string;
    },
  ): Promise<number> {
    await tx.$executeRaw`
      INSERT INTO invoice_sequence (id, tenant_id, outlet_id, series, financial_year, next_no, created_at, updated_at)
      VALUES (gen_random_uuid(), ${params.tenantId}::uuid, ${params.outletId}::uuid, ${params.series}, ${params.financialYear}, 1, NOW(), NOW())
      ON CONFLICT (outlet_id, series, financial_year) DO NOTHING;
    `;

    const rows = await tx.$queryRaw<Array<{ id: string; next_no: number }>>`
      SELECT id, next_no
      FROM invoice_sequence
      WHERE outlet_id = ${params.outletId}::uuid
        AND series = ${params.series}
        AND financial_year = ${params.financialYear}
      FOR UPDATE;
    `;

    const seqRow = rows[0];
    const allocatedNo = Number(seqRow.next_no);

    await tx.$executeRaw`
      UPDATE invoice_sequence
      SET next_no = next_no + 1, updated_at = NOW()
      WHERE id = ${seqRow.id}::uuid;
    `;

    return allocatedNo;
  }

  formatInvoiceNumber(
    prefix: string,
    financialYear: string,
    sequenceNo: number,
    deviceCode?: string,
  ): string {
    const cleanPrefix = prefix.trim().toUpperCase();
    const cleanDevice = deviceCode ? deviceCode.trim().toUpperCase() : '';
    const combinedPrefix = `${cleanPrefix}${cleanDevice}`;
    const maxLen = cleanDevice ? 4 : 3;
    if (!combinedPrefix || combinedPrefix.length > maxLen) {
      throw new BadRequestException(
        'Outlet invoicePrefix must be 1 to 2 characters so device invoice numbers fit in 16 characters',
      );
    }
    const shortFy = toShortFinancialYear(financialYear);
    const padded = String(sequenceNo).padStart(cleanDevice ? 5 : 6, '0');
    const invoiceNumber = `${combinedPrefix}/${shortFy}/${padded}`;
    if (invoiceNumber.length > 16) {
      throw new BadRequestException(
        `Generated invoice number "${invoiceNumber}" exceeds 16 characters`,
      );
    }
    return invoiceNumber;
  }

  async findAll(
    user: AuthenticatedUser,
    query: ListInvoicesQueryDto,
  ): Promise<PaginatedInvoicesResult> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    return this.prisma.withTenant(user.tenantId, async (tx) => {
      await this.assertOutletAccess(tx, user, query.outletId);

      const searchTerm = query.number?.trim();
      const numericOrderNo =
        searchTerm && /^\d+$/.test(searchTerm) ? Number.parseInt(searchTerm, 10) : null;

      const where: Prisma.InvoiceWhereInput = {
        tenantId: user.tenantId,
        outletId: query.outletId,
        ...(query.status ? { status: query.status } : {}),
        ...(query.documentType ? { documentType: query.documentType } : {}),
        ...(searchTerm
          ? {
              OR: [
                { invoiceNumber: { contains: searchTerm, mode: 'insensitive' } },
                ...(numericOrderNo !== null && Number.isSafeInteger(numericOrderNo)
                  ? [{ order: { orderNumber: numericOrderNo } }]
                  : []),
              ],
            }
          : {}),
        ...(query.paymentMethod
          ? {
              order: {
                payments: {
                  some: {
                    method: query.paymentMethod,
                    status: { in: ['COMPLETED', 'REFUNDED'] },
                  },
                },
              },
            }
          : {}),
        ...((query.from || query.to)
          ? {
              issuedAt: {
                ...(query.from ? { gte: new Date(query.from) } : {}),
                ...(query.to ? { lte: new Date(query.to) } : {}),
              },
            }
          : {}),
      };

      const [data, total, allForSummary] = await Promise.all([
        tx.invoice.findMany({
          where,
          include: INVOICE_LIST_INCLUDE,
          orderBy: { issuedAt: 'desc' },
          skip,
          take: limit,
        }),
        tx.invoice.count({ where }),
        tx.invoice.findMany({
          where,
          include: INVOICE_LIST_INCLUDE,
        }),
      ]);

      return {
        data,
        total,
        page,
        limit,
        summary: this.computeInvoicesSummary(allForSummary),
      };
    });
  }

  async getSummary(
    user: AuthenticatedUser,
    query: InvoicesSummaryQueryDto,
  ): Promise<InvoicesSummaryResult> {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      await this.assertOutletAccess(tx, user, query.outletId);

      const range = this.resolveDateRange(query.from, query.to);
      const rows = await tx.invoice.findMany({
        where: {
          tenantId: user.tenantId,
          outletId: query.outletId,
          issuedAt: {
            gte: range.from,
            lte: range.to,
          },
        },
        include: INVOICE_LIST_INCLUDE,
      });

      return this.computeInvoicesSummary(rows);
    });
  }

  async findOne(user: AuthenticatedUser, invoiceId: string): Promise<InvoiceWithDetails> {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const invoice = await tx.invoice.findFirst({
        where: { id: invoiceId, tenantId: user.tenantId },
        include: INVOICE_DETAIL_INCLUDE,
      });
      if (!invoice) {
        throw new NotFoundException('Invoice not found');
      }
      await this.assertOutletAccess(tx, user, invoice.outletId);

      const approvals = await tx.approval.findMany({
        where: {
          tenantId: user.tenantId,
          orderId: invoice.orderId,
        },
        select: {
          id: true,
          action: true,
          createdAt: true,
          usedAt: true,
          approver: { select: { id: true, name: true, username: true } },
          requester: { select: { id: true, name: true, username: true } },
        },
        orderBy: { createdAt: 'asc' },
      });

      const entityIds = [
        invoice.id,
        invoice.orderId,
        ...invoice.creditNotes.map((cn) => cn.id),
        ...approvals.map((a) => a.id),
        ...invoice.order.payments.map((p) => p.id),
      ];

      const auditTrail = await tx.auditLog.findMany({
        where: {
          tenantId: user.tenantId,
          entityId: { in: entityIds },
        },
        select: {
          id: true,
          action: true,
          entityType: true,
          entityId: true,
          createdAt: true,
          metadata: true,
          user: { select: { id: true, name: true, username: true } },
        },
        orderBy: { createdAt: 'asc' },
      });

      return {
        ...invoice,
        auditTrail,
        approvals,
      };
    });
  }

  async cancel(
    user: AuthenticatedUser,
    invoiceId: string,
    dto: CancelInvoiceDto,
    ip: string,
  ): Promise<{ invoice: Invoice; creditNote: CreditNote }> {
    return this.prisma.withTenant(
      user.tenantId,
      async (tx) => {
        const invoice = await tx.invoice.findFirst({
          where: { id: invoiceId, tenantId: user.tenantId },
          include: INVOICE_DETAIL_INCLUDE,
        });
        if (!invoice) {
          throw new NotFoundException('Invoice not found');
        }
        const outlet = await this.assertOutletAccess(tx, user, invoice.outletId);
        const businessDate = await this.assertCurrentBusinessDayNotClosedInTx(
          tx,
          outlet.id,
          outlet.settings,
        );

        if (invoice.status === 'CANCELLED') {
          throw new ConflictException('Invoice is already cancelled');
        }

        const approval = await this.approvalsService.consumeApproval(tx, {
          tenantId: user.tenantId,
          outletId: invoice.outletId,
          orderId: invoice.orderId,
          action: ApprovalAction.CANCEL_BILL,
          approvalId: dto.approvalId,
        });

        const financialYear = computeFinancialYear(new Date());
        const seqNo = await this.allocateSequenceNumber(tx, {
          tenantId: user.tenantId,
          outletId: invoice.outletId,
          series: 'CN',
          financialYear,
        });
        const prefix = this.resolveInvoicePrefix(outlet.settings, outlet.code);
        const cnNumber = `${prefix}-CN/${toShortFinancialYear(financialYear)}/${String(seqNo).padStart(6, '0')}`;

        const refundMethod =
          dto.refundMethod ??
          invoice.order.payments.find((p) => p.status === 'COMPLETED')?.method ??
          PaymentMethod.CASH;

        const activeLines = invoice.order.items
          .filter((i) => i.status === 'ACTIVE')
          .map((i) => ({
            orderItemId: i.id,
            itemName: i.itemName,
            variantName: i.variantName,
            qty: i.qty,
            unitPricePaise: i.unitPricePaise,
            addons: i.addons,
            taxRateBp: i.taxRateBp,
          }));

        const creditNote = await tx.creditNote.create({
          data: {
            tenantId: user.tenantId,
            outletId: invoice.outletId,
            invoiceId: invoice.id,
            businessDate,
            number: cnNumber,
            financialYear,
            reason: dto.reason.trim(),
            lines: activeLines as unknown as Prisma.InputJsonValue,
            totals: invoice.totals as Prisma.InputJsonValue,
            refundMethod,
            approvalId: approval.id,
            createdBy: user.userId,
          },
        });

        const updatedInvoice = await tx.invoice.update({
          where: { id: invoice.id },
          data: { status: 'CANCELLED' },
        });

        await enqueueInventoryOutboxEvent(tx, {
          tenantId: user.tenantId,
          type: INVENTORY_OUTBOX_EVENT_TYPES.CREDIT_NOTE_ISSUED,
          payload: { creditNoteId: creditNote.id },
        });

        await tx.payment.updateMany({
          where: {
            tenantId: user.tenantId,
            orderId: invoice.orderId,
            status: 'COMPLETED',
          },
          data: { status: 'REFUNDED' },
        });

        await tx.posOrder.update({
          where: { id: invoice.orderId },
          data: {
            status: 'CANCELLED',
            closedAt: new Date(),
            version: { increment: 1 },
          },
        });

        await this.auditService.record({
          tenantId: user.tenantId,
          userId: user.userId,
          action: 'INVOICE_CANCELLED',
          entityType: 'invoice',
          entityId: invoice.id,
          metadata: {
            outletId: invoice.outletId,
            orderId: invoice.orderId,
            invoiceNumber: invoice.invoiceNumber,
            creditNoteId: creditNote.id,
            creditNoteNumber: creditNote.number,
            requestedBy: user.userId,
            approvedBy: approval.approvedBy,
            approvalId: approval.id,
            reason: dto.reason.trim(),
          },
          ip,
          tx,
        });

        return { invoice: updatedInvoice, creditNote };
      },
      { maxWait: 30000, timeout: 30000 },
    );
  }

  async createCreditNote(
    user: AuthenticatedUser,
    invoiceId: string,
    dto: CreateCreditNoteDto,
    ip: string,
  ): Promise<CreditNote> {
    return this.prisma.withTenant(
      user.tenantId,
      async (tx) => {
        const invoice = await tx.invoice.findFirst({
          where: { id: invoiceId, tenantId: user.tenantId },
          include: INVOICE_DETAIL_INCLUDE,
        });
        if (!invoice) {
          throw new NotFoundException('Invoice not found');
        }
        const outlet = await this.assertOutletAccess(tx, user, invoice.outletId);
        const businessDate = await this.assertCurrentBusinessDayNotClosedInTx(
          tx,
          outlet.id,
          outlet.settings,
        );

        if (invoice.status === 'CANCELLED') {
          throw new ConflictException('Cannot issue credit note for a cancelled invoice');
        }

        const approval = await this.approvalsService.consumeApproval(tx, {
          tenantId: user.tenantId,
          outletId: invoice.outletId,
          orderId: invoice.orderId,
          action: ApprovalAction.REFUND,
          approvalId: dto.approvalId,
        });

        const alreadyCreditedQty = new Map<string, number>();
        for (const existingCn of invoice.creditNotes) {
          if (Array.isArray(existingCn.lines)) {
            for (const rawLine of existingCn.lines) {
              if (rawLine && typeof rawLine === 'object' && !Array.isArray(rawLine)) {
                const lineObj = rawLine as Record<string, unknown>;
                if (typeof lineObj.orderItemId === 'string' && typeof lineObj.qty === 'number') {
                  alreadyCreditedQty.set(
                    lineObj.orderItemId,
                    (alreadyCreditedQty.get(lineObj.orderItemId) ?? 0) + lineObj.qty,
                  );
                }
              }
            }
          }
        }

        const activeItemMap = new Map(
          invoice.order.items
            .filter((i) => i.status === 'ACTIVE')
            .map((i) => [i.id, i]),
        );

        const requestedByItem = new Map<string, number>();
        for (const reqLine of dto.lines) {
          requestedByItem.set(
            reqLine.orderItemId,
            (requestedByItem.get(reqLine.orderItemId) ?? 0) + reqLine.qty,
          );
        }

        const billLines = [];
        const snapshotLines = [];
        for (const [orderItemId, qty] of requestedByItem.entries()) {
          const item = activeItemMap.get(orderItemId);
          if (!item) {
            throw new BadRequestException(
              `Order item "${orderItemId}" is not an active item on this invoice`,
            );
          }
          const creditedSoFar = alreadyCreditedQty.get(orderItemId) ?? 0;
          const remainingQty = item.qty - creditedSoFar;
          if (qty > remainingQty) {
            throw new BadRequestException(
              `Cannot credit ${qty} of "${item.itemName}"; only ${remainingQty} remaining`,
            );
          }

          const addons = Array.isArray(item.addons)
            ? (item.addons as Array<{ id: string; name: string; pricePaise: number }>)
            : [];
          const lineDiscount = this.extractDiscountInput(item.lineDiscount);

          billLines.push({
            lineId: item.id,
            unitPricePaise: item.unitPricePaise,
            addonPricesPaise: addons.map((a) => a.pricePaise),
            qty,
            taxRateBp: item.taxRateBp,
            lineDiscount,
          });
          snapshotLines.push({
            orderItemId: item.id,
            itemName: item.itemName,
            variantName: item.variantName,
            qty,
            unitPricePaise: item.unitPricePaise,
            addons,
            taxRateBp: item.taxRateBp,
          });
        }

        const settingsObj =
          outlet.settings && typeof outlet.settings === 'object' && !Array.isArray(outlet.settings)
            ? (outlet.settings as Record<string, unknown>)
            : {};
        const roundOff =
          typeof settingsObj.roundOff === 'boolean'
            ? settingsObj.roundOff
            : DEFAULT_OUTLET_SETTINGS.roundOff;
        const gstScheme = OUTLET_GST_SCHEMES.includes(
          invoice.order.gstScheme as OutletGstScheme,
        )
          ? (invoice.order.gstScheme as GstScheme)
          : 'REGULAR';
        const serviceCharge = this.extractServiceChargeInput(invoice.order.serviceCharge);

        const bill = calculateBill({
          lines: billLines,
          pricesIncludeGst: invoice.order.pricesIncludeGst,
          gstScheme,
          serviceCharge,
          roundOff,
        });

        const financialYear = computeFinancialYear(new Date());
        const seqNo = await this.allocateSequenceNumber(tx, {
          tenantId: user.tenantId,
          outletId: invoice.outletId,
          series: 'CN',
          financialYear,
        });
        const prefix = this.resolveInvoicePrefix(outlet.settings, outlet.code);
        const cnNumber = `${prefix}-CN/${toShortFinancialYear(financialYear)}/${String(seqNo).padStart(6, '0')}`;

        const creditNote = await tx.creditNote.create({
          data: {
            tenantId: user.tenantId,
            outletId: invoice.outletId,
            invoiceId: invoice.id,
            businessDate,
            number: cnNumber,
            financialYear,
            reason: dto.reason.trim(),
            lines: snapshotLines as unknown as Prisma.InputJsonValue,
            totals: {
              ...bill.totals,
              taxSummary: bill.taxSummary,
              documentType: bill.documentType,
            } as unknown as Prisma.InputJsonValue,
            refundMethod: dto.refundMethod,
            approvalId: approval.id,
            createdBy: user.userId,
          },
        });

        await enqueueInventoryOutboxEvent(tx, {
          tenantId: user.tenantId,
          type: INVENTORY_OUTBOX_EVENT_TYPES.CREDIT_NOTE_ISSUED,
          payload: { creditNoteId: creditNote.id },
        });

        await this.auditService.record({
          tenantId: user.tenantId,
          userId: user.userId,
          action: 'CREDIT_NOTE_CREATED',
          entityType: 'credit_note',
          entityId: creditNote.id,
          metadata: {
            outletId: invoice.outletId,
            invoiceId: invoice.id,
            creditNoteNumber: creditNote.number,
            requestedBy: user.userId,
            approvedBy: approval.approvedBy,
            approvalId: approval.id,
            reason: dto.reason.trim(),
            grandTotalPaise: bill.totals.grandTotalPaise,
          },
          ip,
          tx,
        });

        return creditNote;
      },
      { maxWait: 30000, timeout: 30000 },
    );
  }

  resolveInvoicePrefix(settings: Prisma.JsonValue, outletCode: string): string {
    const obj =
      settings && typeof settings === 'object' && !Array.isArray(settings)
        ? (settings as Record<string, unknown>)
        : {};
    if (typeof obj.invoicePrefix === 'string' && obj.invoicePrefix.trim().length > 0) {
      return obj.invoicePrefix.trim().toUpperCase().slice(0, 2);
    }
    return outletCode.slice(0, 2).toUpperCase();
  }

  private extractDiscountInput(raw: Prisma.JsonValue): BillDiscountInput | undefined {
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      const obj = raw as Record<string, unknown>;
      if (
        (obj.type === 'PERCENT' || obj.type === 'AMOUNT') &&
        typeof obj.value === 'number' &&
        Number.isSafeInteger(obj.value) &&
        obj.value >= 0
      ) {
        return { type: obj.type, value: obj.value };
      }
    }
    return undefined;
  }

  private extractServiceChargeInput(
    raw: Prisma.JsonValue,
  ): BillServiceChargeInput | undefined {
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      const obj = raw as Record<string, unknown>;
      if (
        obj.enabled === true &&
        typeof obj.rateBp === 'number' &&
        typeof obj.taxRateBp === 'number'
      ) {
        return { rateBp: obj.rateBp, taxRateBp: obj.taxRateBp };
      }
    }
    return undefined;
  }

  private resolveDateRange(from?: string, to?: string): { from: Date; to: Date } {
    if (from && to) {
      return { from: new Date(from), to: new Date(to) };
    }
    const now = new Date();
    const ist = new Date(now.getTime() + IST_OFFSET_MINUTES * 60_000);
    const yyyy = ist.getUTCFullYear();
    const mm = String(ist.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(ist.getUTCDate()).padStart(2, '0');
    const defaultFrom = new Date(`${yyyy}-${mm}-${dd}T00:00:00.000+05:30`);
    const defaultTo = new Date(`${yyyy}-${mm}-${dd}T23:59:59.999+05:30`);
    return {
      from: from ? new Date(from) : defaultFrom,
      to: to ? new Date(to) : defaultTo,
    };
  }

  private extractTotalsNumbers(raw: Prisma.JsonValue): {
    grossPaise: number;
    discountPaise: number;
    taxPaise: number;
    netPaise: number;
  } {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return { grossPaise: 0, discountPaise: 0, taxPaise: 0, netPaise: 0 };
    }
    const obj = raw as Record<string, unknown>;
    const num = (key: string): number =>
      typeof obj[key] === 'number' && Number.isFinite(obj[key]) ? obj[key] : 0;
    return {
      grossPaise: num('grossPaise'),
      discountPaise: num('discountPaise'),
      taxPaise: num('cgstPaise') + num('sgstPaise') + num('serviceChargeTaxPaise'),
      netPaise: num('grandTotalPaise'),
    };
  }

  private computeInvoicesSummary(rows: InvoiceListItem[]): InvoicesSummaryResult {
    let bills = 0;
    let cancelledBills = 0;
    let grossPaise = 0;
    let discountPaise = 0;
    let taxPaise = 0;
    let netPaise = 0;
    let creditNotesPaise = 0;
    const byPaymentMethod: Record<PaymentMethod, number> = {
      CASH: 0,
      UPI: 0,
      CARD: 0,
      OTHER: 0,
    };

    for (const inv of rows) {
      for (const cn of inv.creditNotes) {
        const cnNums = this.extractTotalsNumbers(cn.totals);
        creditNotesPaise += cnNums.netPaise;
      }

      if (inv.status === 'CANCELLED') {
        cancelledBills += 1;
        continue;
      }

      bills += 1;
      const invNums = this.extractTotalsNumbers(inv.totals);
      let invGross = invNums.grossPaise;
      let invDiscount = invNums.discountPaise;
      let invTax = invNums.taxPaise;
      let invNet = invNums.netPaise;

      for (const cn of inv.creditNotes) {
        const cnNums = this.extractTotalsNumbers(cn.totals);
        invGross -= cnNums.grossPaise;
        invDiscount -= cnNums.discountPaise;
        invTax -= cnNums.taxPaise;
        invNet -= cnNums.netPaise;
        byPaymentMethod[cn.refundMethod] = Math.max(
          0,
          byPaymentMethod[cn.refundMethod] - cnNums.netPaise,
        );
      }

      grossPaise += Math.max(0, invGross);
      discountPaise += Math.max(0, invDiscount);
      taxPaise += Math.max(0, invTax);
      netPaise += Math.max(0, invNet);

      for (const p of inv.order.payments) {
        if (p.status === 'COMPLETED') {
          byPaymentMethod[p.method] += p.amountPaise;
        }
      }
    }

    return {
      bills,
      cancelledBills,
      grossPaise,
      discountPaise,
      taxPaise,
      netPaise,
      creditNotesPaise,
      byPaymentMethod,
    };
  }

  private async assertCurrentBusinessDayNotClosedInTx(
    tx: Prisma.TransactionClient,
    outletId: string,
    settings: Prisma.JsonValue,
  ): Promise<string> {
    const obj =
      settings && typeof settings === 'object' && !Array.isArray(settings)
        ? (settings as Record<string, unknown>)
        : {};
    const startHour =
      typeof obj.businessDayStartHour === 'number' &&
      Number.isInteger(obj.businessDayStartHour) &&
      obj.businessDayStartHour >= 0 &&
      obj.businessDayStartHour <= 23
        ? obj.businessDayStartHour
        : 4;
    const istMs = Date.now() + 330 * 60_000;
    const businessDate = new Date(istMs - startHour * 3_600_000).toISOString().slice(0, 10);

    const session = await tx.daySession.findUnique({
      where: { outletId_businessDate: { outletId, businessDate } },
      select: { status: true },
    });
    if (session && session.status === 'CLOSED') {
      throw new ConflictException(
        `Business day ${businessDate} is closed; refunds and credit notes are not allowed`,
      );
    }
    return businessDate;
  }

  private async assertOutletAccess(
    tx: Prisma.TransactionClient,
    user: AuthenticatedUser,
    outletId: string,
  ): Promise<{ id: string; code: string; settings: Prisma.JsonValue }> {
    const outlet = await tx.outlet.findFirst({
      where: { id: outletId, tenantId: user.tenantId, archivedAt: null },
      select: { id: true, code: true, settings: true },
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
