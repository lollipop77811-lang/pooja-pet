import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  SalaryDayDivisor,
  SalaryPayType,
  SalarySheetStatus,
  type Prisma,
} from '@prisma/client';
import ExcelJS from 'exceljs';
import {
  AttendanceService,
  computeShiftWindowUtc,
  getWeekdayFromYmd,
  parseThresholds,
} from '../attendance/attendance.service.js';
import { AuditService } from '../audit/audit.service.js';
import { sanitizeSpreadsheetCell } from '../reports/report-export.util.js';
import type { AuthenticatedUser } from '../auth/decorators/current-user.decorator.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { renderReportHtmlToPdf } from '../reports/report-export.util.js';
import type {
  CreateSalaryAdvanceDto,
  CreateSalarySheetDto,
  CreateSalaryStructureDto,
  ListSalaryAdvancesQueryDto,
  ListSalarySheetsQueryDto,
  ListSalaryStructuresQueryDto,
  MarkSalaryLinePaidDto,
  ReopenSalarySheetDto,
  UpdateSalaryAdvanceDto,
  UpdateSalaryLineDto,
  UpdateSalaryStructureDto,
} from './dto/payroll.dto.js';

export function roundHalfUpDiv(numerator: number, denominator: number): number {
  if (denominator <= 0 || numerator <= 0) return 0;
  const n = BigInt(numerator);
  const d = BigInt(denominator);
  return Number((n * 2n + d) / (2n * d));
}

function formatPaise(paise: number): string {
  const neg = paise < 0;
  const abs = Math.abs(paise);
  const rupees = Math.floor(abs / 100);
  const rem = String(abs % 100).padStart(2, '0');
  return `${neg ? '-' : ''}Rs.${rupees}.${rem}`;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function escapePdfText(text: string): string {
  return text
    .replace(/[^\x20-\x7E]/g, ' ')
    .replaceAll('\\', '\\\\')
    .replaceAll('(', '\\(')
    .replaceAll(')', '\\)');
}

function renderPayslipPdf(lines: Array<{ text: string; bold?: boolean }>): Buffer {
  const streamOps: string[] = ['BT'];
  let y = 760;
  for (const line of lines) {
    const font = line.bold ? '/F2' : '/F1';
    streamOps.push(
      `${font} 9 Tf 1 0 0 1 36 ${y} Tm (${escapePdfText(line.text)}) Tj`,
    );
    y -= 16;
  }
  streamOps.push('ET');
  const streamStr = streamOps.join('\n');

  const objects: string[] = [];
  objects[1] = '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n';
  objects[2] = '2 0 obj\n<< /Type /Pages /Kids [5 0 R] /Count 1 >>\nendobj\n';
  objects[3] =
    '3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>\nendobj\n';
  objects[4] =
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold >>\nendobj\n';
  objects[5] =
    '5 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents 6 0 R >>\nendobj\n';
  objects[6] =
    `6 0 obj\n<< /Length ${Buffer.byteLength(streamStr, 'ascii')} >>\nstream\n${streamStr}\nendstream\nendobj\n`;

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (let id = 1; id < objects.length; id += 1) {
    offsets[id] = Buffer.byteLength(pdf, 'ascii');
    pdf += objects[id];
  }
  const xrefOffset = Buffer.byteLength(pdf, 'ascii');
  pdf += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let id = 1; id < objects.length; id += 1) {
    pdf += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, 'ascii');
}

interface AdvanceAllocation {
  advanceId: string;
  amountPaise: number;
}

interface LineBreakdown {
  daysInMonth: number;
  workedMinutes: number;
  overtimeMinutes: number;
  segments: Array<{
    structureId: string;
    effectiveFrom: string;
    payType: SalaryPayType;
    dayDivisor: SalaryDayDivisor;
    amountPaise: number;
    halfDayUnits: number;
    overtimeMinutes: number;
    grossPaise: number;
    overtimePaise: number;
  }>;
  advancePlan: AdvanceAllocation[];
}

