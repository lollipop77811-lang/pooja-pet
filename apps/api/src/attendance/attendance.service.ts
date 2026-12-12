import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { AttendanceSource, type Prisma } from '@prisma/client';
import ExcelJS from 'exceljs';
import { AuditService } from '../audit/audit.service.js';
import type { AuthenticatedUser } from '../auth/decorators/current-user.decorator.js';
import { computeBusinessDate } from '../orders/orders.service.js';
import { PrismaMigrateService } from '../prisma/prisma-migrate.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { sanitizeSpreadsheetCell } from '../reports/report-export.util.js';
import type {
  AttendanceSummaryQueryDto,
  ClockInDto,
  ClockOutDto,
  CorrectAttendanceDto,
  CreateHolidayDto,
  CreateLeaveRecordDto,
  CreateLeaveTypeDto,
  CreateManualAttendanceDto,
  CreateShiftDto,
  GetRosterQueryDto,
  ListAttendanceQueryDto,
  ListHolidaysQueryDto,
  ListLeavesQueryDto,
  UpdateAttendanceSettingsDto,
  UpdateHolidayDto,
  UpdateLeaveTypeDto,
  UpdateShiftDto,
  UpsertRosterDto,
} from './dto/attendance.dto.js';

export type AttendanceDayStatus =
  | 'PRESENT'
  | 'HALF_DAY'
  | 'ABSENT'
  | 'LEAVE_PAID'
  | 'LEAVE_UNPAID'
  | 'WEEK_OFF'
  | 'HOLIDAY';

export interface AttendanceDayResult {
  date: string;
  status: AttendanceDayStatus;
  halfDayUnits: 0 | 1 | 2;
  workedMinutes: number;
  paidShiftMinutes: number;
  isLate: boolean;
}

export interface AttendanceThresholds {
  presentPercent: number;
  halfDayPercent: number;
}

const DEFAULT_THRESHOLDS: AttendanceThresholds = {
  presentPercent: 75,
  halfDayPercent: 40,
};

