import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { randomInt, randomUUID } from 'crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { SYSTEM_ROLE_PERMISSIONS } from '../src/auth/rbac.constants.js';
import { PrismaMigrateService } from '../src/prisma/prisma-migrate.service.js';

describe('Payroll Integration Tests', () => {
  let app: INestApplication<App>;
  let ownerPrisma: PrismaMigrateService;
  let jwtService: JwtService;
  let trialPlanId: string;

  const createdTenantIds: string[] = [];

  function nextPhone(): string {
    return `+919${randomInt(100_000_000, 999_999_999)}`;
  }

  async function createTenantWithUsers(name: string) {
    const tenant = await ownerPrisma.tenant.create({
      data: { name, planId: trialPlanId },
    });
    createdTenantIds.push(tenant.id);

    for (const roleName of ['Owner', 'Manager', 'Cashier', 'Waiter']) {
      const role = await ownerPrisma.role.create({
        data: { tenantId: tenant.id, name: roleName, isSystem: true },
      });
      for (const code of SYSTEM_ROLE_PERMISSIONS[roleName] ?? []) {
        const perm = await ownerPrisma.permission.findUniqueOrThrow({
          where: { code },
        });
        await ownerPrisma.rolePermission.create({
          data: { roleId: role.id, permissionId: perm.id },
        });
      }
    }

    const ownerRole = await ownerPrisma.role.findFirstOrThrow({
      where: { tenantId: tenant.id, name: 'Owner' },
    });
    const managerRole = await ownerPrisma.role.findFirstOrThrow({
      where: { tenantId: tenant.id, name: 'Manager' },
    });
    const cashierRole = await ownerPrisma.role.findFirstOrThrow({
      where: { tenantId: tenant.id, name: 'Cashier' },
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

    const managerId = randomUUID();
    await ownerPrisma.appUser.create({
      data: {
        id: managerId,
        tenantId: tenant.id,
        name: `${name} Manager`,
        username: `mgr_${managerId.slice(0, 8)}`,
        phone: nextPhone(),
        roleId: managerRole.id,
        status: 'ACTIVE',
      },
    });
    const managerToken = jwtService.sign({
      userId: managerId,
      tenantId: tenant.id,
      role: 'Manager',
      permissions: SYSTEM_ROLE_PERMISSIONS.Manager ?? [],
    });

    const outletRes = await request(app.getHttpServer())
      .post('/outlets')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: `${name} Outlet`, businessType: 'RESTAURANT' })
      .expect(201);
    const outletId = (outletRes.body as { id: string }).id;

    await ownerPrisma.userOutlet.create({
      data: { tenantId: tenant.id, userId: managerId, outletId },
    });

    const createStaff = async (staffName: string) => {
      const id = randomUUID();
      await ownerPrisma.appUser.create({
        data: {
          id,
          tenantId: tenant.id,
          name: staffName,
          username: `staff_${id.slice(0, 8)}`,
          phone: nextPhone(),
          roleId: cashierRole.id,
          status: 'ACTIVE',
        },
      });
      await ownerPrisma.userOutlet.create({
        data: { tenantId: tenant.id, userId: id, outletId },
      });
      return id;
    };

    return {
      tenantId: tenant.id,
      tenantName: name,
      outletId,
      ownerId,
      ownerToken,
      managerId,
      managerToken,
      createStaff,
    };
  }

  async function seedFullPresentMonth(
    tenantId: string,
    outletId: string,
    userId: string,
    month: string,
    options?: {
      halfDayDates?: string[];
      unpaidLeaveDates?: string[];
      overtimeMinutesByDate?: Record<string, number>;
    },
  ) {
    const [y, m] = month.split('-').map(Number);
    const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const halfSet = new Set(options?.halfDayDates ?? []);
    const unpaidSet = new Set(options?.unpaidLeaveDates ?? []);

    const unpaidLeaveType = await ownerPrisma.leaveType.upsert({
      where: { tenantId_name: { tenantId, name: 'Unpaid' } },
      create: { tenantId, name: 'Unpaid', isPaid: false },
      update: {},
    });

    for (let d = 1; d <= daysInMonth; d += 1) {
      const date = `${month}-${String(d).padStart(2, '0')}`;
      if (unpaidSet.has(date)) {
        await ownerPrisma.leaveRecord.create({
          data: {
            tenantId,
            outletId,
            userId,
            date,
            leaveTypeId: unpaidLeaveType.id,
            halfDay: false,
            createdBy: userId,
          },
        });
        continue;
      }

      const ot = options?.overtimeMinutesByDate?.[date] ?? 0;
      // Default shift is 480 mins when no shift assigned; 240 mins = 50% (HALF_DAY), 480 = 100% (PRESENT)
      const workedMinutes = halfSet.has(date) ? 240 : 480 + ot;
      const clockInAt = new Date(`${date}T09:00:00.000+05:30`);
      const clockOutAt = new Date(clockInAt.getTime() + workedMinutes * 60_000);
      await ownerPrisma.attendance.create({
        data: {
          tenantId,
          outletId,
          userId,
          businessDate: date,
          clockInAt,
          clockOutAt,
          source: 'MANUAL',
          workedMinutes,
        },
      });
    }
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

    ownerPrisma = moduleRef.get(PrismaMigrateService);
    jwtService = moduleRef.get(JwtService);

    const plan = await ownerPrisma.plan.upsert({
      where: { code: 'TRIAL' },
      create: {
        code: 'TRIAL',
        name: 'Trial',
        maxOutlets: 5,
        maxUsers: 50,
        modules: ['orders', 'kds', 'inventory', 'payroll', 'staff'],
        priceMonthlyPaise: 0,
      },
      update: {
        modules: ['orders', 'kds', 'inventory', 'payroll', 'staff'],
      },
    });
    trialPlanId = plan.id;
  });

  afterAll(async () => {
    for (const tenantId of createdTenantIds) {
      await ownerPrisma.tenant.delete({ where: { id: tenantId } }).catch(() => undefined);
    }
    await app.close();
  });

  it('calculates full month on each divisor (CALENDAR_DAYS, FIXED_30, FIXED_26) and caps at monthly amount', async () => {
    const t = await createTenantWithUsers('Divisor Cafe');
    const staffCal = await t.createStaff('Staff Calendar');
    const staff30 = await t.createStaff('Staff Fixed30');
    const staff26 = await t.createStaff('Staff Fixed26');

    await request(app.getHttpServer())
      .post('/salary-structures')
      .set('Authorization', `Bearer ${t.ownerToken}`)
      .send({
        userId: staffCal,
        effectiveFrom: '2026-03-01',
        payType: 'MONTHLY',
        amountPaise: 3_100_000,
        dayDivisor: 'CALENDAR_DAYS',
      })
      .expect(201);

    await request(app.getHttpServer())
      .post('/salary-structures')
      .set('Authorization', `Bearer ${t.ownerToken}`)
      .send({
        userId: staff30,
        effectiveFrom: '2026-03-01',
        payType: 'MONTHLY',
        amountPaise: 3_000_000,
        dayDivisor: 'FIXED_30',
      })
      .expect(201);

    await request(app.getHttpServer())
      .post('/salary-structures')
      .set('Authorization', `Bearer ${t.ownerToken}`)
      .send({
        userId: staff26,
        effectiveFrom: '2026-03-01',
        payType: 'MONTHLY',
        amountPaise: 2_600_000,
        dayDivisor: 'FIXED_26',
      })
      .expect(201);

    // March 2026 has 31 days -> 62 payable half-days
    await seedFullPresentMonth(t.tenantId, t.outletId, staffCal, '2026-03');
    await seedFullPresentMonth(t.tenantId, t.outletId, staff30, '2026-03');
    await seedFullPresentMonth(t.tenantId, t.outletId, staff26, '2026-03');

    const sheetRes = await request(app.getHttpServer())
      .post('/salary-sheets')
      .set('Authorization', `Bearer ${t.ownerToken}`)
      .send({ month: '2026-03', outletId: t.outletId })
      .expect(201);

    const lines = (sheetRes.body as { lines: Array<{ userId: string; payableHalfDays: number; grossPaise: number; netPaise: number }> }).lines;
    const calLine = lines.find((l) => l.userId === staffCal)!;
    const f30Line = lines.find((l) => l.userId === staff30)!;
    const f26Line = lines.find((l) => l.userId === staff26)!;

    expect(calLine.payableHalfDays).toBe(62);
    expect(calLine.grossPaise).toBe(3_100_000);
    expect(f30Line.payableHalfDays).toBe(62);
    expect(f30Line.grossPaise).toBe(3_000_000); // capped at monthly amount
    expect(f26Line.payableHalfDays).toBe(62);
    expect(f26Line.grossPaise).toBe(2_600_000); // capped at monthly amount
  });

  it('calculates half days, unpaid leave, and overtime accurately in integer paise', async () => {
    const t = await createTenantWithUsers('HalfDay Bistro');
    const staffId = await t.createStaff('Asha Cook');

    await request(app.getHttpServer())
      .post('/salary-structures')
      .set('Authorization', `Bearer ${t.ownerToken}`)
      .send({
        userId: staffId,
        effectiveFrom: '2026-04-01',
        payType: 'MONTHLY',
        amountPaise: 3_000_000, // Rs 30,000
        overtimeRatePaisePerHour: 20_000, // Rs 200/hr
        dayDivisor: 'FIXED_30',
      })
      .expect(201);

    // April 2026 = 30 days. 2 unpaid leaves (0), 4 half days (4), 24 present (48) => 52 half-days
    // Overtime: 90 mins on 2026-04-05 => roundHalfUp(90 * 20000 / 60) = 30,000 paise
    await seedFullPresentMonth(t.tenantId, t.outletId, staffId, '2026-04', {
      unpaidLeaveDates: ['2026-04-01', '2026-04-02'],
      halfDayDates: ['2026-04-03', '2026-04-04', '2026-04-05', '2026-04-06'],
      overtimeMinutesByDate: { '2026-04-07': 90 },
    });

    const sheetRes = await request(app.getHttpServer())
      .post('/salary-sheets')
      .set('Authorization', `Bearer ${t.ownerToken}`)
      .send({ month: '2026-04', outletId: t.outletId })
      .expect(201);

    const line = (sheetRes.body as { lines: Array<{ userId: string; payableHalfDays: number; grossPaise: number; overtimePaise: number; netPaise: number }> }).lines[0];
    expect(line.payableHalfDays).toBe(52);
    expect(line.grossPaise).toBe(2_600_000); // 3000000 * 52 / 60 = 2600000
    expect(line.overtimePaise).toBe(30_000);
    expect(line.netPaise).toBe(2_630_000);
  });

  it('handles mid-month salary change and mid-month joining', async () => {
    const t = await createTenantWithUsers('MidMonth Kitchen');
    const changerId = await t.createStaff('Salary Changer');
    const joinerId = await t.createStaff('MidMonth Joiner');

    // Changer: Rs 20,000 from Mar 1..15 (30 half-days -> 1,000,000), Rs 30,000 from Mar 16..31 (32 half-days -> 1,600,000)
    await request(app.getHttpServer())
      .post('/salary-structures')
      .set('Authorization', `Bearer ${t.ownerToken}`)
      .send({
        userId: changerId,
        effectiveFrom: '2026-03-01',
        payType: 'MONTHLY',
        amountPaise: 2_000_000,
        dayDivisor: 'FIXED_30',
      })
      .expect(201);

    await request(app.getHttpServer())
      .post('/salary-structures')
      .set('Authorization', `Bearer ${t.ownerToken}`)
      .send({
        userId: changerId,
        effectiveFrom: '2026-03-16',
        payType: 'MONTHLY',
        amountPaise: 3_000_000,
        dayDivisor: 'FIXED_30',
      })
      .expect(201);

    await seedFullPresentMonth(t.tenantId, t.outletId, changerId, '2026-03');

    // Joiner: joins on 2026-04-16 in 30-day April -> 15 days = 30 half-days -> 1,500,000
    await request(app.getHttpServer())
      .post('/salary-structures')
      .set('Authorization', `Bearer ${t.ownerToken}`)
      .send({
        userId: joinerId,
        effectiveFrom: '2026-04-16',
        payType: 'MONTHLY',
        amountPaise: 3_000_000,
        dayDivisor: 'FIXED_30',
      })
      .expect(201);

    // Even if week-off roster exists for Sundays in April, days before 2026-04-16 are excluded
    await ownerPrisma.roster.create({
      data: {
        tenantId: t.tenantId,
        outletId: t.outletId,
        userId: joinerId,
        weekday: 0,
        isWeekOff: true,
      },
    });
    for (let d = 16; d <= 30; d += 1) {
      const date = `2026-04-${String(d).padStart(2, '0')}`;
      const clockInAt = new Date(`${date}T09:00:00.000+05:30`);
      await ownerPrisma.attendance.create({
        data: {
          tenantId: t.tenantId,
          outletId: t.outletId,
          userId: joinerId,
          businessDate: date,
          clockInAt,
          clockOutAt: new Date(clockInAt.getTime() + 480 * 60_000),
          source: 'MANUAL',
          workedMinutes: 480,
        },
      });
    }

    const marSheet = await request(app.getHttpServer())
      .post('/salary-sheets')
      .set('Authorization', `Bearer ${t.ownerToken}`)
      .send({ month: '2026-03', outletId: t.outletId })
      .expect(201);

    const changerLine = (marSheet.body as { lines: Array<{ userId: string; payableHalfDays: number; grossPaise: number }> }).lines.find(
      (l) => l.userId === changerId,
    )!;
    expect(changerLine.payableHalfDays).toBe(62);
    expect(changerLine.grossPaise).toBe(2_600_000);

    const aprSheet = await request(app.getHttpServer())
      .post('/salary-sheets')
      .set('Authorization', `Bearer ${t.ownerToken}`)
      .send({ month: '2026-04', outletId: t.outletId })
      .expect(201);

    const joinerLine = (aprSheet.body as { lines: Array<{ userId: string; payableHalfDays: number; grossPaise: number }> }).lines.find(
      (l) => l.userId === joinerId,
    )!;
    expect(joinerLine.payableHalfDays).toBe(30);
    expect(joinerLine.grossPaise).toBe(1_500_000);
  });

  it('calculates daily wage accurately', async () => {
    const t = await createTenantWithUsers('Daily Wage Diner');
    const dailyStaff = await t.createStaff('Daily Helper');

    await request(app.getHttpServer())
      .post('/salary-structures')
      .set('Authorization', `Bearer ${t.ownerToken}`)
      .send({
        userId: dailyStaff,
        effectiveFrom: '2026-04-01',
        payType: 'DAILY',
        amountPaise: 50_000, // Rs 500/day
      })
      .expect(201);

    // 30-day April: 4 unpaid leaves (0), 1 half day (1), 25 present (50) => 51 half-days
    // gross = roundHalfUp(50000 * 51 / 2) = 1,275,000
    await seedFullPresentMonth(t.tenantId, t.outletId, dailyStaff, '2026-04', {
      unpaidLeaveDates: ['2026-04-01', '2026-04-02', '2026-04-03', '2026-04-04'],
      halfDayDates: ['2026-04-05'],
    });

    const sheetRes = await request(app.getHttpServer())
      .post('/salary-sheets')
      .set('Authorization', `Bearer ${t.ownerToken}`)
      .send({ month: '2026-04', outletId: t.outletId })
      .expect(201);

    const line = (sheetRes.body as { lines: Array<{ payableHalfDays: number; grossPaise: number }> }).lines[0];
    expect(line.payableHalfDays).toBe(51);
    expect(line.grossPaise).toBe(1_275_000);
  });

  it('recovers advance over 3 months, carries unrecovered balance when net hits 0, and supports finalize/reopen/mark-paid/export/payslip', async () => {
    const t = await createTenantWithUsers('Advance Palace');
    const staffId = await t.createStaff('Vikram Chef');

    await request(app.getHttpServer())
      .post('/salary-structures')
      .set('Authorization', `Bearer ${t.ownerToken}`)
      .send({
        userId: staffId,
        effectiveFrom: '2026-01-01',
        payType: 'DAILY',
        amountPaise: 50_000, // Rs 500/day
      })
      .expect(201);

    await request(app.getHttpServer())
      .post('/salary-advances')
      .set('Authorization', `Bearer ${t.ownerToken}`)
      .send({
        userId: staffId,
        date: '2026-01-05',
        amountPaise: 250_000, // Rs 2,500
        recoverPerMonthPaise: 100_000, // Rs 1,000/month
        note: 'Medical advance',
      })
      .expect(201);

    // Month 1 (2026-01): 10 days present => gross 500,000, recovery 100,000, net 400,000
    for (let d = 1; d <= 10; d += 1) {
      const date = `2026-01-${String(d).padStart(2, '0')}`;
      const clockInAt = new Date(`${date}T09:00:00.000+05:30`);
      await ownerPrisma.attendance.create({
        data: {
          tenantId: t.tenantId,
          outletId: t.outletId,
          userId: staffId,
          businessDate: date,
          clockInAt,
          clockOutAt: new Date(clockInAt.getTime() + 480 * 60_000),
          source: 'MANUAL',
          workedMinutes: 480,
        },
      });
    }

    const s1 = await request(app.getHttpServer())
      .post('/salary-sheets')
      .set('Authorization', `Bearer ${t.ownerToken}`)
      .send({ month: '2026-01', outletId: t.outletId })
      .expect(201);
    const s1Id = (s1.body as { id: string }).id;
    const s1Line = (s1.body as { lines: Array<{ id: string; grossPaise: number; advanceRecoveryPaise: number; netPaise: number }> }).lines[0];
    expect(s1Line.grossPaise).toBe(500_000);
    expect(s1Line.advanceRecoveryPaise).toBe(100_000);
    expect(s1Line.netPaise).toBe(400_000);

    await request(app.getHttpServer())
      .post(`/salary-sheets/${s1Id}/finalize`)
      .set('Authorization', `Bearer ${t.ownerToken}`)
      .expect(201);

    // Finalized sheet cannot be edited
    await request(app.getHttpServer())
      .patch(`/salary-sheets/${s1Id}/lines/${s1Line.id}`)
      .set('Authorization', `Bearer ${t.ownerToken}`)
      .send({ bonusPaise: 10_000 })
      .expect(409);

    // Month 2 (2026-02): only 1 day worked => gross 50,000 (< 100,000 scheduled recovery) => recovery capped at 50,000, net = 0
    const febIn = new Date('2026-02-05T09:00:00.000+05:30');
    await ownerPrisma.attendance.create({
      data: {
        tenantId: t.tenantId,
        outletId: t.outletId,
        userId: staffId,
        businessDate: '2026-02-05',
        clockInAt: febIn,
        clockOutAt: new Date(febIn.getTime() + 480 * 60_000),
        source: 'MANUAL',
        workedMinutes: 480,
      },
    });

    const s2 = await request(app.getHttpServer())
      .post('/salary-sheets')
      .set('Authorization', `Bearer ${t.ownerToken}`)
      .send({ month: '2026-02', outletId: t.outletId })
      .expect(201);
    const s2Id = (s2.body as { id: string }).id;
    const s2Line = (s2.body as { lines: Array<{ id: string; grossPaise: number; advanceRecoveryPaise: number; netPaise: number }> }).lines[0];
    expect(s2Line.grossPaise).toBe(50_000);
    expect(s2Line.advanceRecoveryPaise).toBe(50_000);
    expect(s2Line.netPaise).toBe(0);

    // Also verify otherDeduction exceeding gross never produces negative net
    const patchedS2 = await request(app.getHttpServer())
      .patch(`/salary-sheets/${s2Id}/lines/${s2Line.id}`)
      .set('Authorization', `Bearer ${t.ownerToken}`)
      .send({ otherDeductionPaise: 999_999, deductionNote: 'Test cap' })
      .expect(200);
    expect((patchedS2.body as { netPaise: number; advanceRecoveryPaise: number }).netPaise).toBe(0);
    expect((patchedS2.body as { advanceRecoveryPaise: number }).advanceRecoveryPaise).toBe(0);

    // Reset otherDeduction to 0 and finalize Month 2
    await request(app.getHttpServer())
      .patch(`/salary-sheets/${s2Id}/lines/${s2Line.id}`)
      .set('Authorization', `Bearer ${t.ownerToken}`)
      .send({ otherDeductionPaise: 0, deductionNote: null })
      .expect(200);
    await request(app.getHttpServer())
      .post(`/salary-sheets/${s2Id}/finalize`)
      .set('Authorization', `Bearer ${t.ownerToken}`)
      .expect(201);

    // Month 3 (2026-03): 10 days => gross 500,000, remaining advance = 250,000 - 100,000 - 50,000 = 100,000
    for (let d = 1; d <= 10; d += 1) {
      const date = `2026-03-${String(d).padStart(2, '0')}`;
      const clockInAt = new Date(`${date}T09:00:00.000+05:30`);
      await ownerPrisma.attendance.create({
        data: {
          tenantId: t.tenantId,
          outletId: t.outletId,
          userId: staffId,
          businessDate: date,
          clockInAt,
          clockOutAt: new Date(clockInAt.getTime() + 480 * 60_000),
          source: 'MANUAL',
          workedMinutes: 480,
        },
      });
    }

    const s3 = await request(app.getHttpServer())
      .post('/salary-sheets')
      .set('Authorization', `Bearer ${t.ownerToken}`)
      .send({ month: '2026-03', outletId: t.outletId })
      .expect(201);
    const s3Id = (s3.body as { id: string }).id;
    const s3Line = (s3.body as { lines: Array<{ id: string; grossPaise: number; advanceRecoveryPaise: number; netPaise: number }> }).lines[0];
    expect(s3Line.grossPaise).toBe(500_000);
    expect(s3Line.advanceRecoveryPaise).toBe(100_000);
    expect(s3Line.netPaise).toBe(400_000);

    // Reopen Month 1, verify audit log, then re-finalize and mark paid
    await request(app.getHttpServer())
      .post(`/salary-sheets/${s1Id}/reopen`)
      .set('Authorization', `Bearer ${t.ownerToken}`)
      .send({ reason: 'Add festival bonus' })
      .expect(201);

    const reopenAudit = await ownerPrisma.auditLog.findFirst({
      where: {
        tenantId: t.tenantId,
        action: 'SALARY_SHEET_REOPENED',
        entityId: s1Id,
      },
    });
    expect(reopenAudit).toBeTruthy();
    expect((reopenAudit?.metadata as { reason?: string } | undefined)?.reason).toBe(
      'Add festival bonus',
    );

    await request(app.getHttpServer())
      .patch(`/salary-sheets/${s1Id}/lines/${s1Line.id}`)
      .set('Authorization', `Bearer ${t.ownerToken}`)
      .send({ bonusPaise: 25_000 })
      .expect(200);

    await request(app.getHttpServer())
      .post(`/salary-sheets/${s1Id}/finalize`)
      .set('Authorization', `Bearer ${t.ownerToken}`)
      .expect(201);

    await request(app.getHttpServer())
      .post(`/salary-sheets/${s1Id}/lines/${s1Line.id}/mark-paid`)
      .set('Authorization', `Bearer ${t.ownerToken}`)
      .send({ mode: 'BANK_TRANSFER', ref: 'UTR123456' })
      .expect(201);

    const paidSheet = await request(app.getHttpServer())
      .get(`/salary-sheets/${s1Id}`)
      .set('Authorization', `Bearer ${t.ownerToken}`)
      .expect(200);
    expect((paidSheet.body as { status: string }).status).toBe('PAID');

    // Exports & Payslip PDF
    const xlsxRes = await request(app.getHttpServer())
      .get(`/salary-sheets/${s1Id}/export?format=xlsx`)
      .set('Authorization', `Bearer ${t.ownerToken}`)
      .expect(200);
    expect(xlsxRes.headers['content-type']).toContain('spreadsheetml.sheet');

    const pdfRes = await request(app.getHttpServer())
      .get(`/salary-sheets/${s1Id}/export?format=pdf`)
      .set('Authorization', `Bearer ${t.ownerToken}`)
      .expect(200);
    expect(pdfRes.headers['content-type']).toContain('application/pdf');
    expect(Buffer.from(pdfRes.body as Buffer).toString('ascii')).toContain('%PDF-1.4');

    const payslipRes = await request(app.getHttpServer())
      .get(`/salary-sheets/${s1Id}/lines/${s1Line.id}/payslip`)
      .set('Authorization', `Bearer ${t.ownerToken}`)
      .expect(200);
    expect(payslipRes.headers['content-type']).toContain('application/pdf');
    const payslipText = Buffer.from(payslipRes.body as Buffer)
      .toString('ascii')
      .replaceAll('\\(', '(')
      .replaceAll('\\)', ')');
    expect(payslipText).toContain('%PDF-1.4');
    expect(payslipText).toContain('Advance Palace');
    expect(payslipText).toContain('Vikram Chef');
    expect(payslipText).toContain(
      'Statutory deductions (PF, ESI, TDS, professional tax) are not calculated in this version.',
    );

    // Silence unused variable warning
    expect(s3Id).toBeTruthy();
  });

  it('denies Manager (403) on every salary endpoint and enforces tenant isolation', async () => {
    const tA = await createTenantWithUsers('Tenant A Payroll');
    const tB = await createTenantWithUsers('Tenant B Payroll');
    const staffA = await tA.createStaff('Staff A');

    const structRes = await request(app.getHttpServer())
      .post('/salary-structures')
      .set('Authorization', `Bearer ${tA.ownerToken}`)
      .send({
        userId: staffA,
        effectiveFrom: '2026-03-01',
        payType: 'MONTHLY',
        amountPaise: 2_000_000,
      })
      .expect(201);
    const structId = (structRes.body as { id: string }).id;

    const advRes = await request(app.getHttpServer())
      .post('/salary-advances')
      .set('Authorization', `Bearer ${tA.ownerToken}`)
      .send({
        userId: staffA,
        date: '2026-03-01',
        amountPaise: 50_000,
        recoverPerMonthPaise: 25_000,
      })
      .expect(201);
    const advId = (advRes.body as { id: string }).id;

    const sheetRes = await request(app.getHttpServer())
      .post('/salary-sheets')
      .set('Authorization', `Bearer ${tA.ownerToken}`)
      .send({ month: '2026-03', outletId: tA.outletId })
      .expect(201);
    const sheetId = (sheetRes.body as { id: string }).id;
    const lineId = (sheetRes.body as { lines: Array<{ id: string }> }).lines[0].id;

    // Manager gets 403 on EVERY salary endpoint
    await request(app.getHttpServer()).get('/salary-structures').set('Authorization', `Bearer ${tA.managerToken}`).expect(403);
    await request(app.getHttpServer()).post('/salary-structures').set('Authorization', `Bearer ${tA.managerToken}`).send({}).expect(403);
    await request(app.getHttpServer()).patch(`/salary-structures/${structId}`).set('Authorization', `Bearer ${tA.managerToken}`).send({}).expect(403);
    await request(app.getHttpServer()).delete(`/salary-structures/${structId}`).set('Authorization', `Bearer ${tA.managerToken}`).expect(403);

    await request(app.getHttpServer()).get('/salary-advances').set('Authorization', `Bearer ${tA.managerToken}`).expect(403);
    await request(app.getHttpServer()).post('/salary-advances').set('Authorization', `Bearer ${tA.managerToken}`).send({}).expect(403);
    await request(app.getHttpServer()).patch(`/salary-advances/${advId}`).set('Authorization', `Bearer ${tA.managerToken}`).send({}).expect(403);
    await request(app.getHttpServer()).delete(`/salary-advances/${advId}`).set('Authorization', `Bearer ${tA.managerToken}`).expect(403);

    await request(app.getHttpServer()).get('/salary-sheets').set('Authorization', `Bearer ${tA.managerToken}`).expect(403);
    await request(app.getHttpServer()).get(`/salary-sheets/${sheetId}`).set('Authorization', `Bearer ${tA.managerToken}`).expect(403);
    await request(app.getHttpServer()).post('/salary-sheets').set('Authorization', `Bearer ${tA.managerToken}`).send({}).expect(403);
    await request(app.getHttpServer()).patch(`/salary-sheets/${sheetId}/lines/${lineId}`).set('Authorization', `Bearer ${tA.managerToken}`).send({}).expect(403);
    await request(app.getHttpServer()).post(`/salary-sheets/${sheetId}/recalculate`).set('Authorization', `Bearer ${tA.managerToken}`).expect(403);
    await request(app.getHttpServer()).post(`/salary-sheets/${sheetId}/finalize`).set('Authorization', `Bearer ${tA.managerToken}`).expect(403);
    await request(app.getHttpServer()).post(`/salary-sheets/${sheetId}/reopen`).set('Authorization', `Bearer ${tA.managerToken}`).send({ reason: 'test' }).expect(403);
    await request(app.getHttpServer()).post(`/salary-sheets/${sheetId}/lines/${lineId}/mark-paid`).set('Authorization', `Bearer ${tA.managerToken}`).send({ mode: 'CASH' }).expect(403);
    await request(app.getHttpServer()).get(`/salary-sheets/${sheetId}/export?format=pdf`).set('Authorization', `Bearer ${tA.managerToken}`).expect(403);
    await request(app.getHttpServer()).get(`/salary-sheets/${sheetId}/lines/${lineId}/payslip`).set('Authorization', `Bearer ${tA.managerToken}`).expect(403);

    // Tenant B isolation: cannot view or modify Tenant A's records
    const bStructs = await request(app.getHttpServer()).get('/salary-structures').set('Authorization', `Bearer ${tB.ownerToken}`).expect(200);
    expect((bStructs.body as unknown[]).length).toBe(0);

    const bSheets = await request(app.getHttpServer()).get('/salary-sheets').set('Authorization', `Bearer ${tB.ownerToken}`).expect(200);
    expect((bSheets.body as unknown[]).length).toBe(0);

    await request(app.getHttpServer()).get(`/salary-sheets/${sheetId}`).set('Authorization', `Bearer ${tB.ownerToken}`).expect(404);
    await request(app.getHttpServer()).patch(`/salary-structures/${structId}`).set('Authorization', `Bearer ${tB.ownerToken}`).send({ amountPaise: 100 }).expect(404);
    await request(app.getHttpServer()).post(`/salary-sheets/${sheetId}/finalize`).set('Authorization', `Bearer ${tB.ownerToken}`).expect(404);
  });
});