@Injectable()
export class PayrollService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly attendanceService: AttendanceService,
  ) {}

  // ======================== SALARY STRUCTURES ========================

  async listSalaryStructures(
    user: AuthenticatedUser,
    query: ListSalaryStructuresQueryDto,
  ) {
    return this.prisma.withTenant(user.tenantId, (tx) =>
      tx.salaryStructure.findMany({
        where: {
          tenantId: user.tenantId,
          archivedAt: null,
          ...(query.userId ? { userId: query.userId } : {}),
        },
        include: {
          user: { select: { id: true, name: true, username: true } },
        },
        orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
      }),
    );
  }

  async createSalaryStructure(
    user: AuthenticatedUser,
    dto: CreateSalaryStructureDto,
    ip: string,
  ) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const targetUser = await tx.appUser.findFirst({
        where: { id: dto.userId, tenantId: user.tenantId, archivedAt: null },
      });
      if (!targetUser) {
        throw new NotFoundException('Staff member not found');
      }

      const created = await tx.salaryStructure.create({
        data: {
          tenantId: user.tenantId,
          userId: dto.userId,
          effectiveFrom: dto.effectiveFrom,
          payType: dto.payType,
          amountPaise: dto.amountPaise,
          overtimeRatePaisePerHour: dto.overtimeRatePaisePerHour ?? null,
          dayDivisor: dto.dayDivisor ?? SalaryDayDivisor.CALENDAR_DAYS,
          notes: dto.notes ?? null,
        },
      });

      await this.auditService.record({
        tx,
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'SALARY_STRUCTURE_CREATED',
        entityType: 'salary_structure',
        entityId: created.id,
        ip,
        metadata: {
          staffUserId: dto.userId,
          effectiveFrom: dto.effectiveFrom,
          payType: dto.payType,
          amountPaise: dto.amountPaise,
        },
      });

      return created;
    });
  }

  async updateSalaryStructure(
    user: AuthenticatedUser,
    id: string,
    dto: UpdateSalaryStructureDto,
    ip: string,
  ) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const existing = await tx.salaryStructure.findFirst({
        where: { id, tenantId: user.tenantId, archivedAt: null },
      });
      if (!existing) {
        throw new NotFoundException('Salary structure not found');
      }

      const updated = await tx.salaryStructure.update({
        where: { id },
        data: {
          effectiveFrom: dto.effectiveFrom ?? existing.effectiveFrom,
          payType: dto.payType ?? existing.payType,
          amountPaise: dto.amountPaise ?? existing.amountPaise,
          overtimeRatePaisePerHour:
            dto.overtimeRatePaisePerHour !== undefined
              ? dto.overtimeRatePaisePerHour
              : existing.overtimeRatePaisePerHour,
          dayDivisor: dto.dayDivisor ?? existing.dayDivisor,
          notes: dto.notes !== undefined ? dto.notes : existing.notes,
        },
      });

      await this.auditService.record({
        tx,
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'SALARY_STRUCTURE_UPDATED',
        entityType: 'salary_structure',
        entityId: updated.id,
        ip,
        metadata: {
          staffUserId: existing.userId,
          amountPaise: updated.amountPaise,
        },
      });

      return updated;
    });
  }

  async archiveSalaryStructure(
    user: AuthenticatedUser,
    id: string,
    ip: string,
  ) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const existing = await tx.salaryStructure.findFirst({
        where: { id, tenantId: user.tenantId, archivedAt: null },
      });
      if (!existing) {
        throw new NotFoundException('Salary structure not found');
      }

      const archived = await tx.salaryStructure.update({
        where: { id },
        data: { archivedAt: new Date() },
      });

      await this.auditService.record({
        tx,
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'SALARY_STRUCTURE_ARCHIVED',
        entityType: 'salary_structure',
        entityId: id,
        ip,
      });

      return archived;
    });
  }

  // ======================== SALARY ADVANCES ========================

  async listSalaryAdvances(
    user: AuthenticatedUser,
    query: ListSalaryAdvancesQueryDto,
  ) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const advances = await tx.salaryAdvance.findMany({
        where: {
          tenantId: user.tenantId,
          archivedAt: null,
          ...(query.userId ? { userId: query.userId } : {}),
        },
        include: {
          user: { select: { id: true, name: true, username: true } },
          recoveries: true,
        },
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      });

      return advances.map((adv) => {
        const recoveredPaise = adv.recoveries.reduce(
          (sum, r) => sum + r.amountPaise,
          0,
        );
        return {
          ...adv,
          recoveredPaise,
          remainingPaise: Math.max(0, adv.amountPaise - recoveredPaise),
        };
      });
    });
  }

  async createSalaryAdvance(
    user: AuthenticatedUser,
    dto: CreateSalaryAdvanceDto,
    ip: string,
  ) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const targetUser = await tx.appUser.findFirst({
        where: { id: dto.userId, tenantId: user.tenantId, archivedAt: null },
      });
      if (!targetUser) {
        throw new NotFoundException('Staff member not found');
      }

      const created = await tx.salaryAdvance.create({
        data: {
          tenantId: user.tenantId,
          userId: dto.userId,
          date: dto.date,
          amountPaise: dto.amountPaise,
          recoverPerMonthPaise: dto.recoverPerMonthPaise,
          note: dto.note ?? null,
          createdBy: user.userId,
        },
      });

      await this.auditService.record({
        tx,
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'SALARY_ADVANCE_CREATED',
        entityType: 'salary_advance',
        entityId: created.id,
        ip,
        metadata: {
          staffUserId: dto.userId,
          amountPaise: dto.amountPaise,
          recoverPerMonthPaise: dto.recoverPerMonthPaise,
        },
      });

      return created;
    });
  }

  async updateSalaryAdvance(
    user: AuthenticatedUser,
    id: string,
    dto: UpdateSalaryAdvanceDto,
    ip: string,
  ) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const existing = await tx.salaryAdvance.findFirst({
        where: { id, tenantId: user.tenantId, archivedAt: null },
        include: { recoveries: true },
      });
      if (!existing) {
        throw new NotFoundException('Salary advance not found');
      }
      if (existing.recoveries.length > 0 && dto.amountPaise !== undefined) {
        const recovered = existing.recoveries.reduce(
          (s, r) => s + r.amountPaise,
          0,
        );
        if (dto.amountPaise < recovered) {
          throw new BadRequestException(
            'Advance amount cannot be less than already recovered amount',
          );
        }
      }

      const updated = await tx.salaryAdvance.update({
        where: { id },
        data: {
          date: dto.date ?? existing.date,
          amountPaise: dto.amountPaise ?? existing.amountPaise,
          recoverPerMonthPaise:
            dto.recoverPerMonthPaise ?? existing.recoverPerMonthPaise,
          note: dto.note !== undefined ? dto.note : existing.note,
        },
      });

      await this.auditService.record({
        tx,
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'SALARY_ADVANCE_UPDATED',
        entityType: 'salary_advance',
        entityId: id,
        ip,
      });

      return updated;
    });
  }

  async archiveSalaryAdvance(
    user: AuthenticatedUser,
    id: string,
    ip: string,
  ) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const existing = await tx.salaryAdvance.findFirst({
        where: { id, tenantId: user.tenantId, archivedAt: null },
        include: { recoveries: true },
      });
      if (!existing) {
        throw new NotFoundException('Salary advance not found');
      }
      if (existing.recoveries.length > 0) {
        throw new ConflictException(
          'Cannot archive an advance that already has finalized recoveries',
        );
      }

      const archived = await tx.salaryAdvance.update({
        where: { id },
        data: { archivedAt: new Date() },
      });

      await this.auditService.record({
        tx,
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'SALARY_ADVANCE_ARCHIVED',
        entityType: 'salary_advance',
        entityId: id,
        ip,
      });

      return archived;
    });
  }

  // ======================== SALARY SHEETS ========================

  async listSalarySheets(
    user: AuthenticatedUser,
    query: ListSalarySheetsQueryDto,
  ) {
    return this.prisma.withTenant(user.tenantId, (tx) =>
      tx.salarySheet.findMany({
        where: {
          tenantId: user.tenantId,
          ...(query.month ? { month: query.month } : {}),
          ...(query.outletId ? { outletId: query.outletId } : {}),
        },
        include: {
          outlet: { select: { id: true, name: true, code: true } },
          _count: { select: { lines: true } },
        },
        orderBy: [{ month: 'desc' }, { createdAt: 'desc' }],
      }),
    );
  }

  async getSalarySheet(user: AuthenticatedUser, id: string) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const sheet = await tx.salarySheet.findFirst({
        where: { id, tenantId: user.tenantId },
        include: {
          outlet: { select: { id: true, name: true, code: true } },
          lines: {
            include: {
              user: {
                select: {
                  id: true,
                  name: true,
                  username: true,
                  role: { select: { name: true } },
                },
              },
            },
            orderBy: { user: { name: 'asc' } },
          },
        },
      });
      if (!sheet) {
        throw new NotFoundException('Salary sheet not found');
      }
      return sheet;
    });
  }

  async createSalarySheet(
    user: AuthenticatedUser,
    dto: CreateSalarySheetDto,
    ip: string,
  ) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const outletId = dto.outletId ?? null;
      if (outletId) {
        const outlet = await tx.outlet.findFirst({
          where: { id: outletId, tenantId: user.tenantId, archivedAt: null },
        });
        if (!outlet) {
          throw new NotFoundException('Outlet not found');
        }
      }

      const existing = await tx.salarySheet.findFirst({
        where: {
          tenantId: user.tenantId,
          month: dto.month,
          outletId,
        },
      });
      if (existing) {
        throw new ConflictException(
          `Salary sheet already exists for ${dto.month}`,
        );
      }

      const sheet = await tx.salarySheet.create({
        data: {
          tenantId: user.tenantId,
          outletId,
          month: dto.month,
          status: SalarySheetStatus.DRAFT,
        },
      });

      await this.computeAndSaveSheetLines(tx, user.tenantId, sheet.id, dto.month, outletId);

      await this.auditService.record({
        tx,
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'SALARY_SHEET_CREATED',
        entityType: 'salary_sheet',
        entityId: sheet.id,
        ip,
        metadata: { month: dto.month, outletId },
      });

      return tx.salarySheet.findFirstOrThrow({
        where: { id: sheet.id, tenantId: user.tenantId },
        include: {
          outlet: { select: { id: true, name: true, code: true } },
          lines: {
            include: {
              user: {
                select: {
                  id: true,
                  name: true,
                  username: true,
                  role: { select: { name: true } },
                },
              },
            },
            orderBy: { user: { name: 'asc' } },
          },
        },
      });
    });
  }

  async recalculateSalarySheet(
    user: AuthenticatedUser,
    id: string,
    ip: string,
  ) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const sheet = await tx.salarySheet.findFirst({
        where: { id, tenantId: user.tenantId },
      });
      if (!sheet) {
        throw new NotFoundException('Salary sheet not found');
      }
      if (sheet.status !== SalarySheetStatus.DRAFT) {
        throw new ConflictException(
          'Only DRAFT salary sheets can be recalculated',
        );
      }

      await this.computeAndSaveSheetLines(
        tx,
        user.tenantId,
        sheet.id,
        sheet.month,
        sheet.outletId,
      );

      await this.auditService.record({
        tx,
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'SALARY_SHEET_RECALCULATED',
        entityType: 'salary_sheet',
        entityId: sheet.id,
        ip,
      });

      return tx.salarySheet.findFirstOrThrow({
        where: { id: sheet.id, tenantId: user.tenantId },
        include: {
          outlet: { select: { id: true, name: true, code: true } },
          lines: {
            include: {
              user: {
                select: {
                  id: true,
                  name: true,
                  username: true,
                  role: { select: { name: true } },
                },
              },
            },
            orderBy: { user: { name: 'asc' } },
          },
        },
      });
    });
  }

  async updateSalaryLine(
    user: AuthenticatedUser,
    sheetId: string,
    lineId: string,
    dto: UpdateSalaryLineDto,
    ip: string,
  ) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const sheet = await tx.salarySheet.findFirst({
        where: { id: sheetId, tenantId: user.tenantId },
      });
      if (!sheet) {
        throw new NotFoundException('Salary sheet not found');
      }
      if (sheet.status !== SalarySheetStatus.DRAFT) {
        throw new ConflictException(
          'Finalized or paid salary sheets cannot be edited',
        );
      }

      const line = await tx.salaryLine.findFirst({
        where: { id: lineId, sheetId, tenantId: user.tenantId },
      });
      if (!line) {
        throw new NotFoundException('Salary line not found');
      }

      const bonusPaise = dto.bonusPaise ?? line.bonusPaise;
      const otherDeductionPaise =
        dto.otherDeductionPaise ?? line.otherDeductionPaise;
      const deductionNote =
        dto.deductionNote !== undefined ? dto.deductionNote : line.deductionNote;

      const [, , toDate] = this.getMonthDates(sheet.month);
      const { advanceRecoveryPaise, advancePlan } =
        await this.computeAdvanceRecovery(
          tx,
          user.tenantId,
          line.userId,
          sheetId,
          toDate,
          line.grossPaise + line.overtimePaise + bonusPaise - otherDeductionPaise,
        );

      const netPaise = Math.max(
        0,
        line.grossPaise +
          line.overtimePaise +
          bonusPaise -
          advanceRecoveryPaise -
          otherDeductionPaise,
      );

      const currentBreakdown =
        line.breakdown && typeof line.breakdown === 'object' && !Array.isArray(line.breakdown)
          ? (line.breakdown as Record<string, unknown>)
          : {};

      const updated = await tx.salaryLine.update({
        where: { id: line.id },
        data: {
          bonusPaise,
          otherDeductionPaise,
          deductionNote,
          advanceRecoveryPaise,
          netPaise,
          breakdown: {
            ...currentBreakdown,
            advancePlan,
          } as unknown as Prisma.InputJsonValue,
        },
        include: {
          user: {
            select: {
              id: true,
              name: true,
              username: true,
              role: { select: { name: true } },
            },
          },
        },
      });

      await this.auditService.record({
        tx,
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'SALARY_LINE_UPDATED',
        entityType: 'salary_line',
        entityId: line.id,
        ip,
        metadata: {
          sheetId,
          bonusPaise,
          otherDeductionPaise,
          deductionNote,
          netPaise,
        },
      });

      return updated;
    });
  }

  async finalizeSalarySheet(
    user: AuthenticatedUser,
    id: string,
    ip: string,
  ) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const sheet = await tx.salarySheet.findFirst({
        where: { id, tenantId: user.tenantId },
        include: { lines: true },
      });
      if (!sheet) {
        throw new NotFoundException('Salary sheet not found');
      }
      if (sheet.status !== SalarySheetStatus.DRAFT) {
        throw new ConflictException('Salary sheet is already finalized');
      }

      const updated = await tx.salarySheet.update({
        where: { id: sheet.id },
        data: {
          status: SalarySheetStatus.FINALIZED,
          finalizedBy: user.userId,
          finalizedAt: new Date(),
        },
      });

      for (const line of sheet.lines) {
        const bd = line.breakdown as Partial<LineBreakdown> | null;
        const plan = Array.isArray(bd?.advancePlan) ? bd.advancePlan : [];
        for (const item of plan) {
          if (item.amountPaise > 0) {
            await tx.salaryAdvanceRecovery.create({
              data: {
                tenantId: user.tenantId,
                advanceId: item.advanceId,
                sheetId: sheet.id,
                lineId: line.id,
                amountPaise: item.amountPaise,
              },
            });
          }
        }
      }

      await this.auditService.record({
        tx,
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'SALARY_SHEET_FINALIZED',
        entityType: 'salary_sheet',
        entityId: sheet.id,
        ip,
        metadata: { month: sheet.month, linesCount: sheet.lines.length },
      });

      return updated;
    });
  }

  async reopenSalarySheet(
    user: AuthenticatedUser,
    id: string,
    dto: ReopenSalarySheetDto,
    ip: string,
  ) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const sheet = await tx.salarySheet.findFirst({
        where: { id, tenantId: user.tenantId },
      });
      if (!sheet) {
        throw new NotFoundException('Salary sheet not found');
      }
      if (sheet.status === SalarySheetStatus.DRAFT) {
        throw new ConflictException('Salary sheet is already a draft');
      }
      if (sheet.status === SalarySheetStatus.PAID) {
        throw new ConflictException('Cannot reopen a paid salary sheet');
      }

      await tx.salaryAdvanceRecovery.deleteMany({
        where: { tenantId: user.tenantId, sheetId: sheet.id },
      });

      const updated = await tx.salarySheet.update({
        where: { id: sheet.id },
        data: {
          status: SalarySheetStatus.DRAFT,
          finalizedBy: null,
          finalizedAt: null,
        },
      });

      await this.auditService.record({
        tx,
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'SALARY_SHEET_REOPENED',
        entityType: 'salary_sheet',
        entityId: sheet.id,
        ip,
        metadata: { month: sheet.month, reason: dto.reason },
      });

      return updated;
    });
  }

  async markLinePaid(
    user: AuthenticatedUser,
    sheetId: string,
    lineId: string,
    dto: MarkSalaryLinePaidDto,
    ip: string,
  ) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const sheet = await tx.salarySheet.findFirst({
        where: { id: sheetId, tenantId: user.tenantId },
      });
      if (!sheet) {
        throw new NotFoundException('Salary sheet not found');
      }
      if (sheet.status === SalarySheetStatus.DRAFT) {
        throw new ConflictException(
          'Finalize the salary sheet before marking lines as paid',
        );
      }

      const line = await tx.salaryLine.findFirst({
        where: { id: lineId, sheetId, tenantId: user.tenantId },
      });
      if (!line) {
        throw new NotFoundException('Salary line not found');
      }

      const paidAt = dto.date ? new Date(dto.date) : new Date();
      if (Number.isNaN(paidAt.getTime())) {
        throw new BadRequestException('Invalid payment date');
      }

      const updatedLine = await tx.salaryLine.update({
        where: { id: line.id },
        data: {
          paidAt,
          paymentMode: dto.mode,
          paymentRef: dto.ref ?? null,
        },
      });

      const unpaidCount = await tx.salaryLine.count({
        where: { tenantId: user.tenantId, sheetId, paidAt: null },
      });
      if (unpaidCount === 0 && sheet.status !== SalarySheetStatus.PAID) {
        await tx.salarySheet.update({
          where: { id: sheet.id },
          data: { status: SalarySheetStatus.PAID },
        });
      }

      await this.auditService.record({
        tx,
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'SALARY_LINE_PAID',
        entityType: 'salary_line',
        entityId: line.id,
        ip,
        metadata: {
          sheetId,
          mode: dto.mode,
          ref: dto.ref ?? null,
          netPaise: line.netPaise,
        },
      });

      return updatedLine;
    });
  }

  // ======================== EXPORTS & PAYSLIP ========================

  async exportSalarySheet(
    user: AuthenticatedUser,
    id: string,
    format: 'xlsx' | 'pdf',
  ): Promise<{ buffer: Buffer; contentType: string; fileName: string }> {
    const sheet = await this.getSalarySheet(user, id);
    const tenant = await this.prisma.withTenant(user.tenantId, (tx) =>
      tx.tenant.findUniqueOrThrow({
        where: { id: user.tenantId },
        select: { name: true },
      }),
    );

    const baseName = `salary-sheet-${sheet.month}`;

    if (format === 'xlsx') {
      const workbook = new ExcelJS.Workbook();
      const ws = workbook.addWorksheet(`Salary ${sheet.month}`);
      ws.addRow([
        sanitizeSpreadsheetCell(
          `${tenant.name} - Salary Sheet (${sheet.month}) - ${sheet.outlet?.name ?? 'All Outlets'}`,
        ),
      ]);
      ws.addRow([]);
      ws.addRow([
        'Staff',
        'Role',
        'Payable Days',
        'Gross (Rs)',
        'Overtime (Rs)',
        'Bonus (Rs)',
        'Advance Recovery (Rs)',
        'Other Deductions (Rs)',
        'Net (Rs)',
        'Status',
      ]);

      for (const line of sheet.lines) {
        ws.addRow([
          sanitizeSpreadsheetCell(line.user.name),
          sanitizeSpreadsheetCell(line.user.role.name),
          Number((line.payableHalfDays / 2).toFixed(1)),
          Number((line.grossPaise / 100).toFixed(2)),
          Number((line.overtimePaise / 100).toFixed(2)),
          Number((line.bonusPaise / 100).toFixed(2)),
          Number((line.advanceRecoveryPaise / 100).toFixed(2)),
          Number((line.otherDeductionPaise / 100).toFixed(2)),
          Number((line.netPaise / 100).toFixed(2)),
          line.paidAt ? `PAID (${line.paymentMode ?? ''})` : sheet.status,
        ]);
      }

      const raw = await workbook.xlsx.writeBuffer();
      return {
        buffer: Buffer.isBuffer(raw) ? raw : Buffer.from(raw as ArrayBuffer),
        contentType:
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        fileName: `${baseName}.xlsx`,
      };
    }

    const rowsHtml = sheet.lines
      .map(
        (line) => `<tr>
          <td>${escapeHtml(line.user.name)}</td>
          <td>${escapeHtml(line.user.role.name)}</td>
          <td>${(line.payableHalfDays / 2).toFixed(1)}</td>
          <td>${escapeHtml(formatPaise(line.grossPaise))}</td>
          <td>${escapeHtml(formatPaise(line.overtimePaise))}</td>
          <td>${escapeHtml(formatPaise(line.bonusPaise))}</td>
          <td>${escapeHtml(formatPaise(line.advanceRecoveryPaise))}</td>
          <td>${escapeHtml(formatPaise(line.otherDeductionPaise))}</td>
          <td>${escapeHtml(formatPaise(line.netPaise))}</td>
        </tr>`,
      )
      .join('');

    const html = `<!doctype html><html><body>
      <h1>${escapeHtml(tenant.name)} - Salary Sheet ${escapeHtml(sheet.month)}</h1>
      <div class="meta">
        <div>Outlet: ${escapeHtml(sheet.outlet?.name ?? 'All Outlets')}</div>
        <div>Status: ${escapeHtml(sheet.status)}</div>
      </div>
      <table>
        <thead>
          <tr>
            <th>Staff</th><th>Role</th><th>Days</th><th>Gross</th><th>OT</th><th>Bonus</th><th>Advance</th><th>Deduct</th><th>Net</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    </body></html>`;

    return {
      buffer: renderReportHtmlToPdf(html),
      contentType: 'application/pdf',
      fileName: `${baseName}.pdf`,
    };
  }

  async generatePayslipPdf(
    user: AuthenticatedUser,
    sheetId: string,
    lineId: string,
  ): Promise<{ buffer: Buffer; contentType: string; fileName: string }> {
    const data = await this.prisma.withTenant(user.tenantId, async (tx) => {
      const tenant = await tx.tenant.findUniqueOrThrow({
        where: { id: user.tenantId },
        select: { name: true },
      });
      const line = await tx.salaryLine.findFirst({
        where: { id: lineId, sheetId, tenantId: user.tenantId },
        include: {
          sheet: {
            include: { outlet: { select: { name: true } } },
          },
          user: {
            select: {
              name: true,
              username: true,
              role: { select: { name: true } },
            },
          },
        },
      });
      if (!line) {
        throw new NotFoundException('Salary line not found');
      }
      return { tenant, line };
    });

    const { tenant, line } = data;
    const payableDaysStr = `${(line.payableHalfDays / 2).toFixed(1)} days (${line.payableHalfDays} half-days)`;
    const deductionsNote = line.deductionNote ? ` (${line.deductionNote})` : '';
    const pdfLines: Array<{ text: string; bold?: boolean }> = [
      { text: `PAYSLIP - ${tenant.name}`, bold: true },
      { text: `Business Name: ${tenant.name}` },
      { text: `Staff Name: ${line.user.name}` },
      { text: `Role: ${line.user.role.name}` },
      { text: `Month: ${line.sheet.month}` },
      { text: `Outlet: ${line.sheet.outlet?.name ?? 'All Outlets'}` },
      { text: '-'.repeat(85) },
      { text: `Payable Days:      ${payableDaysStr}` },
      { text: `Gross Pay:         ${formatPaise(line.grossPaise)}` },
      { text: `Overtime:          ${formatPaise(line.overtimePaise)}` },
      { text: `Bonus:             ${formatPaise(line.bonusPaise)}` },
      { text: `Advance Recovery:  ${formatPaise(line.advanceRecoveryPaise)}` },
      {
        text: `Other Deductions:  ${formatPaise(line.otherDeductionPaise)}${deductionsNote}`,
      },
      { text: '-'.repeat(85) },
      { text: `Net Pay:           ${formatPaise(line.netPaise)}`, bold: true },
      { text: '' },
      {
        text: 'Statutory deductions (PF, ESI, TDS, professional tax) are not calculated in this version.',
      },
    ];

    return {
      buffer: renderPayslipPdf(pdfLines),
      contentType: 'application/pdf',
      fileName: `payslip-${line.sheet.month}-${line.user.username}.pdf`,
    };
  }

  // ======================== CORE CALCULATION ========================

  private getMonthDates(monthStr: string): [string[], string, string] {
    const [yearStr, monthNumStr] = monthStr.split('-');
    const year = Number(yearStr);
    const month = Number(monthNumStr);
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const dates = Array.from({ length: daysInMonth }, (_, i) => {
      const d = String(i + 1).padStart(2, '0');
      return `${monthStr}-${d}`;
    });
    return [dates, dates[0], dates[dates.length - 1]];
  }

  private async computeAdvanceRecovery(
    tx: Prisma.TransactionClient,
    tenantId: string,
    userId: string,
    currentSheetId: string,
    toDate: string,
    availableEarningsPaise: number,
  ): Promise<{
    advanceRecoveryPaise: number;
    advancePlan: AdvanceAllocation[];
  }> {
    const advances = await tx.salaryAdvance.findMany({
      where: {
        tenantId,
        userId,
        archivedAt: null,
        date: { lte: toDate },
      },
      include: {
        recoveries: {
          where: { sheetId: { not: currentSheetId } },
        },
      },
      orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
    });

    let remainingEarnings = Math.max(0, availableEarningsPaise);
    let totalRecovered = 0;
    const advancePlan: AdvanceAllocation[] = [];

    for (const adv of advances) {
      const alreadyRecovered = adv.recoveries.reduce(
        (sum, r) => sum + r.amountPaise,
        0,
      );
      const remainingBalance = Math.max(0, adv.amountPaise - alreadyRecovered);
      if (remainingBalance === 0 || remainingEarnings === 0) continue;

      const scheduled = Math.min(remainingBalance, adv.recoverPerMonthPaise);
      const actual = Math.min(scheduled, remainingEarnings);
      if (actual > 0) {
        advancePlan.push({ advanceId: adv.id, amountPaise: actual });
        totalRecovered += actual;
        remainingEarnings -= actual;
      }
    }

    return { advanceRecoveryPaise: totalRecovered, advancePlan };
  }

  private async computeAndSaveSheetLines(
    tx: Prisma.TransactionClient,
    tenantId: string,
    sheetId: string,
    month: string,
    outletId: string | null,
  ) {
    const [dates, fromDate, toDate] = this.getMonthDates(month);
    const daysInMonth = dates.length;

    const [
      tenant,
      staff,
      structures,
      rosters,
      attendances,
      leaves,
      holidays,
      existingLines,
    ] = await Promise.all([
      tx.tenant.findUniqueOrThrow({
        where: { id: tenantId },
        select: { settings: true },
      }),
      tx.appUser.findMany({
        where: {
          tenantId,
          archivedAt: null,
          status: 'ACTIVE',
          ...(outletId ? { userOutlets: { some: { outletId } } } : {}),
          salaryStructures: {
            some: {
              archivedAt: null,
              effectiveFrom: { lte: toDate },
            },
          },
        },
        include: {
          userOutlets: { select: { outletId: true } },
        },
        orderBy: { name: 'asc' },
      }),
      tx.salaryStructure.findMany({
        where: {
          tenantId,
          archivedAt: null,
          effectiveFrom: { lte: toDate },
        },
        orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
      }),
      tx.roster.findMany({
        where: {
          tenantId,
          ...(outletId ? { outletId } : {}),
        },
        include: { shift: true },
      }),
      tx.attendance.findMany({
        where: {
          tenantId,
          ...(outletId ? { outletId } : {}),
          businessDate: { gte: fromDate, lte: toDate },
        },
      }),
      tx.leaveRecord.findMany({
        where: {
          tenantId,
          ...(outletId ? { outletId } : {}),
          date: { gte: fromDate, lte: toDate },
        },
        include: { leaveType: true },
      }),
      tx.holiday.findMany({
        where: {
          tenantId,
          date: { gte: fromDate, lte: toDate },
          ...(outletId
            ? { OR: [{ outletId }, { outletId: null }] }
            : {}),
        },
      }),
      tx.salaryLine.findMany({
        where: { tenantId, sheetId },
      }),
    ]);

    const thresholds = parseThresholds(tenant.settings);
    const existingLineByUser = new Map(
      existingLines.map((l) => [l.userId, l]),
    );

    const activeUserIds = new Set(staff.map((s) => s.id));
    await tx.salaryLine.deleteMany({
      where: {
        tenantId,
        sheetId,
        userId: { notIn: [...activeUserIds] },
      },
    });

    for (const member of staff) {
      const userStructures = structures.filter((s) => s.userId === member.id);
      const userRosters = rosters.filter((r) => r.userId === member.id);
      const userAttendances = attendances.filter((a) => a.userId === member.id);
      const userLeaves = leaves.filter((l) => l.userId === member.id);
      const memberOutletIds = new Set(member.userOutlets.map((uo) => uo.outletId));

      const segmentMap = new Map<
        string,
        {
          structure: (typeof userStructures)[number];
          halfDayUnits: number;
          overtimeMinutes: number;
        }
      >();

      let totalPayableHalfDays = 0;
      let totalWorkedMinutes = 0;
      let totalOvertimeMinutes = 0;

      for (const date of dates) {
        const effectiveStructure = userStructures.find(
          (s) => s.effectiveFrom <= date,
        );
        if (!effectiveStructure) {
          // Staff member had not joined / no salary structure in force on this date
          continue;
        }

        const weekday = getWeekdayFromYmd(date);
        const dateRoster = userRosters.find((r) => r.date === date);
        const weekdayRoster = userRosters.find(
          (r) => r.weekday === weekday && !r.date,
        );
        const effectiveRoster = dateRoster ?? weekdayRoster ?? null;
        const shift = effectiveRoster?.shift ?? null;
        const paidShiftMinutes = shift
          ? Math.max(
              1,
              computeShiftWindowUtc(date, shift.startTime, shift.endTime)
                .durationMinutes - shift.breakMinutes,
            )
          : 480;

        const dayAttendances = userAttendances.filter(
          (a) => a.businessDate === date,
        );
        const workedMinutes = dayAttendances.reduce(
          (sum, a) => sum + (a.workedMinutes ?? 0),
          0,
        );
        const isLate = dayAttendances.some((a) => a.isLate);
        totalWorkedMinutes += workedMinutes;

        const leave = userLeaves.find((l) => l.date === date);
        const relevantHolidays = holidays.filter(
          (h) =>
            h.date === date &&
            (h.outletId === null ||
              (outletId ? h.outletId === outletId : memberOutletIds.has(h.outletId))),
        );
        const holiday =
          relevantHolidays.find((h) => h.outletId !== null) ??
          relevantHolidays[0] ??
          null;
        const isWeekOff = effectiveRoster?.isWeekOff ?? false;

        const dayResult = this.attendanceService.computeAttendanceDay({
          date,
          workedMinutes,
          paidShiftMinutes,
          isLate,
          leave: leave
            ? { isPaid: leave.leaveType.isPaid, halfDay: leave.halfDay }
            : null,
          holiday: holiday ? { isPaid: holiday.isPaid } : null,
          isWeekOff,
          thresholds,
        });

        const dayOtMinutes =
          dayAttendances.length > 0 && workedMinutes > paidShiftMinutes
            ? workedMinutes - paidShiftMinutes
            : 0;
        totalOvertimeMinutes += dayOtMinutes;
        totalPayableHalfDays += dayResult.halfDayUnits;

        const existingSeg = segmentMap.get(effectiveStructure.id);
        if (existingSeg) {
          existingSeg.halfDayUnits += dayResult.halfDayUnits;
          existingSeg.overtimeMinutes += dayOtMinutes;
        } else {
          segmentMap.set(effectiveStructure.id, {
            structure: effectiveStructure,
            halfDayUnits: dayResult.halfDayUnits,
            overtimeMinutes: dayOtMinutes,
          });
        }
      }

      let grossPaise = 0;
      let overtimePaise = 0;
      const segmentsBreakdown: LineBreakdown['segments'] = [];
      let allMonthly = segmentMap.size > 0;
      let maxMonthlyAmount = 0;

      for (const seg of segmentMap.values()) {
        const s = seg.structure;
        let segGross = 0;
        if (s.payType === SalaryPayType.MONTHLY) {
          maxMonthlyAmount = Math.max(maxMonthlyAmount, s.amountPaise);
          const divisorDays =
            s.dayDivisor === SalaryDayDivisor.FIXED_30
              ? 30
              : s.dayDivisor === SalaryDayDivisor.FIXED_26
                ? 26
                : daysInMonth;
          segGross = Math.min(
            s.amountPaise,
            roundHalfUpDiv(s.amountPaise * seg.halfDayUnits, divisorDays * 2),
          );
        } else {
          allMonthly = false;
          segGross = roundHalfUpDiv(s.amountPaise * seg.halfDayUnits, 2);
        }

        const segOt =
          s.overtimeRatePaisePerHour && s.overtimeRatePaisePerHour > 0
            ? roundHalfUpDiv(
                seg.overtimeMinutes * s.overtimeRatePaisePerHour,
                60,
              )
            : 0;

        grossPaise += segGross;
        overtimePaise += segOt;

        segmentsBreakdown.push({
          structureId: s.id,
          effectiveFrom: s.effectiveFrom,
          payType: s.payType,
          dayDivisor: s.dayDivisor,
          amountPaise: s.amountPaise,
          halfDayUnits: seg.halfDayUnits,
          overtimeMinutes: seg.overtimeMinutes,
          grossPaise: segGross,
          overtimePaise: segOt,
        });
      }

      if (allMonthly && segmentMap.size > 1) {
        grossPaise = Math.min(grossPaise, maxMonthlyAmount);
      }

      const prevLine = existingLineByUser.get(member.id);
      const bonusPaise = prevLine?.bonusPaise ?? 0;
      const otherDeductionPaise = prevLine?.otherDeductionPaise ?? 0;
      const deductionNote = prevLine?.deductionNote ?? null;

      const { advanceRecoveryPaise, advancePlan } =
        await this.computeAdvanceRecovery(
          tx,
          tenantId,
          member.id,
          sheetId,
          toDate,
          grossPaise + overtimePaise + bonusPaise - otherDeductionPaise,
        );

      const netPaise = Math.max(
        0,
        grossPaise +
          overtimePaise +
          bonusPaise -
          advanceRecoveryPaise -
          otherDeductionPaise,
      );

      const breakdown: LineBreakdown = {
        daysInMonth,
        workedMinutes: totalWorkedMinutes,
        overtimeMinutes: totalOvertimeMinutes,
        segments: segmentsBreakdown,
        advancePlan,
      };

      if (prevLine) {
        await tx.salaryLine.update({
          where: { id: prevLine.id },
          data: {
            payableHalfDays: totalPayableHalfDays,
            grossPaise,
            overtimePaise,
            advanceRecoveryPaise,
            netPaise,
            breakdown: breakdown as unknown as Prisma.InputJsonValue,
          },
        });
      } else {
        await tx.salaryLine.create({
          data: {
            tenantId,
            sheetId,
            userId: member.id,
            payableHalfDays: totalPayableHalfDays,
            grossPaise,
            overtimePaise,
            bonusPaise,
            advanceRecoveryPaise,
            otherDeductionPaise,
            deductionNote,
            netPaise,
            breakdown: breakdown as unknown as Prisma.InputJsonValue,
          },
        });
      }
    }
  }
}