function addDaysYmd(ymd: string, deltaDays: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

export function getWeekdayFromYmd(ymd: string): number {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

function istDateTimeToUtc(ymd: string, hhmm: string): Date {
  return new Date(`${ymd}T${hhmm}:00.000+05:30`);
}

export function computeShiftWindowUtc(
  businessDate: string,
  startTime: string,
  endTime: string,
): { startUtc: Date; endUtc: Date; durationMinutes: number } {
  const startUtc = istDateTimeToUtc(businessDate, startTime);
  const endDate = endTime <= startTime ? addDaysYmd(businessDate, 1) : businessDate;
  const endUtc = istDateTimeToUtc(endDate, endTime);
  const durationMinutes = Math.max(
    1,
    Math.round((endUtc.getTime() - startUtc.getTime()) / 60_000),
  );
  return { startUtc, endUtc, durationMinutes };
}

function parseBusinessDayStartHour(settings: Prisma.JsonValue): number {
  if (settings && typeof settings === 'object' && !Array.isArray(settings)) {
    const val = (settings as Record<string, unknown>).businessDayStartHour;
    if (typeof val === 'number' && Number.isInteger(val) && val >= 0 && val <= 23) {
      return val;
    }
  }
  return 5;
}

export function parseThresholds(settings: Prisma.JsonValue): AttendanceThresholds {
  if (settings && typeof settings === 'object' && !Array.isArray(settings)) {
    const att = (settings as Record<string, unknown>).attendance;
    if (att && typeof att === 'object' && !Array.isArray(att)) {
      const a = att as Record<string, unknown>;
      return {
        presentPercent:
          typeof a.presentPercent === 'number'
            ? a.presentPercent
            : DEFAULT_THRESHOLDS.presentPercent,
        halfDayPercent:
          typeof a.halfDayPercent === 'number'
            ? a.halfDayPercent
            : DEFAULT_THRESHOLDS.halfDayPercent,
      };
    }
  }
  return DEFAULT_THRESHOLDS;
}

@Injectable()
export class AttendanceService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AttendanceService.name);
  private autoCloseTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly ownerPrisma: PrismaMigrateService,
    private readonly auditService: AuditService,
  ) {}

  onModuleInit(): void {
    if (process.env.DISABLE_ATTENDANCE_AUTOCLOSE === 'true') {
      return;
    }
    this.autoCloseTimer = setInterval(() => {
      void this.autoCloseExpiredAttendances().catch((err: unknown) => {
        this.logger.warn(`Attendance auto-close check failed: ${String(err)}`);
      });
    }, 60_000);
    this.autoCloseTimer.unref();
  }

  onModuleDestroy(): void {
    if (this.autoCloseTimer) {
      clearInterval(this.autoCloseTimer);
      this.autoCloseTimer = null;
    }
  }

  // ======================== SHIFTS ========================

  async listShifts(user: AuthenticatedUser, outletId: string) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      await this.assertOutletAccess(tx, user, outletId);
      return tx.shift.findMany({
        where: { tenantId: user.tenantId, outletId, archivedAt: null },
        orderBy: [{ startTime: 'asc' }, { name: 'asc' }],
      });
    });
  }

  async createShift(user: AuthenticatedUser, dto: CreateShiftDto, ip: string) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      await this.assertOutletAccess(tx, user, dto.outletId);
      const shift = await tx.shift.create({
        data: {
          tenantId: user.tenantId,
          outletId: dto.outletId,
          name: dto.name.trim(),
          startTime: dto.startTime,
          endTime: dto.endTime,
          breakMinutes: dto.breakMinutes ?? 0,
          graceMinutes: dto.graceMinutes ?? 10,
        },
      });
      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'SHIFT_CREATED',
        entityType: 'shift',
        entityId: shift.id,
        metadata: { outletId: dto.outletId, name: shift.name },
        ip,
        tx,
      });
      return shift;
    });
  }

  async updateShift(
    user: AuthenticatedUser,
    id: string,
    dto: UpdateShiftDto,
    ip: string,
  ) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const existing = await tx.shift.findFirst({
        where: { id, tenantId: user.tenantId, archivedAt: null },
      });
      if (!existing) throw new NotFoundException('Shift not found');
      await this.assertOutletAccess(tx, user, existing.outletId);

      const updated = await tx.shift.update({
        where: { id: existing.id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
          ...(dto.startTime !== undefined ? { startTime: dto.startTime } : {}),
          ...(dto.endTime !== undefined ? { endTime: dto.endTime } : {}),
          ...(dto.breakMinutes !== undefined ? { breakMinutes: dto.breakMinutes } : {}),
          ...(dto.graceMinutes !== undefined ? { graceMinutes: dto.graceMinutes } : {}),
        },
      });
      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'SHIFT_UPDATED',
        entityType: 'shift',
        entityId: updated.id,
        metadata: { name: updated.name },
        ip,
        tx,
      });
      return updated;
    });
  }

  async archiveShift(user: AuthenticatedUser, id: string, ip: string) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const existing = await tx.shift.findFirst({
        where: { id, tenantId: user.tenantId, archivedAt: null },
      });
      if (!existing) throw new NotFoundException('Shift not found');
      await this.assertOutletAccess(tx, user, existing.outletId);

      const archived = await tx.shift.update({
        where: { id: existing.id },
        data: { archivedAt: new Date() },
      });
      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'SHIFT_ARCHIVED',
        entityType: 'shift',
        entityId: archived.id,
        metadata: { name: archived.name },
        ip,
        tx,
      });
      return archived;
    });
  }

  // ======================== ROSTER ========================

  async getRosterWeek(user: AuthenticatedUser, query: GetRosterQueryDto) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      await this.assertOutletAccess(tx, user, query.outletId);
      const dates = Array.from({ length: 7 }, (_, i) => addDaysYmd(query.week, i));

      const [staff, rosters, shifts] = await Promise.all([
        this.findOutletStaff(tx, user.tenantId, query.outletId),
        tx.roster.findMany({
          where: { tenantId: user.tenantId, outletId: query.outletId },
          include: { shift: true },
        }),
        tx.shift.findMany({
          where: { tenantId: user.tenantId, outletId: query.outletId, archivedAt: null },
          orderBy: [{ startTime: 'asc' }],
        }),
      ]);

      const grid = staff.map((member) => {
        const userRosters = rosters.filter((r) => r.userId === member.id);
        const days = dates.map((date) => {
          const weekday = getWeekdayFromYmd(date);
          const dateOverride = userRosters.find((r) => r.date === date);
          const weekdayEntry = userRosters.find((r) => r.weekday === weekday && !r.date);
          const effective = dateOverride ?? weekdayEntry ?? null;
          return {
            date,
            weekday,
            rosterId: effective?.id ?? null,
            isOverride: Boolean(dateOverride),
            isWeekOff: effective?.isWeekOff ?? false,
            shift: effective?.shift ?? null,
          };
        });
        return {
          userId: member.id,
          name: member.name,
          role: member.role.name,
          days,
        };
      });

      return {
        outletId: query.outletId,
        weekStart: query.week,
        dates,
        shifts,
        staff: grid,
      };
    });
  }

  async upsertRoster(user: AuthenticatedUser, dto: UpsertRosterDto, ip: string) {
    if (dto.weekday === undefined && !dto.date) {
      throw new BadRequestException('Either weekday (0-6) or date (YYYY-MM-DD) is required');
    }
    if (dto.weekday !== undefined && dto.date) {
      throw new BadRequestException('Specify either weekday or date, not both');
    }

    return this.prisma.withTenant(user.tenantId, async (tx) => {
      await this.assertOutletAccess(tx, user, dto.outletId);

      const staffUser = await tx.appUser.findFirst({
        where: { id: dto.userId, tenantId: user.tenantId, archivedAt: null },
      });
      if (!staffUser) throw new NotFoundException('Staff member not found');

      if (dto.shiftId) {
        const shift = await tx.shift.findFirst({
          where: {
            id: dto.shiftId,
            tenantId: user.tenantId,
            outletId: dto.outletId,
            archivedAt: null,
          },
        });
        if (!shift) throw new NotFoundException('Shift not found for this outlet');
      }

      const isWeekOff = dto.isWeekOff ?? false;
      const shiftId = isWeekOff ? null : (dto.shiftId ?? null);

      const existing = await tx.roster.findFirst({
        where: dto.date
          ? { tenantId: user.tenantId, outletId: dto.outletId, userId: dto.userId, date: dto.date }
          : {
              tenantId: user.tenantId,
              outletId: dto.outletId,
              userId: dto.userId,
              weekday: dto.weekday,
            },
      });

      const saved = existing
        ? await tx.roster.update({
            where: { id: existing.id },
            data: { shiftId, isWeekOff },
            include: { shift: true },
          })
        : await tx.roster.create({
            data: {
              tenantId: user.tenantId,
              outletId: dto.outletId,
              userId: dto.userId,
              weekday: dto.weekday ?? null,
              date: dto.date ?? null,
              shiftId,
              isWeekOff,
            },
            include: { shift: true },
          });

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'ROSTER_UPDATED',
        entityType: 'roster',
        entityId: saved.id,
        metadata: {
          outletId: dto.outletId,
          targetUserId: dto.userId,
          weekday: dto.weekday ?? null,
          date: dto.date ?? null,
          isWeekOff,
          shiftId,
        },
        ip,
        tx,
      });

      return saved;
    });
  }

  async deleteRoster(user: AuthenticatedUser, id: string) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const existing = await tx.roster.findFirst({
        where: { id, tenantId: user.tenantId },
      });
      if (!existing) throw new NotFoundException('Roster entry not found');
      await this.assertOutletAccess(tx, user, existing.outletId);
      await tx.roster.delete({ where: { id: existing.id } });
      return { deleted: true, id };
    });
  }

  // ======================== CLOCK-IN / CLOCK-OUT ========================

  async clockIn(user: AuthenticatedUser, dto: ClockInDto) {
    if (dto.userId && dto.userId !== user.userId) {
      throw new ForbiddenException('Staff members can only clock in for themselves');
    }

    const outletId = user.outletId ?? dto.outletId;
    if (!outletId) {
      throw new BadRequestException('Outlet is required on PIN token or request');
    }
    if (user.outletId && dto.outletId && dto.outletId !== user.outletId) {
      throw new ForbiddenException('Cannot clock in for a different outlet');
    }

    const clockInAt = dto.at ? new Date(dto.at) : new Date();

    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const outlet = await tx.outlet.findFirst({
        where: { id: outletId, tenantId: user.tenantId, archivedAt: null },
        select: { id: true, settings: true },
      });
      if (!outlet) throw new NotFoundException('Outlet not found');

      const openExisting = await tx.attendance.findFirst({
        where: { tenantId: user.tenantId, userId: user.userId, clockOutAt: null },
      });
      if (openExisting) {
        throw new ConflictException('Staff member already has an open clock-in');
      }

      const startHour = parseBusinessDayStartHour(outlet.settings);
      const businessDate = computeBusinessDate(clockInAt, startHour);
      const shift = await this.resolveShiftForDate(
        tx,
        user.tenantId,
        outletId,
        user.userId,
        businessDate,
      );

      let isLate = false;
      if (shift) {
        const { startUtc } = computeShiftWindowUtc(
          businessDate,
          shift.startTime,
          shift.endTime,
        );
        const graceDeadlineMs = startUtc.getTime() + shift.graceMinutes * 60_000;
        isLate = clockInAt.getTime() > graceDeadlineMs;
      }

      return tx.attendance.create({
        data: {
          tenantId: user.tenantId,
          outletId,
          userId: user.userId,
          businessDate,
          clockInAt,
          source: AttendanceSource.POS_PIN,
          isLate,
        },
      });
    });
  }

  async clockOut(user: AuthenticatedUser, dto: ClockOutDto) {
    if (dto.userId && dto.userId !== user.userId) {
      throw new ForbiddenException('Staff members can only clock out for themselves');
    }

    const clockOutAt = dto.at ? new Date(dto.at) : new Date();

    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const open = await tx.attendance.findFirst({
        where: { tenantId: user.tenantId, userId: user.userId, clockOutAt: null },
      });
      if (!open) {
        throw new NotFoundException('No open clock-in found for staff member');
      }
      if (clockOutAt.getTime() < open.clockInAt.getTime()) {
        throw new BadRequestException('clockOutAt cannot be before clockInAt');
      }

      const workedMinutes = Math.round(
        (clockOutAt.getTime() - open.clockInAt.getTime()) / 60_000,
      );

      return tx.attendance.update({
        where: { id: open.id },
        data: {
          clockOutAt,
          workedMinutes,
        },
      });
    });
  }

  async getMyAttendance(user: AuthenticatedUser) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const now = new Date();
      const open = await tx.attendance.findFirst({
        where: { tenantId: user.tenantId, userId: user.userId, clockOutAt: null },
      });
      const recent = await tx.attendance.findMany({
        where: { tenantId: user.tenantId, userId: user.userId },
        orderBy: { clockInAt: 'desc' },
        take: 10,
      });

      const outletId = open?.outletId ?? user.outletId ?? null;
      let businessDate = computeBusinessDate(now, 5);
      let shift: { id: string; name: string; startTime: string; endTime: string } | null =
        null;

      if (outletId) {
        const outlet = await tx.outlet.findFirst({
          where: { id: outletId, tenantId: user.tenantId },
          select: { settings: true },
        });
        if (outlet) {
          businessDate = computeBusinessDate(now, parseBusinessDayStartHour(outlet.settings));
        }
        const resolved = await this.resolveShiftForDate(
          tx,
          user.tenantId,
          outletId,
          user.userId,
          open?.businessDate ?? businessDate,
        );
        if (resolved) {
          shift = {
            id: resolved.id,
            name: resolved.name,
            startTime: resolved.startTime,
            endTime: resolved.endTime,
          };
        }
      }

      const targetDate = open?.businessDate ?? businessDate;
      const closedToday = await tx.attendance.findMany({
        where: {
          tenantId: user.tenantId,
          userId: user.userId,
          businessDate: targetDate,
          clockOutAt: { not: null },
        },
        select: { workedMinutes: true },
      });
      const closedMinutes = closedToday.reduce((s, r) => s + (r.workedMinutes ?? 0), 0);
      const openMinutes = open
        ? Math.max(0, Math.round((now.getTime() - open.clockInAt.getTime()) / 60_000))
        : 0;

      return {
        open,
        recent,
        shift,
        businessDate: targetDate,
        todayWorkedMinutes: closedMinutes + openMinutes,
      };
    });
  }

  async exportMonthlySummaryXlsx(
    user: AuthenticatedUser,
    query: AttendanceSummaryQueryDto,
  ): Promise<{ buffer: Buffer; fileName: string }> {
    const summary = await this.getMonthlySummary(user, query);
    const wb = new ExcelJS.Workbook();
    const sheet = wb.addWorksheet(`Attendance ${query.month}`);
    const dates = summary.staff[0]?.days.map((d) => d.date.slice(8, 10)) ?? [];

    sheet.addRow([
      'Staff Name',
      'Role',
      ...dates,
      'Present',
      'Half Days',
      'Paid Leave',
      'Unpaid Leave',
      'Week Offs',
      'Holidays',
      'Absent',
      'Late Count',
      'Worked Hours',
    ]);

    for (const member of summary.staff) {
      sheet.addRow([
        sanitizeSpreadsheetCell(member.name),
        sanitizeSpreadsheetCell(member.role),
        ...member.days.map((d) => sanitizeSpreadsheetCell(d.status)),
        member.totals.present,
        member.totals.halfDays,
        member.totals.paidLeave,
        member.totals.unpaidLeave,
        member.totals.weekOffs,
        member.totals.holidays,
        member.totals.absent,
        member.totals.lateCount,
        member.totals.workedHours,
      ]);
    }

    const buf = await wb.xlsx.writeBuffer();
    return {
      buffer: Buffer.from(buf),
      fileName: `attendance-${query.month}.xlsx`,
    };
  }

  // ======================== AUTO-CLOSE ========================

  async autoCloseExpiredAttendances(
    scope?: { tenantId?: string; outletId?: string; targetBusinessDate?: string },
  ): Promise<{ closedCount: number }> {
    const openRows = await this.ownerPrisma.attendance.findMany({
      where: {
        clockOutAt: null,
        ...(scope?.tenantId ? { tenantId: scope.tenantId } : {}),
        ...(scope?.outletId ? { outletId: scope.outletId } : {}),
        ...(scope?.targetBusinessDate ? { businessDate: scope.targetBusinessDate } : {}),
      },
      include: {
        outlet: { select: { settings: true } },
      },
    });

    const now = new Date();
    let closedCount = 0;

    for (const row of openRows) {
      const startHour = parseBusinessDayStartHour(row.outlet.settings);
      const currentBusinessDate = computeBusinessDate(now, startHour);
      if (!scope?.targetBusinessDate && row.businessDate >= currentBusinessDate) {
        continue;
      }

      const shift = await this.resolveShiftForDate(
        this.ownerPrisma,
        row.tenantId,
        row.outletId,
        row.userId,
        row.businessDate,
      );

      let clockOutAt: Date;
      if (shift) {
        const { endUtc } = computeShiftWindowUtc(
          row.businessDate,
          shift.startTime,
          shift.endTime,
        );
        clockOutAt =
          endUtc.getTime() >= row.clockInAt.getTime()
            ? endUtc
            : new Date(row.clockInAt.getTime() + 60_000);
      } else {
        clockOutAt = new Date(row.clockInAt.getTime() + 8 * 60 * 60_000);
      }

      const workedMinutes = Math.max(
        0,
        Math.round((clockOutAt.getTime() - row.clockInAt.getTime()) / 60_000),
      );

      await this.ownerPrisma.attendance.update({
        where: { id: row.id },
        data: {
          clockOutAt,
          workedMinutes,
          source: AttendanceSource.AUTO_CLOSE,
        },
      });
      closedCount += 1;
    }

    return { closedCount };
  }

  // ======================== MANAGER CORRECTIONS ========================

  async listAttendance(user: AuthenticatedUser, query: ListAttendanceQueryDto) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      await this.assertOutletAccess(tx, user, query.outletId);
      return tx.attendance.findMany({
        where: {
          tenantId: user.tenantId,
          outletId: query.outletId,
          ...(query.date ? { businessDate: query.date } : {}),
        },
        include: {
          user: { select: { id: true, name: true } },
          corrector: { select: { id: true, name: true } },
        },
        orderBy: [{ clockInAt: 'desc' }],
        take: 200,
      });
    });
  }

  async createManualAttendance(
    user: AuthenticatedUser,
    dto: CreateManualAttendanceDto,
    ip: string,
  ) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const outlet = await this.assertOutletAccess(tx, user, dto.outletId);
      const staffUser = await tx.appUser.findFirst({
        where: { id: dto.userId, tenantId: user.tenantId, archivedAt: null },
      });
      if (!staffUser) throw new NotFoundException('Staff member not found');

      const clockInAt = new Date(dto.clockInAt);
      const clockOutAt = dto.clockOutAt ? new Date(dto.clockOutAt) : null;
      if (clockOutAt && clockOutAt.getTime() < clockInAt.getTime()) {
        throw new BadRequestException('clockOutAt cannot be before clockInAt');
      }

      if (!clockOutAt) {
        const openExisting = await tx.attendance.findFirst({
          where: { tenantId: user.tenantId, userId: dto.userId, clockOutAt: null },
        });
        if (openExisting) {
          throw new ConflictException('Staff member already has an open clock-in');
        }
      }

      const businessDate =
        dto.businessDate ??
        computeBusinessDate(clockInAt, parseBusinessDayStartHour(outlet.settings));
      const workedMinutes = clockOutAt
        ? Math.round((clockOutAt.getTime() - clockInAt.getTime()) / 60_000)
        : null;

      const created = await tx.attendance.create({
        data: {
          tenantId: user.tenantId,
          outletId: dto.outletId,
          userId: dto.userId,
          businessDate,
          clockInAt,
          clockOutAt,
          source: AttendanceSource.MANUAL,
          isLate: dto.isLate ?? false,
          workedMinutes,
          correctedBy: user.userId,
          correctionReason: dto.reason.trim(),
        },
      });

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'ATTENDANCE_MANUAL_CREATED',
        entityType: 'attendance',
        entityId: created.id,
        metadata: {
          outletId: dto.outletId,
          targetUserId: dto.userId,
          businessDate,
          reason: dto.reason.trim(),
        },
        ip,
        tx,
      });

      return created;
    });
  }

  async correctAttendance(
    user: AuthenticatedUser,
    id: string,
    dto: CorrectAttendanceDto,
    ip: string,
  ) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const existing = await tx.attendance.findFirst({
        where: { id, tenantId: user.tenantId },
      });
      if (!existing) throw new NotFoundException('Attendance record not found');
      await this.assertOutletAccess(tx, user, existing.outletId);

      const clockInAt = dto.clockInAt ? new Date(dto.clockInAt) : existing.clockInAt;
      const clockOutAt =
        dto.clockOutAt === undefined
          ? existing.clockOutAt
          : dto.clockOutAt === null
            ? null
            : new Date(dto.clockOutAt);

      if (clockOutAt && clockOutAt.getTime() < clockInAt.getTime()) {
        throw new BadRequestException('clockOutAt cannot be before clockInAt');
      }

      const workedMinutes = clockOutAt
        ? Math.round((clockOutAt.getTime() - clockInAt.getTime()) / 60_000)
        : null;

      const updated = await tx.attendance.update({
        where: { id: existing.id },
        data: {
          businessDate: dto.businessDate ?? existing.businessDate,
          clockInAt,
          clockOutAt,
          workedMinutes,
          source: AttendanceSource.MANUAL,
          isLate: dto.isLate ?? existing.isLate,
          correctedBy: user.userId,
          correctionReason: dto.reason.trim(),
        },
      });

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'ATTENDANCE_CORRECTED',
        entityType: 'attendance',
        entityId: updated.id,
        metadata: {
          outletId: existing.outletId,
          targetUserId: existing.userId,
          reason: dto.reason.trim(),
          previousClockInAt: existing.clockInAt.toISOString(),
          previousClockOutAt: existing.clockOutAt?.toISOString() ?? null,
          newClockInAt: clockInAt.toISOString(),
          newClockOutAt: clockOutAt?.toISOString() ?? null,
        },
        ip,
        tx,
      });

      return updated;
    });
  }

  // ======================== LEAVE TYPES & LEAVES ========================

  async listLeaveTypes(user: AuthenticatedUser) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      await this.ensureDefaultLeaveTypes(tx, user.tenantId);
      return tx.leaveType.findMany({
        where: { tenantId: user.tenantId, archivedAt: null },
        orderBy: [{ name: 'asc' }],
      });
    });
  }

  async createLeaveType(user: AuthenticatedUser, dto: CreateLeaveTypeDto) {
    return this.prisma.withTenant(user.tenantId, (tx) =>
      tx.leaveType.create({
        data: {
          tenantId: user.tenantId,
          name: dto.name.trim(),
          isPaid: dto.isPaid,
        },
      }),
    );
  }

  async updateLeaveType(
    user: AuthenticatedUser,
    id: string,
    dto: UpdateLeaveTypeDto,
  ) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const existing = await tx.leaveType.findFirst({
        where: { id, tenantId: user.tenantId, archivedAt: null },
      });
      if (!existing) throw new NotFoundException('Leave type not found');
      return tx.leaveType.update({
        where: { id: existing.id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
          ...(dto.isPaid !== undefined ? { isPaid: dto.isPaid } : {}),
        },
      });
    });
  }

  async archiveLeaveType(user: AuthenticatedUser, id: string) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const existing = await tx.leaveType.findFirst({
        where: { id, tenantId: user.tenantId, archivedAt: null },
      });
      if (!existing) throw new NotFoundException('Leave type not found');
      return tx.leaveType.update({
        where: { id: existing.id },
        data: { archivedAt: new Date() },
      });
    });
  }

  async listLeaves(user: AuthenticatedUser, query: ListLeavesQueryDto) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      await this.assertOutletAccess(tx, user, query.outletId);
      return tx.leaveRecord.findMany({
        where: {
          tenantId: user.tenantId,
          outletId: query.outletId,
          ...(query.from || query.to
            ? {
                date: {
                  ...(query.from ? { gte: query.from } : {}),
                  ...(query.to ? { lte: query.to } : {}),
                },
              }
            : {}),
        },
        include: {
          user: { select: { id: true, name: true } },
          leaveType: true,
        },
        orderBy: [{ date: 'asc' }],
      });
    });
  }

  async createLeave(user: AuthenticatedUser, dto: CreateLeaveRecordDto, ip: string) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      await this.assertOutletAccess(tx, user, dto.outletId);
      const [staffUser, leaveType] = await Promise.all([
        tx.appUser.findFirst({
          where: { id: dto.userId, tenantId: user.tenantId, archivedAt: null },
        }),
        tx.leaveType.findFirst({
          where: { id: dto.leaveTypeId, tenantId: user.tenantId, archivedAt: null },
        }),
      ]);
      if (!staffUser) throw new NotFoundException('Staff member not found');
      if (!leaveType) throw new NotFoundException('Leave type not found');

      const record = await tx.leaveRecord.upsert({
        where: {
          tenantId_outletId_userId_date: {
            tenantId: user.tenantId,
            outletId: dto.outletId,
            userId: dto.userId,
            date: dto.date,
          },
        },
        update: {
          leaveTypeId: dto.leaveTypeId,
          halfDay: dto.halfDay ?? false,
          note: dto.note?.trim() ?? null,
        },
        create: {
          tenantId: user.tenantId,
          outletId: dto.outletId,
          userId: dto.userId,
          date: dto.date,
          leaveTypeId: dto.leaveTypeId,
          halfDay: dto.halfDay ?? false,
          note: dto.note?.trim() ?? null,
          createdBy: user.userId,
        },
        include: { leaveType: true },
      });

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'LEAVE_RECORDED',
        entityType: 'leave_record',
        entityId: record.id,
        metadata: {
          outletId: dto.outletId,
          targetUserId: dto.userId,
          date: dto.date,
          leaveType: leaveType.name,
          halfDay: record.halfDay,
        },
        ip,
        tx,
      });

      return record;
    });
  }

  async deleteLeave(user: AuthenticatedUser, id: string) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const existing = await tx.leaveRecord.findFirst({
        where: { id, tenantId: user.tenantId },
      });
      if (!existing) throw new NotFoundException('Leave record not found');
      await this.assertOutletAccess(tx, user, existing.outletId);
      await tx.leaveRecord.delete({ where: { id: existing.id } });
      return { deleted: true, id };
    });
  }

  // ======================== HOLIDAYS ========================

  async listHolidays(user: AuthenticatedUser, query: ListHolidaysQueryDto) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      if (query.outletId) {
        await this.assertOutletAccess(tx, user, query.outletId);
      }
      return tx.holiday.findMany({
        where: {
          tenantId: user.tenantId,
          ...(query.outletId
            ? { OR: [{ outletId: query.outletId }, { outletId: null }] }
            : {}),
          ...(query.month ? { date: { startsWith: query.month } } : {}),
        },
        orderBy: [{ date: 'asc' }],
      });
    });
  }

  async createHoliday(user: AuthenticatedUser, dto: CreateHolidayDto) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      if (dto.outletId) {
        await this.assertOutletAccess(tx, user, dto.outletId);
      }
      return tx.holiday.create({
        data: {
          tenantId: user.tenantId,
          outletId: dto.outletId ?? null,
          date: dto.date,
          name: dto.name.trim(),
          isPaid: dto.isPaid ?? true,
        },
      });
    });
  }

  async updateHoliday(
    user: AuthenticatedUser,
    id: string,
    dto: UpdateHolidayDto,
  ) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const existing = await tx.holiday.findFirst({
        where: { id, tenantId: user.tenantId },
      });
      if (!existing) throw new NotFoundException('Holiday not found');
      return tx.holiday.update({
        where: { id: existing.id },
        data: {
          ...(dto.date !== undefined ? { date: dto.date } : {}),
          ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
          ...(dto.isPaid !== undefined ? { isPaid: dto.isPaid } : {}),
        },
      });
    });
  }

  async deleteHoliday(user: AuthenticatedUser, id: string) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const existing = await tx.holiday.findFirst({
        where: { id, tenantId: user.tenantId },
      });
      if (!existing) throw new NotFoundException('Holiday not found');
      await tx.holiday.delete({ where: { id: existing.id } });
      return { deleted: true, id };
    });
  }

  // ======================== SETTINGS & MONTHLY SUMMARY ========================

  async getSettings(user: AuthenticatedUser): Promise<AttendanceThresholds> {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const tenant = await tx.tenant.findUniqueOrThrow({
        where: { id: user.tenantId },
        select: { settings: true },
      });
      return parseThresholds(tenant.settings);
    });
  }

  async updateSettings(
    user: AuthenticatedUser,
    dto: UpdateAttendanceSettingsDto,
    ip: string,
  ): Promise<AttendanceThresholds> {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const tenant = await tx.tenant.findUniqueOrThrow({
        where: { id: user.tenantId },
        select: { settings: true },
      });
      const current = parseThresholds(tenant.settings);
      const next: AttendanceThresholds = {
        presentPercent: dto.presentPercent ?? current.presentPercent,
        halfDayPercent: dto.halfDayPercent ?? current.halfDayPercent,
      };
      if (next.halfDayPercent > next.presentPercent) {
        throw new BadRequestException('halfDayPercent cannot exceed presentPercent');
      }
      const existingObj =
        tenant.settings && typeof tenant.settings === 'object' && !Array.isArray(tenant.settings)
          ? (tenant.settings as Record<string, unknown>)
          : {};
      await tx.tenant.update({
        where: { id: user.tenantId },
        data: {
          settings: {
            ...existingObj,
            attendance: next,
          } as unknown as Prisma.InputJsonValue,
        },
      });

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'ATTENDANCE_SETTINGS_UPDATED',
        entityType: 'tenant',
        entityId: user.tenantId,
        metadata: { ...next },
        ip,
        tx,
      });

      return next;
    });
  }

  async getMonthlySummary(
    user: AuthenticatedUser,
    query: AttendanceSummaryQueryDto,
  ) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      await this.assertOutletAccess(tx, user, query.outletId);

      const [yearStr, monthStr] = query.month.split('-');
      const year = Number(yearStr);
      const month = Number(monthStr);
      const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
      const dates = Array.from({ length: daysInMonth }, (_, i) => {
        const d = String(i + 1).padStart(2, '0');
        return `${query.month}-${d}`;
      });
      const fromDate = dates[0];
      const toDate = dates[dates.length - 1];

      const [tenant, staff, rosters, attendances, leaves, holidays] =
        await Promise.all([
          tx.tenant.findUniqueOrThrow({
            where: { id: user.tenantId },
            select: { settings: true },
          }),
          this.findOutletStaff(tx, user.tenantId, query.outletId),
          tx.roster.findMany({
            where: { tenantId: user.tenantId, outletId: query.outletId },
            include: { shift: true },
          }),
          tx.attendance.findMany({
            where: {
              tenantId: user.tenantId,
              outletId: query.outletId,
              businessDate: { gte: fromDate, lte: toDate },
            },
          }),
          tx.leaveRecord.findMany({
            where: {
              tenantId: user.tenantId,
              outletId: query.outletId,
              date: { gte: fromDate, lte: toDate },
            },
            include: { leaveType: true },
          }),
          tx.holiday.findMany({
            where: {
              tenantId: user.tenantId,
              date: { gte: fromDate, lte: toDate },
              OR: [{ outletId: query.outletId }, { outletId: null }],
            },
          }),
        ]);

      const thresholds = parseThresholds(tenant.settings);
      const holidayByDate = new Map<string, (typeof holidays)[number]>();
      for (const h of holidays) {
        // Outlet-specific holiday takes precedence over tenant-wide
        if (!holidayByDate.has(h.date) || h.outletId === query.outletId) {
          holidayByDate.set(h.date, h);
        }
      }

      const staffSummaries = staff.map((member) => {
        const userRosters = rosters.filter((r) => r.userId === member.id);
        const userAttendances = attendances.filter((a) => a.userId === member.id);
        const userLeaves = leaves.filter((l) => l.userId === member.id);

        let present = 0;
        let halfDays = 0;
        let paidLeave = 0;
        let unpaidLeave = 0;
        let weekOffs = 0;
        let holidaysCount = 0;
        let absent = 0;
        let lateCount = 0;
        let totalWorkedMinutes = 0;
        let totalHalfDayUnits = 0;

        const days: AttendanceDayResult[] = dates.map((date) => {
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
          if (isLate) lateCount += 1;
          totalWorkedMinutes += workedMinutes;

          const leave = userLeaves.find((l) => l.date === date);
          const holiday = holidayByDate.get(date);
          const isWeekOff = effectiveRoster?.isWeekOff ?? false;

          const result = this.computeAttendanceDay({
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

          totalHalfDayUnits += result.halfDayUnits;
          switch (result.status) {
            case 'PRESENT':
              present += 1;
              break;
            case 'HALF_DAY':
              halfDays += 1;
              break;
            case 'LEAVE_PAID':
              paidLeave += 1;
              break;
            case 'LEAVE_UNPAID':
              unpaidLeave += 1;
              break;
            case 'WEEK_OFF':
              weekOffs += 1;
              break;
            case 'HOLIDAY':
              holidaysCount += 1;
              break;
            case 'ABSENT':
              absent += 1;
              break;
          }

          return result;
        });

        return {
          userId: member.id,
          name: member.name,
          role: member.role.name,
          days,
          totals: {
            present,
            halfDays,
            paidLeave,
            unpaidLeave,
            weekOffs,
            holidays: holidaysCount,
            absent,
            lateCount,
            workedMinutes: totalWorkedMinutes,
            workedHours: Number((totalWorkedMinutes / 60).toFixed(2)),
            totalHalfDayUnits,
          },
        };
      });

      return {
        outletId: query.outletId,
        month: query.month,
        thresholds,
        staff: staffSummaries,
      };
    });
  }

  computeAttendanceDay(params: {
    date: string;
    workedMinutes: number;
    paidShiftMinutes: number;
    isLate: boolean;
    leave: { isPaid: boolean; halfDay: boolean } | null;
    holiday: { isPaid: boolean } | null;
    isWeekOff: boolean;
    thresholds: AttendanceThresholds;
  }): AttendanceDayResult {
    const {
      date,
      workedMinutes,
      paidShiftMinutes,
      isLate,
      leave,
      holiday,
      isWeekOff,
      thresholds,
    } = params;

    const pct = paidShiftMinutes > 0 ? (workedMinutes * 100) / paidShiftMinutes : 0;

    if (leave) {
      if (!leave.halfDay) {
        return {
          date,
          status: leave.isPaid ? 'LEAVE_PAID' : 'LEAVE_UNPAID',
          halfDayUnits: leave.isPaid ? 2 : 0,
          workedMinutes,
          paidShiftMinutes,
          isLate,
        };
      }
      // Half-day leave: 1 unit if paid leave, plus 1 unit if worked >= halfDayPercent
      const workedHalf = pct >= thresholds.halfDayPercent;
      const units = ((leave.isPaid ? 1 : 0) + (workedHalf ? 1 : 0)) as 0 | 1 | 2;
      return {
        date,
        status: workedHalf
          ? units === 2
            ? 'PRESENT'
            : 'HALF_DAY'
          : leave.isPaid
            ? 'LEAVE_PAID'
            : 'LEAVE_UNPAID',
        halfDayUnits: units,
        workedMinutes,
        paidShiftMinutes,
        isLate,
      };
    }

    if (holiday) {
      return {
        date,
        status: 'HOLIDAY',
        halfDayUnits: holiday.isPaid ? 2 : 0,
        workedMinutes,
        paidShiftMinutes,
        isLate,
      };
    }

    if (isWeekOff) {
      return {
        date,
        status: 'WEEK_OFF',
        halfDayUnits: 2,
        workedMinutes,
        paidShiftMinutes,
        isLate,
      };
    }

    if (pct >= thresholds.presentPercent) {
      return {
        date,
        status: 'PRESENT',
        halfDayUnits: 2,
        workedMinutes,
        paidShiftMinutes,
        isLate,
      };
    }
    if (pct >= thresholds.halfDayPercent) {
      return {
        date,
        status: 'HALF_DAY',
        halfDayUnits: 1,
        workedMinutes,
        paidShiftMinutes,
        isLate,
      };
    }

    return {
      date,
      status: 'ABSENT',
      halfDayUnits: 0,
      workedMinutes,
      paidShiftMinutes,
      isLate,
    };
  }

  // ======================== HELPERS ========================

  private async ensureDefaultLeaveTypes(
    tx: Prisma.TransactionClient,
    tenantId: string,
  ): Promise<void> {
    const count = await tx.leaveType.count({ where: { tenantId } });
    if (count > 0) return;
    await tx.leaveType.createMany({
      data: [
        { tenantId, name: 'Casual', isPaid: true },
        { tenantId, name: 'Sick', isPaid: true },
        { tenantId, name: 'Unpaid', isPaid: false },
      ],
      skipDuplicates: true,
    });
  }

  private async resolveShiftForDate(
    tx: Prisma.TransactionClient,
    tenantId: string,
    outletId: string,
    userId: string,
    businessDate: string,
  ) {
    const dateOverride = await tx.roster.findFirst({
      where: { tenantId, outletId, userId, date: businessDate },
      include: { shift: true },
    });
    if (dateOverride) {
      return dateOverride.isWeekOff ? null : dateOverride.shift;
    }

    const weekday = getWeekdayFromYmd(businessDate);
    const recurring = await tx.roster.findFirst({
      where: { tenantId, outletId, userId, weekday, date: null },
      include: { shift: true },
    });
    if (recurring) {
      return recurring.isWeekOff ? null : recurring.shift;
    }
    return null;
  }

  private async findOutletStaff(
    tx: Prisma.TransactionClient,
    tenantId: string,
    outletId: string,
  ) {
    return tx.appUser.findMany({
      where: {
        tenantId,
        archivedAt: null,
        OR: [
          { userOutlets: { some: { outletId } } },
          { role: { name: 'Owner' } },
        ],
      },
      include: { role: { select: { name: true } } },
      orderBy: [{ name: 'asc' }],
    });
  }

  private async assertOutletAccess(
    tx: Prisma.TransactionClient,
    user: AuthenticatedUser,
    outletId: string,
  ) {
    const outlet = await tx.outlet.findFirst({
      where: { id: outletId, tenantId: user.tenantId, archivedAt: null },
      select: { id: true, settings: true },
    });
    if (!outlet) throw new NotFoundException('Outlet not found');

    const canAccessAll =
      user.role === 'Owner' || user.permissions.includes('outlet.manage');
    if (!canAccessAll) {
      const assignment = await tx.userOutlet.findUnique({
        where: { userId_outletId: { userId: user.userId, outletId } },
      });
      if (!assignment) {
        throw new ForbiddenException('You are not assigned to this outlet');
      }
    }
    return outlet;
  }
}
