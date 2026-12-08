import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/decorators/current-user.decorator.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  buildReportCsv,
  buildReportHtml,
  buildReportXlsx,
  renderReportHtmlToPdf,
} from './report-export.util.js';
import type {
  ReportColumn,
  ReportOutletMeta,
  ReportParams,
  ReportResult,
  ReportRow,
} from './reports.types.js';
import {
  INVENTORY_REPORT_NAMES,
  runStockReport,
} from './stock-reports.helper.js';

interface TaxSummaryEntry {
  rateBp: number;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  taxPaise: number;
}

interface CreditNoteLineJson {
  orderItemId?: string;
  itemName?: string;
  variantName?: string;
  qty?: number;
  unitPricePaise?: number;
  addons?: Array<{ pricePaise?: number }>;
  taxRateBp?: number;
  hsnCode?: string | null;
}

@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService) {}

  async runReport(
    user: AuthenticatedUser,
    reportName: string,
    params: ReportParams,
  ): Promise<ReportResult> {
    if (params.fromDate > params.toDate) {
      throw new BadRequestException('fromDate cannot be after toDate');
    }
    if (
      !INVENTORY_REPORT_NAMES.has(reportName) &&
      !user.permissions.includes('report.view')
    ) {
      throw new ForbiddenException('report.view permission required');
    }

    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const outlets = await this.resolveAccessibleOutlets(tx, user, params.outletIds);
      const outletIds = outlets.map((o) => o.id);
      const generatedAt = new Date().toISOString();

      switch (reportName) {
        case 'daily-sales':
          return this.buildDailySalesReport(
            tx,
            user.tenantId,
            outlets,
            outletIds,
            params,
            generatedAt,
          );
        case 'sales-summary':
          return this.buildSalesSummaryReport(
            tx,
            user.tenantId,
            outlets,
            outletIds,
            params,
            generatedAt,
          );
        case 'item-sales':
          return this.buildItemOrCategorySalesReport(
            tx,
            user.tenantId,
            outlets,
            outletIds,
            params,
            generatedAt,
            'item',
          );
        case 'category-sales':
          return this.buildItemOrCategorySalesReport(
            tx,
            user.tenantId,
            outlets,
            outletIds,
            params,
            generatedAt,
            'category',
          );
        case 'payment-modes':
          return this.buildPaymentModesReport(
            tx,
            user.tenantId,
            outlets,
            outletIds,
            params,
            generatedAt,
            true,
          );
        case 'payment-methods':
          return this.buildPaymentModesReport(
            tx,
            user.tenantId,
            outlets,
            outletIds,
            params,
            generatedAt,
            false,
          );
        case 'gst-summary':
        case 'tax-summary':
          return this.buildGstSummaryReport(
            tx,
            user.tenantId,
            outlets,
            outletIds,
            params,
            generatedAt,
          );
        case 'hourly-sales':
          return this.buildHourlySalesReport(
            tx,
            user.tenantId,
            outlets,
            outletIds,
            params,
            generatedAt,
          );
        case 'discounts-and-voids':
          return this.buildDiscountsAndVoidsReport(
            tx,
            user.tenantId,
            outlets,
            outletIds,
            params,
            generatedAt,
          );
        case 'cancellations':
          return this.buildCancellationsReport(
            tx,
            user.tenantId,
            outlets,
            outletIds,
            params,
            generatedAt,
          );
        case 'staff-sales':
          return this.buildStaffSalesReport(
            tx,
            user.tenantId,
            outlets,
            outletIds,
            params,
            generatedAt,
          );
        case 'order-types':
          return this.buildOrderTypesReport(
            tx,
            user.tenantId,
            outlets,
            outletIds,
            params,
            generatedAt,
          );
        case 'day-close-history':
          return this.buildDayCloseHistoryReport(
            tx,
            user.tenantId,
            outlets,
            outletIds,
            params,
            generatedAt,
          );
        default: {
          const stockReport = await runStockReport(
            tx,
            user.tenantId,
            reportName,
            outlets,
            outletIds,
            params,
            generatedAt,
          );
          if (stockReport) return stockReport;
          throw new NotFoundException(`Unknown report "${reportName}"`);
        }
      }
    });
  }

  async exportReport(
    user: AuthenticatedUser,
    reportName: string,
    params: ReportParams,
    format: 'xlsx' | 'pdf' | 'csv',
  ): Promise<{ buffer: Buffer; contentType: string; fileName: string }> {
    const report = await this.runReport(user, reportName, params);
    const safeName = reportName.replace(/[^a-z0-9-_]/gi, '_');
    const baseFile = `${safeName}_${params.fromDate}_to_${params.toDate}`;

    if (format === 'csv') {
      return {
        buffer: buildReportCsv(report),
        contentType: 'text/csv; charset=utf-8',
        fileName: `${baseFile}.csv`,
      };
    }

    if (format === 'xlsx') {
      return {
        buffer: await buildReportXlsx(report),
        contentType:
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        fileName: `${baseFile}.xlsx`,
      };
    }

    const html = buildReportHtml(report);
    return {
      buffer: renderReportHtmlToPdf(html),
      contentType: 'application/pdf',
      fileName: `${baseFile}.pdf`,
    };
  }

  private async resolveAccessibleOutlets(
    tx: Parameters<Parameters<PrismaService['withTenant']>[1]>[0],
    user: AuthenticatedUser,
    requestedIds?: string[],
  ): Promise<ReportOutletMeta[]> {
    const canAccessAll =
      user.role === 'Owner' || user.permissions.includes('outlet.manage');

    const allOutlets = await tx.outlet.findMany({
      where: { tenantId: user.tenantId, archivedAt: null },
      select: { id: true, name: true, code: true },
      orderBy: { name: 'asc' },
    });

    let accessible = allOutlets;
    if (!canAccessAll) {
      const assignments = await tx.userOutlet.findMany({
        where: { tenantId: user.tenantId, userId: user.userId },
        select: { outletId: true },
      });
      const allowedSet = new Set(assignments.map((a) => a.outletId));
      accessible = allOutlets.filter((o) => allowedSet.has(o.id));
    }

    const accessibleMap = new Map(accessible.map((o) => [o.id, o]));
    if (!requestedIds || requestedIds.length === 0) {
      if (accessible.length === 0) {
        throw new ForbiddenException('No accessible outlets assigned');
      }
      return accessible;
    }

    const resolved: ReportOutletMeta[] = [];
    for (const id of requestedIds) {
      const match = accessibleMap.get(id);
      if (!match) {
        throw new ForbiddenException(`You do not have access to outlet ${id}`);
      }
      resolved.push(match);
    }
    return resolved;
  }

  private async buildDailySalesReport(
    tx: Parameters<Parameters<PrismaService['withTenant']>[1]>[0],
    tenantId: string,
    outlets: ReportOutletMeta[],
    outletIds: string[],
    params: ReportParams,
    generatedAt: string,
  ): Promise<ReportResult> {
    const invAgg = await tx.$queryRaw<
      Array<{
        businessDate: string;
        bills: number;
        grossPaise: bigint;
        discountsPaise: bigint;
        netSalesPaise: bigint;
        cgstPaise: bigint;
        sgstPaise: bigint;
        serviceChargePaise: bigint;
        roundOffPaise: bigint;
        grandTotalPaise: bigint;
      }>
    >`
      SELECT
        i.business_date AS "businessDate",
        COUNT(*)::int AS "bills",
        COALESCE(SUM((i.totals->>'grossPaise')::bigint), 0)::bigint AS "grossPaise",
        COALESCE(SUM((i.totals->>'discountPaise')::bigint), 0)::bigint AS "discountsPaise",
        COALESCE(SUM((i.totals->>'taxablePaise')::bigint), 0)::bigint AS "netSalesPaise",
        COALESCE(SUM((i.totals->>'cgstPaise')::bigint), 0)::bigint AS "cgstPaise",
        COALESCE(SUM((i.totals->>'sgstPaise')::bigint), 0)::bigint AS "sgstPaise",
        COALESCE(SUM((i.totals->>'serviceChargePaise')::bigint), 0)::bigint AS "serviceChargePaise",
        COALESCE(SUM(COALESCE((i.totals->>'roundOffPaise')::bigint, 0)), 0)::bigint AS "roundOffPaise",
        COALESCE(SUM((i.totals->>'grandTotalPaise')::bigint), 0)::bigint AS "grandTotalPaise"
      FROM invoice i
      WHERE i.tenant_id = ${tenantId}::uuid
        AND i.outlet_id = ANY(${outletIds}::uuid[])
        AND i.business_date >= ${params.fromDate}
        AND i.business_date <= ${params.toDate}
      GROUP BY 1
      ORDER BY 1 ASC
    `;

    const cnAgg = await tx.$queryRaw<
      Array<{
        businessDate: string;
        creditNotesCount: number;
        creditNotesPaise: bigint;
      }>
    >`
      SELECT
        cn.business_date AS "businessDate",
        COUNT(*)::int AS "creditNotesCount",
        COALESCE(SUM((cn.totals->>'grandTotalPaise')::bigint), 0)::bigint AS "creditNotesPaise"
      FROM credit_note cn
      WHERE cn.tenant_id = ${tenantId}::uuid
        AND cn.outlet_id = ANY(${outletIds}::uuid[])
        AND cn.business_date >= ${params.fromDate}
        AND cn.business_date <= ${params.toDate}
      GROUP BY 1
      ORDER BY 1 ASC
    `;

    const map = new Map<
      string,
      {
        businessDate: string;
        bills: number;
        grossPaise: number;
        discountsPaise: number;
        netSalesPaise: number;
        cgstPaise: number;
        sgstPaise: number;
        serviceChargePaise: number;
        roundOffPaise: number;
        grandTotalPaise: number;
        averageBillValuePaise: number;
        creditNotesCount: number;
        creditNotesPaise: number;
        netAfterCreditNotesPaise: number;
      }
    >();

    const ensure = (businessDate: string) => {
      let row = map.get(businessDate);
      if (!row) {
        row = {
          businessDate,
          bills: 0,
          grossPaise: 0,
          discountsPaise: 0,
          netSalesPaise: 0,
          cgstPaise: 0,
          sgstPaise: 0,
          serviceChargePaise: 0,
          roundOffPaise: 0,
          grandTotalPaise: 0,
          averageBillValuePaise: 0,
          creditNotesCount: 0,
          creditNotesPaise: 0,
          netAfterCreditNotesPaise: 0,
        };
        map.set(businessDate, row);
      }
      return row;
    };

    for (const inv of invAgg) {
      const r = ensure(inv.businessDate);
      r.bills = inv.bills;
      r.grossPaise = Number(inv.grossPaise);
      r.discountsPaise = Number(inv.discountsPaise);
      r.netSalesPaise = Number(inv.netSalesPaise);
      r.cgstPaise = Number(inv.cgstPaise);
      r.sgstPaise = Number(inv.sgstPaise);
      r.serviceChargePaise = Number(inv.serviceChargePaise);
      r.roundOffPaise = Number(inv.roundOffPaise);
      r.grandTotalPaise = Number(inv.grandTotalPaise);
      r.averageBillValuePaise =
        r.bills > 0 ? Math.round(r.grandTotalPaise / r.bills) : 0;
      r.netAfterCreditNotesPaise = r.grandTotalPaise;
    }

    for (const cn of cnAgg) {
      const r = ensure(cn.businessDate);
      r.creditNotesCount = cn.creditNotesCount;
      r.creditNotesPaise = Number(cn.creditNotesPaise);
      r.netAfterCreditNotesPaise = r.grandTotalPaise - r.creditNotesPaise;
    }

    const rows: ReportRow[] = [...map.values()]
      .sort((a, b) => a.businessDate.localeCompare(b.businessDate))
      .map((r) => ({ ...r }));

    const totalBills = rows.reduce((s, r) => s + Number(r.bills), 0);
    const totalGrand = rows.reduce((s, r) => s + Number(r.grandTotalPaise), 0);
    const totalCn = rows.reduce((s, r) => s + Number(r.creditNotesPaise), 0);

    const totals: ReportRow = {
      businessDate: 'Total',
      bills: totalBills,
      grossPaise: rows.reduce((s, r) => s + Number(r.grossPaise), 0),
      discountsPaise: rows.reduce((s, r) => s + Number(r.discountsPaise), 0),
      netSalesPaise: rows.reduce((s, r) => s + Number(r.netSalesPaise), 0),
      cgstPaise: rows.reduce((s, r) => s + Number(r.cgstPaise), 0),
      sgstPaise: rows.reduce((s, r) => s + Number(r.sgstPaise), 0),
      serviceChargePaise: rows.reduce((s, r) => s + Number(r.serviceChargePaise), 0),
      roundOffPaise: rows.reduce((s, r) => s + Number(r.roundOffPaise), 0),
      grandTotalPaise: totalGrand,
      averageBillValuePaise: totalBills > 0 ? Math.round(totalGrand / totalBills) : 0,
      creditNotesCount: rows.reduce((s, r) => s + Number(r.creditNotesCount), 0),
      creditNotesPaise: totalCn,
      netAfterCreditNotesPaise: totalGrand - totalCn,
    };

    const columns: ReportColumn[] = [
      { key: 'businessDate', label: 'Business Date', type: 'string' },
      { key: 'bills', label: 'Bills', type: 'number' },
      { key: 'grossPaise', label: 'Gross Sales', type: 'paise' },
      { key: 'discountsPaise', label: 'Discounts', type: 'paise' },
      { key: 'netSalesPaise', label: 'Net Sales', type: 'paise' },
      { key: 'cgstPaise', label: 'CGST', type: 'paise' },
      { key: 'sgstPaise', label: 'SGST', type: 'paise' },
      { key: 'serviceChargePaise', label: 'Service Charge', type: 'paise' },
      { key: 'roundOffPaise', label: 'Round Off', type: 'paise' },
      { key: 'grandTotalPaise', label: 'Grand Total', type: 'paise' },
      { key: 'averageBillValuePaise', label: 'Avg Bill Value', type: 'paise' },
      { key: 'creditNotesCount', label: 'Credit Notes', type: 'number' },
      { key: 'creditNotesPaise', label: 'Credit Note Value', type: 'paise' },
      { key: 'netAfterCreditNotesPaise', label: 'Net After Credit Notes', type: 'paise' },
    ];

    return {
      meta: {
        title: 'Daily Sales Report',
        period: { fromDate: params.fromDate, toDate: params.toDate },
        outlets,
        generatedAt,
        timezone: 'Asia/Kolkata',
      },
      columns,
      rows,
      totals,
    };
  }

  private async buildSalesSummaryReport(
    tx: Parameters<Parameters<PrismaService['withTenant']>[1]>[0],
    tenantId: string,
    outlets: ReportOutletMeta[],
    outletIds: string[],
    params: ReportParams,
    generatedAt: string,
  ): Promise<ReportResult> {
    const groupBy = params.groupBy ?? 'day';

    const invoiceAgg =
      groupBy === 'orderType'
        ? await tx.$queryRaw<
            Array<{
              businessDate: string;
              outletId: string;
              orderType: string;
              billsCount: number;
              grossPaise: bigint;
              discountsPaise: bigint;
              netPaise: bigint;
              taxPaise: bigint;
              serviceChargePaise: bigint;
              grandTotalPaise: bigint;
            }>
          >`
            SELECT
              i.business_date AS "businessDate",
              i.outlet_id AS "outletId",
              o.order_type::text AS "orderType",
              COUNT(*)::int AS "billsCount",
              COALESCE(SUM((i.totals->>'grossPaise')::bigint), 0)::bigint AS "grossPaise",
              COALESCE(SUM((i.totals->>'discountPaise')::bigint), 0)::bigint AS "discountsPaise",
              COALESCE(SUM((i.totals->>'taxablePaise')::bigint), 0)::bigint AS "netPaise",
              COALESCE(SUM((i.totals->>'taxPaise')::bigint), 0)::bigint AS "taxPaise",
              COALESCE(SUM((i.totals->>'serviceChargePaise')::bigint), 0)::bigint AS "serviceChargePaise",
              COALESCE(SUM((i.totals->>'grandTotalPaise')::bigint), 0)::bigint AS "grandTotalPaise"
            FROM invoice i
            JOIN pos_order o
              ON o.tenant_id = ${tenantId}::uuid
             AND o.outlet_id = ANY(${outletIds}::uuid[])
             AND o.business_date >= ${params.fromDate}
             AND o.business_date <= ${params.toDate}
             AND o.id = i.order_id
            WHERE i.tenant_id = ${tenantId}::uuid
              AND i.outlet_id = ANY(${outletIds}::uuid[])
              AND i.business_date >= ${params.fromDate}
              AND i.business_date <= ${params.toDate}
            GROUP BY 1, 2, 3
          `
        : await tx.$queryRaw<
            Array<{
              businessDate: string;
              outletId: string;
              orderType: string;
              billsCount: number;
              grossPaise: bigint;
              discountsPaise: bigint;
              netPaise: bigint;
              taxPaise: bigint;
              serviceChargePaise: bigint;
              grandTotalPaise: bigint;
            }>
          >`
            SELECT
              i.business_date AS "businessDate",
              i.outlet_id AS "outletId",
              'ALL'::text AS "orderType",
              COUNT(*)::int AS "billsCount",
              COALESCE(SUM((i.totals->>'grossPaise')::bigint), 0)::bigint AS "grossPaise",
              COALESCE(SUM((i.totals->>'discountPaise')::bigint), 0)::bigint AS "discountsPaise",
              COALESCE(SUM((i.totals->>'taxablePaise')::bigint), 0)::bigint AS "netPaise",
              COALESCE(SUM((i.totals->>'taxPaise')::bigint), 0)::bigint AS "taxPaise",
              COALESCE(SUM((i.totals->>'serviceChargePaise')::bigint), 0)::bigint AS "serviceChargePaise",
              COALESCE(SUM((i.totals->>'grandTotalPaise')::bigint), 0)::bigint AS "grandTotalPaise"
            FROM invoice i
            WHERE i.tenant_id = ${tenantId}::uuid
              AND i.outlet_id = ANY(${outletIds}::uuid[])
              AND i.business_date >= ${params.fromDate}
              AND i.business_date <= ${params.toDate}
            GROUP BY 1, 2
          `;

    const cnAgg =
      groupBy === 'orderType'
        ? await tx.$queryRaw<
            Array<{
              businessDate: string;
              outletId: string;
              orderType: string;
              creditNotesCount: number;
              grossPaise: bigint;
              discountsPaise: bigint;
              netPaise: bigint;
              taxPaise: bigint;
              serviceChargePaise: bigint;
              grandTotalPaise: bigint;
            }>
          >`
            SELECT
              cn.business_date AS "businessDate",
              cn.outlet_id AS "outletId",
              o.order_type::text AS "orderType",
              COUNT(*)::int AS "creditNotesCount",
              COALESCE(SUM((cn.totals->>'grossPaise')::bigint), 0)::bigint AS "grossPaise",
              COALESCE(SUM((cn.totals->>'discountPaise')::bigint), 0)::bigint AS "discountsPaise",
              COALESCE(SUM((cn.totals->>'taxablePaise')::bigint), 0)::bigint AS "netPaise",
              COALESCE(SUM((cn.totals->>'taxPaise')::bigint), 0)::bigint AS "taxPaise",
              COALESCE(SUM((cn.totals->>'serviceChargePaise')::bigint), 0)::bigint AS "serviceChargePaise",
              COALESCE(SUM((cn.totals->>'grandTotalPaise')::bigint), 0)::bigint AS "grandTotalPaise"
            FROM credit_note cn
            JOIN invoice i ON i.tenant_id = ${tenantId}::uuid AND i.id = cn.invoice_id
            JOIN pos_order o ON o.tenant_id = ${tenantId}::uuid AND o.id = i.order_id
            WHERE cn.tenant_id = ${tenantId}::uuid
              AND cn.outlet_id = ANY(${outletIds}::uuid[])
              AND cn.business_date >= ${params.fromDate}
              AND cn.business_date <= ${params.toDate}
            GROUP BY 1, 2, 3
          `
        : await tx.$queryRaw<
            Array<{
              businessDate: string;
              outletId: string;
              orderType: string;
              creditNotesCount: number;
              grossPaise: bigint;
              discountsPaise: bigint;
              netPaise: bigint;
              taxPaise: bigint;
              serviceChargePaise: bigint;
              grandTotalPaise: bigint;
            }>
          >`
            SELECT
              cn.business_date AS "businessDate",
              cn.outlet_id AS "outletId",
              'ALL'::text AS "orderType",
              COUNT(*)::int AS "creditNotesCount",
              COALESCE(SUM((cn.totals->>'grossPaise')::bigint), 0)::bigint AS "grossPaise",
              COALESCE(SUM((cn.totals->>'discountPaise')::bigint), 0)::bigint AS "discountsPaise",
              COALESCE(SUM((cn.totals->>'taxablePaise')::bigint), 0)::bigint AS "netPaise",
              COALESCE(SUM((cn.totals->>'taxPaise')::bigint), 0)::bigint AS "taxPaise",
              COALESCE(SUM((cn.totals->>'serviceChargePaise')::bigint), 0)::bigint AS "serviceChargePaise",
              COALESCE(SUM((cn.totals->>'grandTotalPaise')::bigint), 0)::bigint AS "grandTotalPaise"
            FROM credit_note cn
            WHERE cn.tenant_id = ${tenantId}::uuid
              AND cn.outlet_id = ANY(${outletIds}::uuid[])
              AND cn.business_date >= ${params.fromDate}
              AND cn.business_date <= ${params.toDate}
            GROUP BY 1, 2
          `;

    const outletNameMap = new Map(outlets.map((o) => [o.id, `${o.name} (${o.code})`]));
    const buckets = new Map<
      string,
      {
        groupKey: string;
        billsCount: number;
        creditNotesCount: number;
        grossPaise: number;
        discountsPaise: number;
        netPaise: number;
        taxPaise: number;
        serviceChargePaise: number;
        grandTotalPaise: number;
      }
    >();

    const keyFor = (row: { businessDate: string; outletId: string; orderType: string }) => {
      if (groupBy === 'outlet') return outletNameMap.get(row.outletId) ?? row.outletId;
      if (groupBy === 'orderType') return row.orderType;
      return row.businessDate;
    };

    const ensureBucket = (k: string) => {
      let b = buckets.get(k);
      if (!b) {
        b = {
          groupKey: k,
          billsCount: 0,
          creditNotesCount: 0,
          grossPaise: 0,
          discountsPaise: 0,
          netPaise: 0,
          taxPaise: 0,
          serviceChargePaise: 0,
          grandTotalPaise: 0,
        };
        buckets.set(k, b);
      }
      return b;
    };

    for (const r of invoiceAgg) {
      const b = ensureBucket(keyFor(r));
      b.billsCount += r.billsCount;
      b.grossPaise += Number(r.grossPaise);
      b.discountsPaise += Number(r.discountsPaise);
      b.netPaise += Number(r.netPaise);
      b.taxPaise += Number(r.taxPaise);
      b.serviceChargePaise += Number(r.serviceChargePaise);
      b.grandTotalPaise += Number(r.grandTotalPaise);
    }

    for (const cn of cnAgg) {
      const b = ensureBucket(keyFor(cn));
      b.creditNotesCount += cn.creditNotesCount;
      b.grossPaise -= Number(cn.grossPaise);
      b.discountsPaise -= Number(cn.discountsPaise);
      b.netPaise -= Number(cn.netPaise);
      b.taxPaise -= Number(cn.taxPaise);
      b.serviceChargePaise -= Number(cn.serviceChargePaise);
      b.grandTotalPaise -= Number(cn.grandTotalPaise);
    }

    const rows: ReportRow[] = [...buckets.values()]
      .sort((a, b) => a.groupKey.localeCompare(b.groupKey))
      .map((b) => ({ ...b }));

    const totals: ReportRow = {
      groupKey: 'Total',
      billsCount: rows.reduce((s, r) => s + Number(r.billsCount), 0),
      creditNotesCount: rows.reduce((s, r) => s + Number(r.creditNotesCount), 0),
      grossPaise: rows.reduce((s, r) => s + Number(r.grossPaise), 0),
      discountsPaise: rows.reduce((s, r) => s + Number(r.discountsPaise), 0),
      netPaise: rows.reduce((s, r) => s + Number(r.netPaise), 0),
      taxPaise: rows.reduce((s, r) => s + Number(r.taxPaise), 0),
      serviceChargePaise: rows.reduce((s, r) => s + Number(r.serviceChargePaise), 0),
      grandTotalPaise: rows.reduce((s, r) => s + Number(r.grandTotalPaise), 0),
    };

    const groupLabel =
      groupBy === 'outlet' ? 'Outlet' : groupBy === 'orderType' ? 'Order Type' : 'Business Date';

    return {
      meta: {
        title: 'Sales Summary Report',
        period: { fromDate: params.fromDate, toDate: params.toDate },
        outlets,
        generatedAt,
        timezone: 'Asia/Kolkata',
      },
      columns: [
        { key: 'groupKey', label: groupLabel, type: 'string' },
        { key: 'billsCount', label: 'Bills', type: 'number' },
        { key: 'creditNotesCount', label: 'Credit Notes', type: 'number' },
        { key: 'grossPaise', label: 'Gross Sales', type: 'paise' },
        { key: 'discountsPaise', label: 'Discounts', type: 'paise' },
        { key: 'netPaise', label: 'Net Sales', type: 'paise' },
        { key: 'taxPaise', label: 'Tax (GST)', type: 'paise' },
        { key: 'serviceChargePaise', label: 'Service Charge', type: 'paise' },
        { key: 'grandTotalPaise', label: 'Total Sales', type: 'paise' },
      ],
      rows,
      totals,
    };
  }

  private async buildPaymentModesReport(
    tx: Parameters<Parameters<PrismaService['withTenant']>[1]>[0],
    tenantId: string,
    outlets: ReportOutletMeta[],
    outletIds: string[],
    params: ReportParams,
    generatedAt: string,
    byDate: boolean,
  ): Promise<ReportResult> {
    const payAgg = byDate
      ? await tx.$queryRaw<
          Array<{
            businessDate: string;
            method: string;
            paymentsCount: number;
            collectedPaise: bigint;
          }>
        >`
          SELECT
            p.business_date AS "businessDate",
            p.method::text AS "method",
            COUNT(*)::int AS "paymentsCount",
            COALESCE(SUM(p.amount_paise), 0)::bigint AS "collectedPaise"
          FROM payment p
          WHERE p.tenant_id = ${tenantId}::uuid
            AND p.outlet_id = ANY(${outletIds}::uuid[])
            AND p.business_date >= ${params.fromDate}
            AND p.business_date <= ${params.toDate}
          GROUP BY 1, 2
        `
      : await tx.$queryRaw<
          Array<{
            businessDate: string;
            method: string;
            paymentsCount: number;
            collectedPaise: bigint;
          }>
        >`
          SELECT
            'ALL'::text AS "businessDate",
            p.method::text AS "method",
            COUNT(*)::int AS "paymentsCount",
            COALESCE(SUM(p.amount_paise), 0)::bigint AS "collectedPaise"
          FROM payment p
          WHERE p.tenant_id = ${tenantId}::uuid
            AND p.outlet_id = ANY(${outletIds}::uuid[])
            AND p.business_date >= ${params.fromDate}
            AND p.business_date <= ${params.toDate}
          GROUP BY 2
        `;

    const cnAgg = byDate
      ? await tx.$queryRaw<
          Array<{
            businessDate: string;
            method: string;
            refundsCount: number;
            refundedPaise: bigint;
          }>
        >`
          SELECT
            cn.business_date AS "businessDate",
            cn.refund_method::text AS "method",
            COUNT(*)::int AS "refundsCount",
            COALESCE(SUM((cn.totals->>'grandTotalPaise')::bigint), 0)::bigint AS "refundedPaise"
          FROM credit_note cn
          WHERE cn.tenant_id = ${tenantId}::uuid
            AND cn.outlet_id = ANY(${outletIds}::uuid[])
            AND cn.business_date >= ${params.fromDate}
            AND cn.business_date <= ${params.toDate}
          GROUP BY 1, 2
        `
      : await tx.$queryRaw<
          Array<{
            businessDate: string;
            method: string;
            refundsCount: number;
            refundedPaise: bigint;
          }>
        >`
          SELECT
            'ALL'::text AS "businessDate",
            cn.refund_method::text AS "method",
            COUNT(*)::int AS "refundsCount",
            COALESCE(SUM((cn.totals->>'grandTotalPaise')::bigint), 0)::bigint AS "refundedPaise"
          FROM credit_note cn
          WHERE cn.tenant_id = ${tenantId}::uuid
            AND cn.outlet_id = ANY(${outletIds}::uuid[])
            AND cn.business_date >= ${params.fromDate}
            AND cn.business_date <= ${params.toDate}
          GROUP BY 2
        `;

    const map = new Map<
      string,
      {
        businessDate: string;
        method: string;
        paymentsCount: number;
        collectedPaise: number;
        refundsCount: number;
        refundedPaise: number;
        netPaise: number;
      }
    >();

    const ensure = (businessDate: string, method: string) => {
      const key = `${businessDate}::${method}`;
      let row = map.get(key);
      if (!row) {
        row = {
          businessDate,
          method,
          paymentsCount: 0,
          collectedPaise: 0,
          refundsCount: 0,
          refundedPaise: 0,
          netPaise: 0,
        };
        map.set(key, row);
      }
      return row;
    };

    for (const p of payAgg) {
      const row = ensure(p.businessDate, p.method);
      row.paymentsCount += p.paymentsCount;
      row.collectedPaise += Number(p.collectedPaise);
      row.netPaise += Number(p.collectedPaise);
    }
    for (const cn of cnAgg) {
      const row = ensure(cn.businessDate, cn.method);
      row.refundsCount += cn.refundsCount;
      row.refundedPaise += Number(cn.refundedPaise);
      row.netPaise -= Number(cn.refundedPaise);
    }

    const rows: ReportRow[] = [...map.values()]
      .sort((a, b) => {
        if (byDate) {
          const dCmp = a.businessDate.localeCompare(b.businessDate);
          if (dCmp !== 0) return dCmp;
          return a.method.localeCompare(b.method);
        }
        return b.netPaise - a.netPaise;
      })
      .map((r) =>
        byDate
          ? { ...r }
          : {
              method: r.method,
              paymentsCount: r.paymentsCount,
              collectedPaise: r.collectedPaise,
              refundsCount: r.refundsCount,
              refundedPaise: r.refundedPaise,
              netPaise: r.netPaise,
            },
      );

    const totals: ReportRow = {
      ...(byDate ? { businessDate: 'Total' } : {}),
      method: byDate ? '' : 'Total',
      paymentsCount: rows.reduce((s, r) => s + Number(r.paymentsCount), 0),
      collectedPaise: rows.reduce((s, r) => s + Number(r.collectedPaise), 0),
      refundsCount: rows.reduce((s, r) => s + Number(r.refundsCount), 0),
      refundedPaise: rows.reduce((s, r) => s + Number(r.refundedPaise), 0),
      netPaise: rows.reduce((s, r) => s + Number(r.netPaise), 0),
    };

    const columns: ReportColumn[] = [
      ...(byDate
        ? [{ key: 'businessDate', label: 'Business Date', type: 'string' as const }]
        : []),
      { key: 'method', label: 'Payment Method', type: 'string' },
      { key: 'paymentsCount', label: 'Payments', type: 'number' },
      { key: 'collectedPaise', label: 'Amount Collected', type: 'paise' },
      { key: 'refundsCount', label: 'Refunds', type: 'number' },
      { key: 'refundedPaise', label: 'Refund Amount', type: 'paise' },
      { key: 'netPaise', label: 'Net Collection', type: 'paise' },
    ];

    return {
      meta: {
        title: byDate ? 'Payment Modes Report' : 'Payment Methods Report',
        period: { fromDate: params.fromDate, toDate: params.toDate },
        outlets,
        generatedAt,
        timezone: 'Asia/Kolkata',
      },
      columns,
      rows,
      totals,
    };
  }

  private async buildItemOrCategorySalesReport(
    tx: Parameters<Parameters<PrismaService['withTenant']>[1]>[0],
    tenantId: string,
    outlets: ReportOutletMeta[],
    outletIds: string[],
    params: ReportParams,
    generatedAt: string,
    mode: 'item' | 'category',
  ): Promise<ReportResult> {
    // 1. Aggregate active items on issued invoices
    const itemAgg = await tx.$queryRaw<
      Array<{
        categoryId: string;
        categoryName: string;
        itemName: string;
        variantName: string;
        qtySold: number;
        grossPaise: bigint;
        lineDiscountsPaise: bigint;
      }>
    >`
      SELECT
        mc.id::text AS "categoryId",
        mc.name AS "categoryName",
        oi.item_name AS "itemName",
        oi.variant_name AS "variantName",
        COALESCE(SUM(oi.qty), 0)::int AS "qtySold",
        COALESCE(
          SUM(
            (oi.unit_price_paise::bigint + COALESCE((
              SELECT SUM((a->>'pricePaise')::bigint)
              FROM jsonb_array_elements(oi.addons) AS a
            ), 0)) * oi.qty
          ),
          0
        )::bigint AS "grossPaise",
        COALESCE(
          SUM(
            CASE
              WHEN oi.line_discount->>'type' = 'PERCENT' THEN
                ROUND(
                  ((oi.unit_price_paise::bigint + COALESCE((
                    SELECT SUM((a->>'pricePaise')::bigint)
                    FROM jsonb_array_elements(oi.addons) AS a
                  ), 0)) * oi.qty)
                  * COALESCE((oi.line_discount->>'value')::numeric, 0) / 10000.0
                )::bigint
              WHEN oi.line_discount->>'type' = 'AMOUNT' THEN
                LEAST(
                  (oi.unit_price_paise::bigint + COALESCE((
                    SELECT SUM((a->>'pricePaise')::bigint)
                    FROM jsonb_array_elements(oi.addons) AS a
                  ), 0)) * oi.qty,
                  COALESCE((oi.line_discount->>'value')::bigint, 0)
                )
              ELSE 0
            END
          ),
          0
        )::bigint AS "lineDiscountsPaise"
      FROM order_item oi
      JOIN menu_item mi ON mi.tenant_id = ${tenantId}::uuid AND mi.id = oi.menu_item_id
      JOIN menu_category mc ON mc.tenant_id = ${tenantId}::uuid AND mc.id = mi.category_id
      JOIN pos_order o ON o.tenant_id = ${tenantId}::uuid AND o.id = oi.order_id
      WHERE oi.tenant_id = ${tenantId}::uuid
        AND oi.outlet_id = ANY(${outletIds}::uuid[])
        AND oi.business_date >= ${params.fromDate}
        AND oi.business_date <= ${params.toDate}
        AND oi.status = 'ACTIVE'
        AND (${params.categoryId ?? null}::uuid IS NULL OR mc.id = ${params.categoryId ?? null}::uuid)
        AND (${params.orderType ?? null}::text IS NULL OR o.order_type::text = ${params.orderType ?? null}::text)
        AND EXISTS (
          SELECT 1
          FROM invoice i
          WHERE i.tenant_id = ${tenantId}::uuid
            AND i.order_id = oi.order_id
        )
      GROUP BY mc.id, mc.name, oi.item_name, oi.variant_name
    `;

    // 2. Subtract order-level discounts (for orders with order_discount set) proportionally across their items
    const discountedOrders = await tx.$queryRaw<
      Array<{
        orderId: string;
        orderDiscountPaise: bigint;
      }>
    >`
      SELECT
        i.order_id AS "orderId",
        COALESCE((i.totals->>'discountPaise')::bigint, 0)::bigint AS "orderDiscountPaise"
      FROM invoice i
      JOIN pos_order o ON o.tenant_id = ${tenantId}::uuid AND o.id = i.order_id
      WHERE i.tenant_id = ${tenantId}::uuid
        AND i.outlet_id = ANY(${outletIds}::uuid[])
        AND i.business_date >= ${params.fromDate}
        AND i.business_date <= ${params.toDate}
        AND o.order_discount IS NOT NULL
        AND (${params.orderType ?? null}::text IS NULL OR o.order_type::text = ${params.orderType ?? null}::text)
    `;

    const extraDiscountByKey = new Map<string, number>();
    if (discountedOrders.length > 0) {
      const orderIds = discountedOrders.map((d) => d.orderId);
      const discItems = await tx.orderItem.findMany({
        where: { tenantId, orderId: { in: orderIds }, status: 'ACTIVE' },
        include: { menuItem: { include: { category: true } } },
      });
      const itemsByOrder = new Map<string, typeof discItems>();
      for (const it of discItems) {
        const list = itemsByOrder.get(it.orderId) ?? [];
        list.push(it);
        itemsByOrder.set(it.orderId, list);
      }

      for (const d of discountedOrders) {
        const ordItems = itemsByOrder.get(d.orderId) ?? [];
        const lineBases = ordItems.map((it) => {
          const addonsSum = Array.isArray(it.addons)
            ? (it.addons as Array<{ pricePaise?: number }>).reduce(
                (s, a) => s + (a.pricePaise ?? 0),
                0,
              )
            : 0;
          const gross = (it.unitPricePaise + addonsSum) * it.qty;
          const ld = it.lineDiscount as { type?: string; value?: number } | null;
          let lineDisc = 0;
          if (ld?.type === 'PERCENT' && typeof ld.value === 'number') {
            lineDisc = Math.round((gross * ld.value) / 10000);
          } else if (ld?.type === 'AMOUNT' && typeof ld.value === 'number') {
            lineDisc = Math.min(gross, ld.value);
          }
          return { it, afterLine: Math.max(0, gross - lineDisc), lineDisc };
        });

        const totalLineDisc = lineBases.reduce((s, x) => s + x.lineDisc, 0);
        const remainingOrderDisc = Math.max(0, Number(d.orderDiscountPaise) - totalLineDisc);
        const totalAfterLine = lineBases.reduce((s, x) => s + x.afterLine, 0);

        if (remainingOrderDisc > 0 && totalAfterLine > 0) {
          let allocated = 0;
          for (let idx = 0; idx < lineBases.length; idx += 1) {
            const lb = lineBases[idx];
            const share =
              idx === lineBases.length - 1
                ? remainingOrderDisc - allocated
                : Math.round((remainingOrderDisc * lb.afterLine) / totalAfterLine);
            allocated += share;
            if (
              params.categoryId &&
              lb.it.menuItem.categoryId !== params.categoryId
            ) {
              continue;
            }
            const k =
              mode === 'category'
                ? lb.it.menuItem.categoryId
                : `${lb.it.menuItem.categoryId}::${lb.it.itemName}::${lb.it.variantName}`;
            extraDiscountByKey.set(k, (extraDiscountByKey.get(k) ?? 0) + share);
          }
        }
      }
    }

    // 3. Subtract credit note lines issued in [fromDate, toDate] (Rule 41)
    const creditNotes = await tx.$queryRaw<
      Array<{
        lines: unknown;
        orderId: string;
        orderType: string;
        discountPaise: bigint;
        taxablePaise: bigint;
        grossPaise: bigint;
      }>
    >`
      SELECT
        cn.lines AS "lines",
        i.order_id AS "orderId",
        o.order_type::text AS "orderType",
        COALESCE((cn.totals->>'discountPaise')::bigint, 0)::bigint AS "discountPaise",
        COALESCE((cn.totals->>'taxablePaise')::bigint, 0)::bigint AS "taxablePaise",
        COALESCE((cn.totals->>'grossPaise')::bigint, 0)::bigint AS "grossPaise"
      FROM credit_note cn
      JOIN invoice i ON i.tenant_id = ${tenantId}::uuid AND i.id = cn.invoice_id
      JOIN pos_order o ON o.tenant_id = ${tenantId}::uuid AND o.id = i.order_id
      WHERE cn.tenant_id = ${tenantId}::uuid
        AND cn.outlet_id = ANY(${outletIds}::uuid[])
        AND cn.business_date >= ${params.fromDate}
        AND cn.business_date <= ${params.toDate}
        AND (${params.orderType ?? null}::text IS NULL OR o.order_type::text = ${params.orderType ?? null}::text)
    `;

    const cnOrderItemIds = new Set<string>();
    for (const cn of creditNotes) {
      if (Array.isArray(cn.lines)) {
        for (const l of cn.lines as CreditNoteLineJson[]) {
          if (l.orderItemId) cnOrderItemIds.add(l.orderItemId);
        }
      }
    }
    const oiCategoryMap = new Map<string, { categoryId: string; categoryName: string }>();
    if (cnOrderItemIds.size > 0) {
      const oiRows = await tx.orderItem.findMany({
        where: { tenantId, id: { in: [...cnOrderItemIds] } },
        select: {
          id: true,
          menuItem: { select: { categoryId: true, category: { select: { name: true } } } },
        },
      });
      for (const r of oiRows) {
        oiCategoryMap.set(r.id, {
          categoryId: r.menuItem.categoryId,
          categoryName: r.menuItem.category.name,
        });
      }
    }

    const buckets = new Map<
      string,
      {
        categoryId: string;
        categoryName: string;
        itemName: string;
        variantName: string;
        qtySold: number;
        grossPaise: number;
        discountsPaise: number;
        netPaise: number;
      }
    >();

    for (const r of itemAgg) {
      const k =
        mode === 'category'
          ? r.categoryId
          : `${r.categoryId}::${r.itemName}::${r.variantName}`;
      const existing = buckets.get(k) ?? {
        categoryId: r.categoryId,
        categoryName: r.categoryName,
        itemName: r.itemName,
        variantName: r.variantName,
        qtySold: 0,
        grossPaise: 0,
        discountsPaise: 0,
        netPaise: 0,
      };
      const gross = Number(r.grossPaise);
      const extraDisc =
        mode === 'category'
          ? 0
          : extraDiscountByKey.get(`${r.categoryId}::${r.itemName}::${r.variantName}`) ?? 0;
      const disc = Number(r.lineDiscountsPaise) + extraDisc;
      existing.qtySold += r.qtySold;
      existing.grossPaise += gross;
      existing.discountsPaise += disc;
      existing.netPaise += gross - disc;
      buckets.set(k, existing);
    }

    if (mode === 'category') {
      for (const [catId, extraDisc] of extraDiscountByKey.entries()) {
        const b = buckets.get(catId);
        if (b) {
          b.discountsPaise += extraDisc;
          b.netPaise -= extraDisc;
        }
      }
    }

    for (const cn of creditNotes) {
      if (!Array.isArray(cn.lines)) continue;
      const lines = cn.lines as CreditNoteLineJson[];
      const lineGrosses = lines.map((l) => {
        const qty = l.qty ?? 0;
        const unit = l.unitPricePaise ?? 0;
        const addons = Array.isArray(l.addons)
          ? l.addons.reduce((s, a) => s + (a.pricePaise ?? 0), 0)
          : 0;
        return (unit + addons) * qty;
      });
      const sumLineGross = lineGrosses.reduce((s, g) => s + g, 0);
      const cnDiscountTotal = Number(cn.discountPaise);

      for (let i = 0; i < lines.length; i += 1) {
        const l = lines[i];
        const catInfo = l.orderItemId ? oiCategoryMap.get(l.orderItemId) : undefined;
        if (!catInfo) continue;
        if (params.categoryId && catInfo.categoryId !== params.categoryId) continue;

        const k =
          mode === 'category'
            ? catInfo.categoryId
            : `${catInfo.categoryId}::${l.itemName ?? ''}::${l.variantName ?? ''}`;
        const b = buckets.get(k);
        if (!b) continue;

        const qty = l.qty ?? 0;
        const lineGross = lineGrosses[i];
        const lineDisc =
          sumLineGross > 0
            ? Math.round((cnDiscountTotal * lineGross) / sumLineGross)
            : 0;
        b.qtySold -= qty;
        b.grossPaise -= lineGross;
        b.discountsPaise -= lineDisc;
        b.netPaise -= lineGross - lineDisc;
      }
    }

    const list = [...buckets.values()].sort((a, b) => b.netPaise - a.netPaise);
    const totalNet = list.reduce((s, r) => s + r.netPaise, 0);

    const rows: ReportRow[] = list.map((r): ReportRow => {
      const shareBp = totalNet > 0 ? Math.round((r.netPaise * 10_000) / totalNet) : 0;
      if (mode === 'category') {
        return {
          categoryName: r.categoryName,
          qtySold: r.qtySold,
          grossPaise: r.grossPaise,
          discountsPaise: r.discountsPaise,
          netPaise: r.netPaise,
          shareBp,
        };
      }
      return {
        itemName: r.itemName,
        variantName: r.variantName,
        categoryName: r.categoryName,
        qtySold: r.qtySold,
        grossPaise: r.grossPaise,
        discountsPaise: r.discountsPaise,
        netPaise: r.netPaise,
        shareBp,
      };
    });

    const totals: ReportRow =
      mode === 'category'
        ? {
            categoryName: 'Total',
            qtySold: list.reduce((s, r) => s + r.qtySold, 0),
            grossPaise: list.reduce((s, r) => s + r.grossPaise, 0),
            discountsPaise: list.reduce((s, r) => s + r.discountsPaise, 0),
            netPaise: totalNet,
            shareBp: totalNet > 0 ? 10_000 : 0,
          }
        : {
            itemName: 'Total',
            variantName: '',
            categoryName: '',
            qtySold: list.reduce((s, r) => s + r.qtySold, 0),
            grossPaise: list.reduce((s, r) => s + r.grossPaise, 0),
            discountsPaise: list.reduce((s, r) => s + r.discountsPaise, 0),
            netPaise: totalNet,
            shareBp: totalNet > 0 ? 10_000 : 0,
          };

    const columns: ReportColumn[] =
      mode === 'category'
        ? [
            { key: 'categoryName', label: 'Category', type: 'string' },
            { key: 'qtySold', label: 'Qty Sold', type: 'number' },
            { key: 'grossPaise', label: 'Gross Sales', type: 'paise' },
            { key: 'discountsPaise', label: 'Discounts', type: 'paise' },
            { key: 'netPaise', label: 'Net Sales', type: 'paise' },
            { key: 'shareBp', label: 'Share of Sales', type: 'bp' },
          ]
        : [
            { key: 'itemName', label: 'Item Name', type: 'string' },
            { key: 'variantName', label: 'Variant', type: 'string' },
            { key: 'categoryName', label: 'Category', type: 'string' },
            { key: 'qtySold', label: 'Qty Sold', type: 'number' },
            { key: 'grossPaise', label: 'Gross Sales', type: 'paise' },
            { key: 'discountsPaise', label: 'Discounts', type: 'paise' },
            { key: 'netPaise', label: 'Net Sales', type: 'paise' },
            { key: 'shareBp', label: 'Share of Sales', type: 'bp' },
          ];

    return {
      meta: {
        title: mode === 'category' ? 'Category Sales Report' : 'Item Sales Report',
        period: { fromDate: params.fromDate, toDate: params.toDate },
        outlets,
        generatedAt,
        timezone: 'Asia/Kolkata',
      },
      columns,
      rows,
      totals,
    };
  }

  private async buildGstSummaryReport(
    tx: Parameters<Parameters<PrismaService['withTenant']>[1]>[0],
    tenantId: string,
    outlets: ReportOutletMeta[],
    outletIds: string[],
    params: ReportParams,
    generatedAt: string,
  ): Promise<ReportResult> {
    // 1. Tax-rate summary from REGULAR (TAX_INVOICE) invoices and credit notes
    const invoices = await tx.$queryRaw<
      Array<{
        invoiceNumber: string;
        status: string;
        totals: {
          taxSummary?: TaxSummaryEntry[];
          taxablePaise?: number;
          cgstPaise?: number;
          sgstPaise?: number;
          taxPaise?: number;
        };
      }>
    >`
      SELECT
        i.invoice_number AS "invoiceNumber",
        i.status::text AS "status",
        i.totals AS "totals"
      FROM invoice i
      WHERE i.tenant_id = ${tenantId}::uuid
        AND i.outlet_id = ANY(${outletIds}::uuid[])
        AND i.business_date >= ${params.fromDate}
        AND i.business_date <= ${params.toDate}
        AND i.document_type = 'TAX_INVOICE'
      ORDER BY i.issued_at ASC, i.sequence_no ASC
    `;

    const creditNotes = await tx.$queryRaw<
      Array<{
        number: string;
        lines: unknown;
        totals: {
          taxSummary?: TaxSummaryEntry[];
          documentType?: string;
          taxablePaise?: number;
          cgstPaise?: number;
          sgstPaise?: number;
          taxPaise?: number;
        };
      }>
    >`
      SELECT
        cn.number AS "number",
        cn.lines AS "lines",
        cn.totals AS "totals"
      FROM credit_note cn
      WHERE cn.tenant_id = ${tenantId}::uuid
        AND cn.outlet_id = ANY(${outletIds}::uuid[])
        AND cn.business_date >= ${params.fromDate}
        AND cn.business_date <= ${params.toDate}
        AND COALESCE(cn.totals->>'documentType', 'TAX_INVOICE') = 'TAX_INVOICE'
      ORDER BY cn.created_at ASC
    `;

    const rateMap = new Map<
      number,
      {
        rateBp: number;
        rateLabel: string;
        taxablePaise: number;
        cgstPaise: number;
        sgstPaise: number;
        taxPaise: number;
      }
    >();

    const ensureRate = (rateBp: number) => {
      let row = rateMap.get(rateBp);
      if (!row) {
        row = {
          rateBp,
          rateLabel: `${(rateBp / 100).toFixed(rateBp % 100 === 0 ? 0 : 2)}%`,
          taxablePaise: 0,
          cgstPaise: 0,
          sgstPaise: 0,
          taxPaise: 0,
        };
        rateMap.set(rateBp, row);
      }
      return row;
    };

    for (const inv of invoices) {
      if (Array.isArray(inv.totals.taxSummary) && inv.totals.taxSummary.length > 0) {
        for (const t of inv.totals.taxSummary) {
          const r = ensureRate(t.rateBp);
          r.taxablePaise += t.taxablePaise;
          r.cgstPaise += t.cgstPaise;
          r.sgstPaise += t.sgstPaise;
          r.taxPaise += t.taxPaise;
        }
      } else if ((inv.totals.taxablePaise ?? 0) > 0) {
        const r = ensureRate(500);
        r.taxablePaise += inv.totals.taxablePaise ?? 0;
        r.cgstPaise += inv.totals.cgstPaise ?? 0;
        r.sgstPaise += inv.totals.sgstPaise ?? 0;
        r.taxPaise += inv.totals.taxPaise ?? 0;
      }
    }

    for (const cn of creditNotes) {
      if (Array.isArray(cn.totals.taxSummary) && cn.totals.taxSummary.length > 0) {
        for (const t of cn.totals.taxSummary) {
          const r = ensureRate(t.rateBp);
          r.taxablePaise -= t.taxablePaise;
          r.cgstPaise -= t.cgstPaise;
          r.sgstPaise -= t.sgstPaise;
          r.taxPaise -= t.taxPaise;
        }
      } else if ((cn.totals.taxablePaise ?? 0) > 0) {
        const r = ensureRate(500);
        r.taxablePaise -= cn.totals.taxablePaise ?? 0;
        r.cgstPaise -= cn.totals.cgstPaise ?? 0;
        r.sgstPaise -= cn.totals.sgstPaise ?? 0;
        r.taxPaise -= cn.totals.taxPaise ?? 0;
      }
    }

    // 2. HSN-wise summary from order_item on TAX_INVOICE invoices
    const hsnAgg = await tx.$queryRaw<
      Array<{
        hsnCode: string;
        qty: number;
        taxablePaise: bigint;
        taxPaise: bigint;
      }>
    >`
      SELECT
        COALESCE(NULLIF(oi.hsn_code, ''), 'UNSPECIFIED') AS "hsnCode",
        COALESCE(SUM(oi.qty), 0)::int AS "qty",
        COALESCE(
          SUM(
            (oi.unit_price_paise::bigint + COALESCE((
              SELECT SUM((a->>'pricePaise')::bigint)
              FROM jsonb_array_elements(oi.addons) AS a
            ), 0)) * oi.qty
          ),
          0
        )::bigint AS "taxablePaise",
        COALESCE(
          SUM(
            ROUND(
              ((oi.unit_price_paise::bigint + COALESCE((
                SELECT SUM((a->>'pricePaise')::bigint)
                FROM jsonb_array_elements(oi.addons) AS a
              ), 0)) * oi.qty)
              * oi.tax_rate_bp::numeric / 10000.0
            )::bigint
          ),
          0
        )::bigint AS "taxPaise"
      FROM order_item oi
      WHERE oi.tenant_id = ${tenantId}::uuid
        AND oi.outlet_id = ANY(${outletIds}::uuid[])
        AND oi.business_date >= ${params.fromDate}
        AND oi.business_date <= ${params.toDate}
        AND oi.status = 'ACTIVE'
        AND EXISTS (
          SELECT 1
          FROM invoice i
          WHERE i.tenant_id = ${tenantId}::uuid
            AND i.order_id = oi.order_id
            AND i.document_type = 'TAX_INVOICE'
        )
      GROUP BY 1
      ORDER BY "taxablePaise" DESC
    `;

    const hsnMap = new Map<
      string,
      {
        hsnCode: string;
        qty: number;
        taxablePaise: number;
        cgstPaise: number;
        sgstPaise: number;
        taxPaise: number;
      }
    >();

    for (const h of hsnAgg) {
      const tax = Number(h.taxPaise);
      const cgst = Math.floor(tax / 2);
      const sgst = tax - cgst;
      hsnMap.set(h.hsnCode, {
        hsnCode: h.hsnCode,
        qty: h.qty,
        taxablePaise: Number(h.taxablePaise),
        cgstPaise: cgst,
        sgstPaise: sgst,
        taxPaise: tax,
      });
    }

    // Subtract credit-note lines from HSN summary
    const cnItemIds = new Set<string>();
    for (const cn of creditNotes) {
      if (Array.isArray(cn.lines)) {
        for (const l of cn.lines as CreditNoteLineJson[]) {
          if (l.orderItemId) cnItemIds.add(l.orderItemId);
        }
      }
    }
    const oiHsnMap = new Map<string, string>();
    if (cnItemIds.size > 0) {
      const oiRows = await tx.orderItem.findMany({
        where: { tenantId, id: { in: [...cnItemIds] } },
        select: { id: true, hsnCode: true },
      });
      for (const r of oiRows) {
        oiHsnMap.set(r.id, r.hsnCode && r.hsnCode.trim() ? r.hsnCode.trim() : 'UNSPECIFIED');
      }
    }
    for (const cn of creditNotes) {
      if (!Array.isArray(cn.lines)) continue;
      for (const l of cn.lines as CreditNoteLineJson[]) {
        const hsn = (l.orderItemId ? oiHsnMap.get(l.orderItemId) : undefined) ?? 'UNSPECIFIED';
        const entry = hsnMap.get(hsn);
        if (!entry) continue;
        const qty = l.qty ?? 0;
        const addons = Array.isArray(l.addons)
          ? l.addons.reduce((s, a) => s + (a.pricePaise ?? 0), 0)
          : 0;
        const lineTaxable = ((l.unitPricePaise ?? 0) + addons) * qty;
        const lineTax = Math.round((lineTaxable * (l.taxRateBp ?? 0)) / 10_000);
        const cgst = Math.floor(lineTax / 2);
        const sgst = lineTax - cgst;
        entry.qty -= qty;
        entry.taxablePaise -= lineTaxable;
        entry.cgstPaise -= cgst;
        entry.sgstPaise -= sgst;
        entry.taxPaise -= lineTax;
      }
    }

    const rateRows: ReportRow[] = [...rateMap.values()]
      .sort((a, b) => a.rateBp - b.rateBp)
      .map((r) => ({ ...r }));

    const totals: ReportRow = {
      rateBp: 0,
      rateLabel: 'Total',
      taxablePaise: rateRows.reduce((s, r) => s + Number(r.taxablePaise), 0),
      cgstPaise: rateRows.reduce((s, r) => s + Number(r.cgstPaise), 0),
      sgstPaise: rateRows.reduce((s, r) => s + Number(r.sgstPaise), 0),
      taxPaise: rateRows.reduce((s, r) => s + Number(r.taxPaise), 0),
    };

    const documentSummary = {
      firstInvoiceNumber: invoices[0]?.invoiceNumber ?? null,
      lastInvoiceNumber: invoices[invoices.length - 1]?.invoiceNumber ?? null,
      totalIssued: invoices.length,
      cancelledCount: invoices.filter((i) => i.status === 'CANCELLED').length,
      firstCreditNoteNumber: creditNotes[0]?.number ?? null,
      lastCreditNoteNumber: creditNotes[creditNotes.length - 1]?.number ?? null,
      totalCreditNotes: creditNotes.length,
    };

    return {
      meta: {
        title: 'GST Summary Report',
        subtitle: 'For your accountant',
        disclaimer: 'Note: Your CA should confirm the format for GST returns.',
        period: { fromDate: params.fromDate, toDate: params.toDate },
        outlets,
        generatedAt,
        timezone: 'Asia/Kolkata',
      },
      columns: [
        { key: 'rateLabel', label: 'GST Rate', type: 'string' },
        { key: 'taxablePaise', label: 'Taxable Value', type: 'paise' },
        { key: 'cgstPaise', label: 'CGST', type: 'paise' },
        { key: 'sgstPaise', label: 'SGST', type: 'paise' },
        { key: 'taxPaise', label: 'Total Tax', type: 'paise' },
      ],
      rows: rateRows,
      totals,
      sections: {
        rateSummary: rateRows,
        hsnSummary: [...hsnMap.values()],
        documentSummary,
      },
    };
  }

  private async buildHourlySalesReport(
    tx: Parameters<Parameters<PrismaService['withTenant']>[1]>[0],
    tenantId: string,
    outlets: ReportOutletMeta[],
    outletIds: string[],
    params: ReportParams,
    generatedAt: string,
  ): Promise<ReportResult> {
    const startMs = Date.parse(`${params.fromDate}T00:00:00.000Z`);
    const endMs = Date.parse(`${params.toDate}T00:00:00.000Z`);
    const days = Math.max(1, Math.round((endMs - startMs) / 86_400_000) + 1);

    const invAgg = await tx.$queryRaw<
      Array<{ hourIst: number; bills: number; netSalesPaise: bigint }>
    >`
      SELECT
        EXTRACT(HOUR FROM ((i.issued_at AT TIME ZONE 'UTC') + INTERVAL '330 minutes'))::int AS "hourIst",
        COUNT(*)::int AS "bills",
        COALESCE(SUM((i.totals->>'taxablePaise')::bigint), 0)::bigint AS "netSalesPaise"
      FROM invoice i
      WHERE i.tenant_id = ${tenantId}::uuid
        AND i.outlet_id = ANY(${outletIds}::uuid[])
        AND i.business_date >= ${params.fromDate}
        AND i.business_date <= ${params.toDate}
      GROUP BY 1
    `;

    const cnAgg = await tx.$queryRaw<
      Array<{ hourIst: number; netSalesPaise: bigint }>
    >`
      SELECT
        EXTRACT(HOUR FROM ((cn.created_at AT TIME ZONE 'UTC') + INTERVAL '330 minutes'))::int AS "hourIst",
        COALESCE(SUM((cn.totals->>'taxablePaise')::bigint), 0)::bigint AS "netSalesPaise"
      FROM credit_note cn
      WHERE cn.tenant_id = ${tenantId}::uuid
        AND cn.outlet_id = ANY(${outletIds}::uuid[])
        AND cn.business_date >= ${params.fromDate}
        AND cn.business_date <= ${params.toDate}
      GROUP BY 1
    `;

    const hours = Array.from({ length: 24 }, (_, h) => ({
      hourIst: h,
      hourLabel: `${String(h).padStart(2, '0')}:00`,
      bills: 0,
      netSalesPaise: 0,
      avgBills: 0,
      avgNetSalesPaise: 0,
    }));

    for (const r of invAgg) {
      if (r.hourIst >= 0 && r.hourIst <= 23) {
        hours[r.hourIst].bills += r.bills;
        hours[r.hourIst].netSalesPaise += Number(r.netSalesPaise);
      }
    }
    for (const cn of cnAgg) {
      if (cn.hourIst >= 0 && cn.hourIst <= 23) {
        hours[cn.hourIst].netSalesPaise -= Number(cn.netSalesPaise);
      }
    }

    const rows: ReportRow[] = hours.map((h) => ({
      hourIst: h.hourIst,
      hourLabel: h.hourLabel,
      bills: h.bills,
      netSalesPaise: h.netSalesPaise,
      avgBills: Number((h.bills / days).toFixed(2)),
      avgNetSalesPaise: Math.round(h.netSalesPaise / days),
    }));

    const totalBills = hours.reduce((s, h) => s + h.bills, 0);
    const totalNet = hours.reduce((s, h) => s + h.netSalesPaise, 0);
    const totals: ReportRow = {
      hourIst: -1,
      hourLabel: 'Total',
      bills: totalBills,
      netSalesPaise: totalNet,
      avgBills: Number((totalBills / days).toFixed(2)),
      avgNetSalesPaise: Math.round(totalNet / days),
    };

    return {
      meta: {
        title: 'Hourly Sales Report (IST)',
        period: { fromDate: params.fromDate, toDate: params.toDate },
        outlets,
        generatedAt,
        timezone: 'Asia/Kolkata',
      },
      columns: [
        { key: 'hourLabel', label: 'Hour (IST)', type: 'string' },
        { key: 'bills', label: 'Bills', type: 'number' },
        { key: 'netSalesPaise', label: 'Net Sales', type: 'paise' },
        { key: 'avgBills', label: 'Avg Bills / Day', type: 'number' },
        { key: 'avgNetSalesPaise', label: 'Avg Net Sales / Day', type: 'paise' },
      ],
      rows,
      totals,
    };
  }

  private async buildDiscountsAndVoidsReport(
    tx: Parameters<Parameters<PrismaService['withTenant']>[1]>[0],
    tenantId: string,
    outlets: ReportOutletMeta[],
    outletIds: string[],
    params: ReportParams,
    generatedAt: string,
  ): Promise<ReportResult> {
    // 1. Voids from order_item (status = 'VOIDED')
    const voidRows = await tx.$queryRaw<
      Array<{
        businessDate: string;
        orderNumber: number;
        itemName: string;
        variantName: string;
        amountPaise: bigint;
        reason: string | null;
        performedBy: string | null;
        approvedBy: string | null;
      }>
    >`
      SELECT
        oi.business_date AS "businessDate",
        o.order_number AS "orderNumber",
        oi.item_name AS "itemName",
        oi.variant_name AS "variantName",
        (
          (oi.unit_price_paise::bigint + COALESCE((
            SELECT SUM((a->>'pricePaise')::bigint)
            FROM jsonb_array_elements(oi.addons) AS a
          ), 0)) * oi.qty
        )::bigint AS "amountPaise",
        oi.void_reason AS "reason",
        voider.name AS "performedBy",
        approver.name AS "approvedBy"
      FROM order_item oi
      JOIN pos_order o ON o.tenant_id = ${tenantId}::uuid AND o.id = oi.order_id
      LEFT JOIN app_user voider ON voider.tenant_id = ${tenantId}::uuid AND voider.id = oi.voided_by
      LEFT JOIN approval ap ON ap.tenant_id = ${tenantId}::uuid AND ap.id = oi.approval_id
      LEFT JOIN app_user approver ON approver.tenant_id = ${tenantId}::uuid AND approver.id = ap.approved_by
      WHERE oi.tenant_id = ${tenantId}::uuid
        AND oi.outlet_id = ANY(${outletIds}::uuid[])
        AND oi.business_date >= ${params.fromDate}
        AND oi.business_date <= ${params.toDate}
        AND oi.status = 'VOIDED'
      ORDER BY oi.business_date ASC, o.order_number ASC
    `;

    // 2. Discounts from issued invoices with discountPaise > 0 (enriched with ORDER_DISCOUNT_APPLIED audit_log & approval)
    const discountOrders = await tx.$queryRaw<
      Array<{
        orderId: string;
        businessDate: string;
        orderNumber: number;
        discountPaise: bigint;
        creatorName: string;
        auditReason: string | null;
        auditActorName: string | null;
        auditApproverName: string | null;
      }>
    >`
      SELECT
        o.id::text AS "orderId",
        i.business_date AS "businessDate",
        o.order_number AS "orderNumber",
        COALESCE((i.totals->>'discountPaise')::bigint, 0)::bigint AS "discountPaise",
        creator.name AS "creatorName",
        al.metadata->>'reason' AS "auditReason",
        actor.name AS "auditActorName",
        approver.name AS "auditApproverName"
      FROM invoice i
      JOIN pos_order o ON o.tenant_id = ${tenantId}::uuid AND o.id = i.order_id
      JOIN app_user creator ON creator.tenant_id = ${tenantId}::uuid AND creator.id = o.created_by
      LEFT JOIN LATERAL (
        SELECT user_id, metadata
        FROM audit_log
        WHERE tenant_id = ${tenantId}::uuid
          AND action = 'ORDER_DISCOUNT_APPLIED'
          AND entity_id = o.id::text
        ORDER BY created_at DESC
        LIMIT 1
      ) al ON true
      LEFT JOIN app_user actor ON actor.tenant_id = ${tenantId}::uuid AND actor.id = al.user_id
      LEFT JOIN app_user approver ON approver.tenant_id = ${tenantId}::uuid
        AND approver.id = NULLIF(al.metadata->>'approvedBy', '')::uuid
      WHERE i.tenant_id = ${tenantId}::uuid
        AND i.outlet_id = ANY(${outletIds}::uuid[])
        AND i.business_date >= ${params.fromDate}
        AND i.business_date <= ${params.toDate}
        AND COALESCE((i.totals->>'discountPaise')::bigint, 0) > 0
      ORDER BY i.business_date ASC, o.order_number ASC
    `;

    const rows: ReportRow[] = [];
    for (const d of discountOrders) {
      rows.push({
        kind: 'DISCOUNT',
        businessDate: d.businessDate,
        orderNumber: d.orderNumber,
        itemName: 'Order Bill',
        amountPaise: Number(d.discountPaise),
        reason: d.auditReason ?? '-',
        performedBy: d.auditActorName ?? d.creatorName,
        approvedBy: d.auditApproverName ?? '-',
      });
    }
    for (const v of voidRows) {
      rows.push({
        kind: 'VOID',
        businessDate: v.businessDate,
        orderNumber: v.orderNumber,
        itemName: `${v.itemName} (${v.variantName})`,
        amountPaise: Number(v.amountPaise),
        reason: v.reason ?? '-',
        performedBy: v.performedBy ?? '-',
        approvedBy: v.approvedBy ?? '-',
      });
    }

    rows.sort((a, b) => {
      const dc = String(a.businessDate).localeCompare(String(b.businessDate));
      if (dc !== 0) return dc;
      return Number(a.orderNumber) - Number(b.orderNumber);
    });

    const totals: ReportRow = {
      kind: 'Total',
      businessDate: '',
      orderNumber: rows.length,
      itemName: '',
      amountPaise: rows.reduce((s, r) => s + Number(r.amountPaise), 0),
      reason: '',
      performedBy: '',
      approvedBy: '',
    };

    return {
      meta: {
        title: 'Discounts and Voids Report',
        period: { fromDate: params.fromDate, toDate: params.toDate },
        outlets,
        generatedAt,
        timezone: 'Asia/Kolkata',
      },
      columns: [
        { key: 'kind', label: 'Type', type: 'string' },
        { key: 'businessDate', label: 'Business Date', type: 'string' },
        { key: 'orderNumber', label: 'Order #', type: 'number' },
        { key: 'itemName', label: 'Item', type: 'string' },
        { key: 'amountPaise', label: 'Amount', type: 'paise' },
        { key: 'reason', label: 'Reason', type: 'string' },
        { key: 'performedBy', label: 'Done By', type: 'string' },
        { key: 'approvedBy', label: 'Approved By', type: 'string' },
      ],
      rows,
      totals,
    };
  }

  private async buildCancellationsReport(
    tx: Parameters<Parameters<PrismaService['withTenant']>[1]>[0],
    tenantId: string,
    outlets: ReportOutletMeta[],
    outletIds: string[],
    params: ReportParams,
    generatedAt: string,
  ): Promise<ReportResult> {
    const cnRows = await tx.$queryRaw<
      Array<{
        businessDate: string;
        number: string;
        invoiceNumber: string;
        invoiceStatus: string;
        amountPaise: bigint;
        refundMethod: string;
        reason: string;
        createdBy: string;
        approvedBy: string | null;
      }>
    >`
      SELECT
        cn.business_date AS "businessDate",
        cn.number AS "number",
        i.invoice_number AS "invoiceNumber",
        i.status::text AS "invoiceStatus",
        COALESCE((cn.totals->>'grandTotalPaise')::bigint, 0)::bigint AS "amountPaise",
        cn.refund_method::text AS "refundMethod",
        cn.reason AS "reason",
        creator.name AS "createdBy",
        approver.name AS "approvedBy"
      FROM credit_note cn
      JOIN invoice i ON i.tenant_id = ${tenantId}::uuid AND i.id = cn.invoice_id
      JOIN app_user creator ON creator.tenant_id = ${tenantId}::uuid AND creator.id = cn.created_by
      LEFT JOIN approval ap ON ap.tenant_id = ${tenantId}::uuid AND ap.id = cn.approval_id
      LEFT JOIN app_user approver ON approver.tenant_id = ${tenantId}::uuid AND approver.id = ap.approved_by
      WHERE cn.tenant_id = ${tenantId}::uuid
        AND cn.outlet_id = ANY(${outletIds}::uuid[])
        AND cn.business_date >= ${params.fromDate}
        AND cn.business_date <= ${params.toDate}
      ORDER BY cn.business_date ASC, cn.created_at ASC
    `;

    const rows: ReportRow[] = cnRows.map((r) => ({
      businessDate: r.businessDate,
      number: r.number,
      invoiceNumber: r.invoiceNumber,
      type: r.invoiceStatus === 'CANCELLED' ? 'CANCELLED_BILL' : 'CREDIT_NOTE',
      amountPaise: Number(r.amountPaise),
      refundMethod: r.refundMethod,
      reason: r.reason,
      createdBy: r.createdBy,
      approvedBy: r.approvedBy ?? '-',
    }));

    const totals: ReportRow = {
      businessDate: 'Total',
      number: String(rows.length),
      invoiceNumber: '',
      type: '',
      amountPaise: rows.reduce((s, r) => s + Number(r.amountPaise), 0),
      refundMethod: '',
      reason: '',
      createdBy: '',
      approvedBy: '',
    };

    return {
      meta: {
        title: 'Cancellations & Credit Notes Report',
        period: { fromDate: params.fromDate, toDate: params.toDate },
        outlets,
        generatedAt,
        timezone: 'Asia/Kolkata',
      },
      columns: [
        { key: 'businessDate', label: 'Business Date', type: 'string' },
        { key: 'number', label: 'Credit Note #', type: 'string' },
        { key: 'invoiceNumber', label: 'Invoice #', type: 'string' },
        { key: 'type', label: 'Type', type: 'string' },
        { key: 'amountPaise', label: 'Amount', type: 'paise' },
        { key: 'refundMethod', label: 'Refund Method', type: 'string' },
        { key: 'reason', label: 'Reason', type: 'string' },
        { key: 'createdBy', label: 'Created By', type: 'string' },
        { key: 'approvedBy', label: 'Approved By', type: 'string' },
      ],
      rows,
      totals,
    };
  }

  private async buildStaffSalesReport(
    tx: Parameters<Parameters<PrismaService['withTenant']>[1]>[0],
    tenantId: string,
    outlets: ReportOutletMeta[],
    outletIds: string[],
    params: ReportParams,
    generatedAt: string,
  ): Promise<ReportResult> {
    const invAgg = await tx.$queryRaw<
      Array<{
        staffId: string;
        staffName: string;
        bills: number;
        netSalesPaise: bigint;
        discountsGivenPaise: bigint;
      }>
    >`
      SELECT
        u.id::text AS "staffId",
        u.name AS "staffName",
        COUNT(*)::int AS "bills",
        COALESCE(SUM((i.totals->>'taxablePaise')::bigint), 0)::bigint AS "netSalesPaise",
        COALESCE(SUM((i.totals->>'discountPaise')::bigint), 0)::bigint AS "discountsGivenPaise"
      FROM invoice i
      JOIN pos_order o ON o.tenant_id = ${tenantId}::uuid AND o.id = i.order_id
      JOIN app_user u ON u.tenant_id = ${tenantId}::uuid AND u.id = o.created_by
      WHERE i.tenant_id = ${tenantId}::uuid
        AND i.outlet_id = ANY(${outletIds}::uuid[])
        AND i.business_date >= ${params.fromDate}
        AND i.business_date <= ${params.toDate}
      GROUP BY u.id, u.name
    `;

    const cnAgg = await tx.$queryRaw<
      Array<{
        staffId: string;
        staffName: string;
        netSalesPaise: bigint;
        discountsGivenPaise: bigint;
      }>
    >`
      SELECT
        u.id::text AS "staffId",
        u.name AS "staffName",
        COALESCE(SUM((cn.totals->>'taxablePaise')::bigint), 0)::bigint AS "netSalesPaise",
        COALESCE(SUM((cn.totals->>'discountPaise')::bigint), 0)::bigint AS "discountsGivenPaise"
      FROM credit_note cn
      JOIN invoice i ON i.tenant_id = ${tenantId}::uuid AND i.id = cn.invoice_id
      JOIN pos_order o ON o.tenant_id = ${tenantId}::uuid AND o.id = i.order_id
      JOIN app_user u ON u.tenant_id = ${tenantId}::uuid AND u.id = o.created_by
      WHERE cn.tenant_id = ${tenantId}::uuid
        AND cn.outlet_id = ANY(${outletIds}::uuid[])
        AND cn.business_date >= ${params.fromDate}
        AND cn.business_date <= ${params.toDate}
      GROUP BY u.id, u.name
    `;

    const map = new Map<
      string,
      {
        staffName: string;
        bills: number;
        netSalesPaise: number;
        discountsGivenPaise: number;
      }
    >();

    for (const r of invAgg) {
      map.set(r.staffId, {
        staffName: r.staffName,
        bills: r.bills,
        netSalesPaise: Number(r.netSalesPaise),
        discountsGivenPaise: Number(r.discountsGivenPaise),
      });
    }
    for (const cn of cnAgg) {
      const entry = map.get(cn.staffId) ?? {
        staffName: cn.staffName,
        bills: 0,
        netSalesPaise: 0,
        discountsGivenPaise: 0,
      };
      entry.netSalesPaise -= Number(cn.netSalesPaise);
      entry.discountsGivenPaise -= Number(cn.discountsGivenPaise);
      map.set(cn.staffId, entry);
    }

    const rows: ReportRow[] = [...map.values()]
      .sort((a, b) => b.netSalesPaise - a.netSalesPaise)
      .map((r) => ({
        staffName: r.staffName,
        bills: r.bills,
        netSalesPaise: r.netSalesPaise,
        averageBillPaise: r.bills > 0 ? Math.round(r.netSalesPaise / r.bills) : 0,
        discountsGivenPaise: r.discountsGivenPaise,
      }));

    const totalBills = rows.reduce((s, r) => s + Number(r.bills), 0);
    const totalNet = rows.reduce((s, r) => s + Number(r.netSalesPaise), 0);
    const totals: ReportRow = {
      staffName: 'Total',
      bills: totalBills,
      netSalesPaise: totalNet,
      averageBillPaise: totalBills > 0 ? Math.round(totalNet / totalBills) : 0,
      discountsGivenPaise: rows.reduce((s, r) => s + Number(r.discountsGivenPaise), 0),
    };

    return {
      meta: {
        title: 'Staff Sales Report',
        period: { fromDate: params.fromDate, toDate: params.toDate },
        outlets,
        generatedAt,
        timezone: 'Asia/Kolkata',
      },
      columns: [
        { key: 'staffName', label: 'Staff Member', type: 'string' },
        { key: 'bills', label: 'Bills', type: 'number' },
        { key: 'netSalesPaise', label: 'Net Sales', type: 'paise' },
        { key: 'averageBillPaise', label: 'Avg Bill', type: 'paise' },
        { key: 'discountsGivenPaise', label: 'Discounts Given', type: 'paise' },
      ],
      rows,
      totals,
    };
  }

  private async buildOrderTypesReport(
    tx: Parameters<Parameters<PrismaService['withTenant']>[1]>[0],
    tenantId: string,
    outlets: ReportOutletMeta[],
    outletIds: string[],
    params: ReportParams,
    generatedAt: string,
  ): Promise<ReportResult> {
    const invAgg = await tx.$queryRaw<
      Array<{
        orderType: string;
        aggregator: string | null;
        bills: number;
        netSalesPaise: bigint;
      }>
    >`
      SELECT
        o.order_type::text AS "orderType",
        o.aggregator::text AS "aggregator",
        COUNT(*)::int AS "bills",
        COALESCE(SUM((i.totals->>'taxablePaise')::bigint), 0)::bigint AS "netSalesPaise"
      FROM invoice i
      JOIN pos_order o ON o.tenant_id = ${tenantId}::uuid AND o.id = i.order_id
      WHERE i.tenant_id = ${tenantId}::uuid
        AND i.outlet_id = ANY(${outletIds}::uuid[])
        AND i.business_date >= ${params.fromDate}
        AND i.business_date <= ${params.toDate}
      GROUP BY 1, 2
    `;

    const cnAgg = await tx.$queryRaw<
      Array<{
        orderType: string;
        aggregator: string | null;
        netSalesPaise: bigint;
      }>
    >`
      SELECT
        o.order_type::text AS "orderType",
        o.aggregator::text AS "aggregator",
        COALESCE(SUM((cn.totals->>'taxablePaise')::bigint), 0)::bigint AS "netSalesPaise"
      FROM credit_note cn
      JOIN invoice i ON i.tenant_id = ${tenantId}::uuid AND i.id = cn.invoice_id
      JOIN pos_order o ON o.tenant_id = ${tenantId}::uuid AND o.id = i.order_id
      WHERE cn.tenant_id = ${tenantId}::uuid
        AND cn.outlet_id = ANY(${outletIds}::uuid[])
        AND cn.business_date >= ${params.fromDate}
        AND cn.business_date <= ${params.toDate}
      GROUP BY 1, 2
    `;

    const labelFor = (orderType: string, aggregator: string | null) =>
      aggregator ? `ONLINE (${aggregator})` : orderType;

    const map = new Map<
      string,
      { channelLabel: string; bills: number; netSalesPaise: number }
    >();

    for (const r of invAgg) {
      const k = labelFor(r.orderType, r.aggregator);
      const entry = map.get(k) ?? { channelLabel: k, bills: 0, netSalesPaise: 0 };
      entry.bills += r.bills;
      entry.netSalesPaise += Number(r.netSalesPaise);
      map.set(k, entry);
    }
    for (const cn of cnAgg) {
      const k = labelFor(cn.orderType, cn.aggregator);
      const entry = map.get(k) ?? { channelLabel: k, bills: 0, netSalesPaise: 0 };
      entry.netSalesPaise -= Number(cn.netSalesPaise);
      map.set(k, entry);
    }

    const rows: ReportRow[] = [...map.values()]
      .sort((a, b) => b.netSalesPaise - a.netSalesPaise)
      .map((r) => ({
        channelLabel: r.channelLabel,
        bills: r.bills,
        netSalesPaise: r.netSalesPaise,
        averageBillPaise: r.bills > 0 ? Math.round(r.netSalesPaise / r.bills) : 0,
      }));

    const totalBills = rows.reduce((s, r) => s + Number(r.bills), 0);
    const totalNet = rows.reduce((s, r) => s + Number(r.netSalesPaise), 0);
    const totals: ReportRow = {
      channelLabel: 'Total',
      bills: totalBills,
      netSalesPaise: totalNet,
      averageBillPaise: totalBills > 0 ? Math.round(totalNet / totalBills) : 0,
    };

    return {
      meta: {
        title: 'Order Types Report',
        period: { fromDate: params.fromDate, toDate: params.toDate },
        outlets,
        generatedAt,
        timezone: 'Asia/Kolkata',
      },
      columns: [
        { key: 'channelLabel', label: 'Order Type / Aggregator', type: 'string' },
        { key: 'bills', label: 'Bills', type: 'number' },
        { key: 'netSalesPaise', label: 'Net Sales', type: 'paise' },
        { key: 'averageBillPaise', label: 'Avg Bill', type: 'paise' },
      ],
      rows,
      totals,
    };
  }

  private async buildDayCloseHistoryReport(
    tx: Parameters<Parameters<PrismaService['withTenant']>[1]>[0],
    tenantId: string,
    outlets: ReportOutletMeta[],
    outletIds: string[],
    params: ReportParams,
    generatedAt: string,
  ): Promise<ReportResult> {
    const sessions = await tx.$queryRaw<
      Array<{
        businessDate: string;
        outletName: string;
        openedByName: string;
        closedByName: string | null;
        expectedCashPaise: number | null;
        countedCashPaise: number | null;
        differencePaise: number | null;
        differenceReason: string | null;
      }>
    >`
      SELECT
        ds.business_date AS "businessDate",
        o.name AS "outletName",
        opener.name AS "openedByName",
        closer.name AS "closedByName",
        ds.expected_cash_paise AS "expectedCashPaise",
        ds.counted_cash_paise AS "countedCashPaise",
        ds.difference_paise AS "differencePaise",
        ds.difference_reason AS "differenceReason"
      FROM day_session ds
      JOIN outlet o ON o.tenant_id = ${tenantId}::uuid AND o.id = ds.outlet_id
      JOIN app_user opener ON opener.tenant_id = ${tenantId}::uuid AND opener.id = ds.opened_by
      LEFT JOIN app_user closer ON closer.tenant_id = ${tenantId}::uuid AND closer.id = ds.closed_by
      WHERE ds.tenant_id = ${tenantId}::uuid
        AND ds.outlet_id = ANY(${outletIds}::uuid[])
        AND ds.status = 'CLOSED'
        AND ds.business_date >= ${params.fromDate}
        AND ds.business_date <= ${params.toDate}
      ORDER BY ds.business_date ASC, o.name ASC
    `;

    const rows: ReportRow[] = sessions.map((s) => ({
      businessDate: s.businessDate,
      outletName: s.outletName,
      openedByName: s.openedByName,
      closedByName: s.closedByName ?? '-',
      expectedCashPaise: s.expectedCashPaise ?? 0,
      countedCashPaise: s.countedCashPaise ?? 0,
      differencePaise: s.differencePaise ?? 0,
      differenceReason: s.differenceReason ?? '-',
    }));

    const totals: ReportRow = {
      businessDate: 'Total',
      outletName: String(rows.length),
      openedByName: '',
      closedByName: '',
      expectedCashPaise: rows.reduce((s, r) => s + Number(r.expectedCashPaise), 0),
      countedCashPaise: rows.reduce((s, r) => s + Number(r.countedCashPaise), 0),
      differencePaise: rows.reduce((s, r) => s + Number(r.differencePaise), 0),
      differenceReason: '',
    };

    return {
      meta: {
        title: 'Day Close History Report',
        period: { fromDate: params.fromDate, toDate: params.toDate },
        outlets,
        generatedAt,
        timezone: 'Asia/Kolkata',
      },
      columns: [
        { key: 'businessDate', label: 'Business Date', type: 'string' },
        { key: 'outletName', label: 'Outlet', type: 'string' },
        { key: 'openedByName', label: 'Opened By', type: 'string' },
        { key: 'closedByName', label: 'Closed By', type: 'string' },
        { key: 'expectedCashPaise', label: 'Expected Cash', type: 'paise' },
        { key: 'countedCashPaise', label: 'Counted Cash', type: 'paise' },
        { key: 'differencePaise', label: 'Difference', type: 'paise' },
        { key: 'differenceReason', label: 'Reason', type: 'string' },
      ],
      rows,
      totals,
    };
  }
}
