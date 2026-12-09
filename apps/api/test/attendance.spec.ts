import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { randomInt, randomUUID } from 'crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { AttendanceService } from '../src/attendance/attendance.service.js';
import { GLOBAL_PERMISSIONS, SYSTEM_ROLE_PERMISSIONS } from '../src/auth/rbac.constants.js';
import { PrismaMigrateService } from '../src/prisma/prisma-migrate.service.js';

describe('Attendance Integration Tests', () => {
  let app: INestApplication<App>;
  let ownerPrisma: PrismaMigrateService;
  let jwtService: JwtService;
  let attendanceService: AttendanceService;
  let trialPlanId: string;

  const createdTenantIds: string[] = [];

  function nextPhone(): string {
    return `+919${randomInt(100_000_000, 999_999_999)}`;
  }

  async function createTenantWithStaff(name: string) {
    const tenant = await ownerPrisma.tenant.create({
      data: { name, planId: trialPlanId },
    });
    createdTenantIds.push(tenant.id);

    for (const roleName of ['Owner', 'Manager', 'Cashier', 'Waiter']) {
      const role = await ownerPrisma.role.create({
        data: { tenantId: tenant.id, name: roleName, isSystem: true },
      });
      for (const code of SYSTEM_ROLE_PERMISSIONS[roleName] ?? []) {
        const perm = await ownerPrisma.permission.findUniqueOrThrow({ where: { code } });
        await ownerPrisma.rolePermission.create({
          data: { roleId: role.id, permissionId: perm.id },
        });
      }
    }

    const ownerRole = await ownerPrisma.role.findFirstOrThrow({
      where: { tenantId: tenant.id, name: 'Owner' },
    });
    const ownerId = randomUUID();
    await ownerPrisma.appUser.create({
      data: {
        id: ownerId,
        tenantId: tenant.id,
        name: `${name} Owner`,
        username: `owner_${ownerId.slice(0, 8)}`,
        phone: nextPhone(),
        roleId: ownerRole.id,
        status: 'ACTIVE',
      },
    });
    const ownerToken = jwtService.sign({
      userId: ownerId,
      tenantId: tenant.id,
      role: 'Owner',
      permissions: SYSTEM_ROLE_PERMISSIONS.Owner ?? [],
    });

    const outletRes = await request(app.getHttpServer())
      .post('/outlets')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: `${name} Outlet`, businessType: 'RESTAURANT' })
      .expect(201);
    const outletId = (outletRes.body as { id: string }).id;

    const cashierRole = await ownerPrisma.role.findFirstOrThrow({
      where: { tenantId: tenant.id, name: 'Cashier' },
    });
    const staff1Id = randomUUID();
    await ownerPrisma.appUser.create({
      data: {
        id: staff1Id,
        tenantId: tenant.id,
        name: 'Ramesh Cashier',
        username: `cashier_${staff1Id.slice(0, 8)}`,
        phone: nextPhone(),
        roleId: cashierRole.id,
        status: 'ACTIVE',
      },
    });
    await ownerPrisma.userOutlet.create({
      data: { tenantId: tenant.id, userId: staff1Id, outletId },
    });
    const staff1Token = jwtService.sign({
      userId: staff1Id,
      tenantId: tenant.id,
      role: 'Cashier',
      permissions: SYSTEM_ROLE_PERMISSIONS.Cashier ?? [],
      outletId,
    });

    const waiterRole = await ownerPrisma.role.findFirstOrThrow({
      where: { tenantId: tenant.id, name: 'Waiter' },
    });
    const staff2Id = randomUUID();
    await ownerPrisma.appUser.create({
      data: {
        id: staff2Id,
        tenantId: tenant.id,
        name: 'Suresh Waiter',
        username: `waiter_${staff2Id.slice(0, 8)}`,
        phone: nextPhone(),
        roleId: waiterRole.id,
        status: 'ACTIVE',
      },
    });
    await ownerPrisma.userOutlet.create({
      data: { tenantId: tenant.id, userId: staff2Id, outletId },
    });
    const staff2Token = jwtService.sign({
      userId: staff2Id,
      tenantId: tenant.id,
      role: 'Waiter',
      permissions: SYSTEM_ROLE_PERMISSIONS.Waiter ?? [],
      outletId,
    });

    return {
      tenantId: tenant.id,
      outletId,
      ownerId,
      ownerToken,
      staff1Id,
      staff1Token,
      staff2Id,
      staff2Token,
    };
  }

  beforeAll(async () => {
    process.env.DISABLE_ATTENDANCE_AUTOCLOSE = 'true';
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();

    ownerPrisma = app.get(PrismaMigrateService);
    jwtService = app.get(JwtService);
    attendanceService = app.get(AttendanceService);

    for (const perm of GLOBAL_PERMISSIONS) {
      await ownerPrisma.permission.upsert({
        where: { code: perm.code },
        update: { description: perm.description },
        create: { code: perm.code, description: perm.description },
      });
    }

    const trialPlan = await ownerPrisma.plan.upsert({
      where: { code: 'TRIAL' },
      update: {},
      create: {
        code: 'TRIAL',
        name: 'Trial',
        maxOutlets: 5,
        maxUsers: 20,
        modules: { pos: true },
        priceMonthlyPaise: 0,
      },
    });
    trialPlanId = trialPlan.id;
  }, 60_000);

  afterAll(async () => {
    for (const tenantId of createdTenantIds) {
      await ownerPrisma.tenant.delete({ where: { id: tenantId } }).catch(() => undefined);
    }
    await app.close();
  });

  it('supports shifts, roster, midnight clock-in/out, double clock-in refusal, late marking, auto-close, corrections, monthly summary, and isolation', async () => {
    const t1 = await createTenantWithStaff('Att Kitchen 1');
    const t2 = await createTenantWithStaff('Att Kitchen 2');

    // 1. Create Night Shift (22:00 to 02:00, 240 min, grace 10 min) and Day Shift (09:00 to 17:00, 480 min, grace 10 min)
    const nightShiftRes = await request(app.getHttpServer())
      .post('/shifts')
      .set('Authorization', `Bearer ${t1.ownerToken}`)
      .send({
        outletId: t1.outletId,
        name: 'Night',
        startTime: '22:00',
        endTime: '02:00',
        breakMinutes: 0,
        graceMinutes: 10,
      })
      .expect(201);
    const nightShiftId = (nightShiftRes.body as { id: string }).id;

    const dayShiftRes = await request(app.getHttpServer())
      .post('/shifts')
      .set('Authorization', `Bearer ${t1.ownerToken}`)
      .send({
        outletId: t1.outletId,
        name: 'Day',
        startTime: '09:00',
        endTime: '17:00',
        breakMinutes: 0,
        graceMinutes: 10,
      })
      .expect(201);
    const dayShiftId = (dayShiftRes.body as { id: string }).id;

    // Assign staff1 to Night Shift on all weekdays except Sunday (weekday 0 = week off)
    for (let wd = 0; wd <= 6; wd += 1) {
      await request(app.getHttpServer())
        .put('/roster')
        .set('Authorization', `Bearer ${t1.ownerToken}`)
        .send({
          outletId: t1.outletId,
          userId: t1.staff1Id,
          weekday: wd,
          shiftId: wd === 0 ? null : nightShiftId,
          isWeekOff: wd === 0,
        })
        .expect(200);
    }

    // Verify GET /roster?outletId&week returns 7-day grid
    const rosterGridRes = await request(app.getHttpServer())
      .get(`/roster?outletId=${t1.outletId}&week=2026-11-02`)
      .set('Authorization', `Bearer ${t1.ownerToken}`)
      .expect(200);
    const rosterGrid = rosterGridRes.body as {
      dates: string[];
      staff: Array<{ userId: string; days: Array<{ isWeekOff: boolean }> }>;
    };
    expect(rosterGrid.dates).toHaveLength(7);
    expect(rosterGrid.staff.some((s) => s.userId === t1.staff1Id)).toBe(true);

    // 2. Staff1 cannot clock in for Staff2 (403 Forbidden)
    await request(app.getHttpServer())
      .post('/attendance/clock-in')
      .set('Authorization', `Bearer ${t1.staff1Token}`)
      .send({ userId: t1.staff2Id, at: '2026-11-02T22:05:00+05:30' })
      .expect(403);

    // 3. Clock in across midnight: 2026-11-02 22:15 IST (late > 22:10!) and clock out 2026-11-03 02:15 IST
    const ciRes = await request(app.getHttpServer())
      .post('/attendance/clock-in')
      .set('Authorization', `Bearer ${t1.staff1Token}`)
      .send({ at: '2026-11-02T22:15:00+05:30' })
      .expect(201);
    const ciBody = ciRes.body as { id: string; businessDate: string; isLate: boolean };
    expect(ciBody.businessDate).toBe('2026-11-02');
    expect(ciBody.isLate).toBe(true);

    // 4. Double clock-in refused (409)
    await request(app.getHttpServer())
      .post('/attendance/clock-in')
      .set('Authorization', `Bearer ${t1.staff1Token}`)
      .send({ at: '2026-11-02T22:20:00+05:30' })
      .expect(409);

    // Clock out across midnight -> 240 workedMinutes
    const coRes = await request(app.getHttpServer())
      .post('/attendance/clock-out')
      .set('Authorization', `Bearer ${t1.staff1Token}`)
      .send({ at: '2026-11-03T02:15:00+05:30' })
      .expect(200);
    expect((coRes.body as { workedMinutes: number }).workedMinutes).toBe(240);

    // 5. Auto-close test: staff2 clocks in on 2026-11-03 for Day shift (09:00..17:00), forgets to clock out
    await request(app.getHttpServer())
      .put('/roster')
      .set('Authorization', `Bearer ${t1.ownerToken}`)
      .send({
        outletId: t1.outletId,
        userId: t1.staff2Id,
        date: '2026-11-03',
        shiftId: dayShiftId,
      })
      .expect(200);

    await request(app.getHttpServer())
      .post('/attendance/clock-in')
      .set('Authorization', `Bearer ${t1.staff2Token}`)
      .send({ at: '2026-11-03T09:05:00+05:30' })
      .expect(201);

    const autoRes = await attendanceService.autoCloseExpiredAttendances({
      tenantId: t1.tenantId,
      outletId: t1.outletId,
      targetBusinessDate: '2026-11-03',
    });
    expect(autoRes.closedCount).toBe(1);

    const autoRow = await ownerPrisma.attendance.findFirstOrThrow({
      where: { tenantId: t1.tenantId, userId: t1.staff2Id, businessDate: '2026-11-03' },
    });
    expect(autoRow.source).toBe('AUTO_CLOSE');
    expect(autoRow.isLate).toBe(false);
    // 09:05 to 17:00 = 475 minutes
    expect(autoRow.workedMinutes).toBe(475);

    // 6. Manager correction + manual entry -> audit logged
    await request(app.getHttpServer())
      .patch(`/attendance/${autoRow.id}`)
      .set('Authorization', `Bearer ${t1.ownerToken}`)
      .send({
        clockOutAt: '2026-11-03T17:15:00+05:30',
        reason: 'Staff stayed 15m extra',
      })
      .expect(200);

    // Manual entry for staff1 on 2026-11-04 for 120 minutes (50% of 240m night shift -> HALF_DAY!)
    await request(app.getHttpServer())
      .post('/attendance')
      .set('Authorization', `Bearer ${t1.ownerToken}`)
      .send({
        outletId: t1.outletId,
        userId: t1.staff1Id,
        businessDate: '2026-11-04',
        clockInAt: '2026-11-04T22:00:00+05:30',
        clockOutAt: '2026-11-05T00:00:00+05:30',
        reason: 'Half shift manual entry',
      })
      .expect(201);

    const auditLogs = await ownerPrisma.auditLog.findMany({
      where: {
        tenantId: t1.tenantId,
        action: { in: ['ATTENDANCE_CORRECTED', 'ATTENDANCE_MANUAL_CREATED'] },
      },
    });
    expect(auditLogs).toHaveLength(2);

    // 7. Leave types (auto-seeded Casual, Sick, Unpaid), leaves, and holiday for Nov 2026
    const ltRes = await request(app.getHttpServer())
      .get('/leave-types')
      .set('Authorization', `Bearer ${t1.ownerToken}`)
      .expect(200);
    const leaveTypes = ltRes.body as Array<{ id: string; name: string; isPaid: boolean }>;
    const casualLeave = leaveTypes.find((l) => l.name === 'Casual')!;
    const unpaidLeave = leaveTypes.find((l) => l.name === 'Unpaid')!;
    expect(casualLeave.isPaid).toBe(true);
    expect(unpaidLeave.isPaid).toBe(false);

    // Staff1: Casual leave on 2026-11-05 (Thu), Unpaid leave on 2026-11-06 (Fri)
    await request(app.getHttpServer())
      .post('/leaves')
      .set('Authorization', `Bearer ${t1.ownerToken}`)
      .send({
        outletId: t1.outletId,
        userId: t1.staff1Id,
        date: '2026-11-05',
        leaveTypeId: casualLeave.id,
      })
      .expect(201);
    await request(app.getHttpServer())
      .post('/leaves')
      .set('Authorization', `Bearer ${t1.ownerToken}`)
      .send({
        outletId: t1.outletId,
        userId: t1.staff1Id,
        date: '2026-11-06',
        leaveTypeId: unpaidLeave.id,
      })
      .expect(201);

    // Paid holiday on 2026-11-07 (Sat)
    await request(app.getHttpServer())
      .post('/holidays')
      .set('Authorization', `Bearer ${t1.ownerToken}`)
      .send({
        outletId: t1.outletId,
        date: '2026-11-07',
        name: 'Foundation Day',
        isPaid: true,
      })
      .expect(201);

    // 8. Monthly summary for 2026-11 (30 days; 5 Sundays in Nov 2026: 1, 8, 15, 22, 29)
    const sumRes = await request(app.getHttpServer())
      .get(`/attendance/summary?outletId=${t1.outletId}&month=2026-11`)
      .set('Authorization', `Bearer ${t1.ownerToken}`)
      .expect(200);

    const summary = sumRes.body as {
      staff: Array<{
        userId: string;
        days: Array<{ date: string; status: string; halfDayUnits: number }>;
        totals: {
          present: number;
          halfDays: number;
          paidLeave: number;
          unpaidLeave: number;
          weekOffs: number;
          holidays: number;
          absent: number;
          lateCount: number;
          workedHours: number;
        };
      }>;
    };

    const s1 = summary.staff.find((s) => s.userId === t1.staff1Id)!;
    expect(s1.totals.present).toBe(1); // 2026-11-02 (240/240 = 100%)
    expect(s1.totals.halfDays).toBe(1); // 2026-11-04 (120/240 = 50%)
    expect(s1.totals.paidLeave).toBe(1); // 2026-11-05
    expect(s1.totals.unpaidLeave).toBe(1); // 2026-11-06
    expect(s1.totals.holidays).toBe(1); // 2026-11-07
    expect(s1.totals.weekOffs).toBe(5); // 5 Sundays
    expect(s1.totals.absent).toBe(20); // 30 - 10 accounted days
    expect(s1.totals.lateCount).toBe(1);
    expect(s1.totals.workedHours).toBe(6); // 240 + 120 = 360m = 6h

    // 9. Cross-tenant isolation
    await request(app.getHttpServer())
      .get(`/shifts?outletId=${t1.outletId}`)
      .set('Authorization', `Bearer ${t2.ownerToken}`)
      .expect(404);

    await request(app.getHttpServer())
      .get(`/attendance/summary?outletId=${t1.outletId}&month=2026-11`)
      .set('Authorization', `Bearer ${t2.ownerToken}`)
      .expect(404);
  }, 60_000);
});
