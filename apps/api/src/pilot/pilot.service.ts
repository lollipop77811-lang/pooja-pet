import {
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { AuditService } from '../audit/audit.service.js';
import type { AuthenticatedUser } from '../auth/decorators/current-user.decorator.js';
import { EMAIL_SENDER, type EmailSender } from '../messaging/email-sender.interface.js';
import { PrismaAdminService } from '../prisma/prisma-admin.service.js';
import { PrismaMigrateService } from '../prisma/prisma-migrate.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { SubmitPilotFeedbackDto } from './dto/pilot.dto.js';

export interface WhatsNewNotes {
  version: string;
  date: string;
  title: string;
  items: string[];
}

export interface OutletWeekBucket {
  week: number;
  bills: number;
  failures: number;
}

export interface PilotOutletHealth {
  tenantId: string;
  tenantName: string;
  outletId: string;
  outletName: string;
  outletCode: string;
  billsPerDayAvg7d: number;
  activeDevices: number;
  offlineDevicesStale2h: number;
  syncedCommands7d: number;
  reviewItemsCount: number;
  printFailures7d: number;
  sentryErrorsCount: number | null;
  openSupportTickets: number;
  dayCloseCashDifferences: Array<{
    businessDate: string;
    differencePaise: number;
  }>;
  activationChecklist: string[];
  weeklyComparison: OutletWeekBucket[];
}

@Injectable()
export class PilotService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PilotService.name);
  private weeklyTimer: NodeJS.Timeout | null = null;
  private lastReportIsoWeek: string | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly prismaAdmin: PrismaAdminService,
    private readonly ownerPrisma: PrismaMigrateService,
    private readonly auditService: AuditService,
    @Inject(EMAIL_SENDER) private readonly emailSender: EmailSender,
  ) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;
    // Check every 30 minutes if it is Monday 09:00-09:59 IST (03:30-04:29 UTC)
    this.weeklyTimer = setInterval(() => {
      void this.maybeRunMondayMorningReport().catch((err) => {
        this.logger.error(`Weekly pilot report check failed: ${(err as Error).message}`);
      });
    }, 30 * 60 * 1000);
    this.weeklyTimer.unref?.();
  }

  onModuleDestroy() {
    if (this.weeklyTimer) {
      clearInterval(this.weeklyTimer);
      this.weeklyTimer = null;
    }
  }

  private async maybeRunMondayMorningReport(): Promise<void> {
    const now = new Date();
    // IST = UTC + 5:30
    const ist = new Date(now.getTime() + 330 * 60 * 1000);
    const isMonday = ist.getUTCDay() === 1;
    const isNineAmIst = ist.getUTCHours() === 9;
    const weekKey = `${ist.getUTCFullYear()}-${ist.getUTCMonth()}-${ist.getUTCDate()}`;
    if (isMonday && isNineAmIst && this.lastReportIsoWeek !== weekKey) {
      this.lastReportIsoWeek = weekKey;
      await this.sendWeeklyPilotReport();
    }
  }

  getWhatsNew(): WhatsNewNotes {
    const candidates = [
      resolve(process.cwd(), 'docs/release-notes.json'),
      resolve(process.cwd(), '../../docs/release-notes.json'),
    ];
    for (const filePath of candidates) {
      try {
        const raw = readFileSync(filePath, 'utf-8');
        return JSON.parse(raw) as WhatsNewNotes;
      } catch {
        // Try next path
      }
    }
    return {
      version: '1.0.0',
      date: new Date().toISOString().slice(0, 10),
      title: 'Latest Updates',
      items: ['Stability and performance improvements.'],
    };
  }

  async submitFeedback(user: AuthenticatedUser, dto: SubmitPilotFeedbackDto, ip: string) {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const created = await tx.pilotFeedback.create({
        data: {
          tenantId: user.tenantId,
          outletId: dto.outletId ?? user.outletId ?? null,
          userId: user.userId,
          app: dto.app,
          page: dto.page.trim(),
          comment: dto.comment.trim(),
          screenshot: dto.screenshot?.trim() || null,
        },
      });

      await this.auditService.record({
        tx,
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'PILOT_FEEDBACK_SUBMITTED',
        entityType: 'pilot_feedback',
        entityId: created.id,
        ip,
        metadata: { app: dto.app, page: created.page },
      });

      return created;
    });
  }

  async setPilotCohort(adminId: string, tenantId: string, isPilot: boolean, ip: string) {
    const existing = await this.ownerPrisma.tenant.findUnique({ where: { id: tenantId } });
    if (!existing) {
      throw new NotFoundException('Tenant not found');
    }

    const updated = await this.ownerPrisma.tenant.update({
      where: { id: tenantId },
      data: {
        isPilot,
        pilotStartedAt: isPilot ? (existing.pilotStartedAt ?? new Date()) : existing.pilotStartedAt,
      },
      select: { id: true, name: true, isPilot: true, pilotStartedAt: true },
    });

    await this.ownerPrisma.adminAuditLog.create({
      data: {
        adminId,
        action: isPilot ? 'PILOT_COHORT_ENABLED' : 'PILOT_COHORT_DISABLED',
        targetType: 'tenant',
        targetId: tenantId,
        targetTenantId: tenantId,
        ipAddress: ip,
        metadata: { isPilot },
      },
    });

    return updated;
  }

  private async fetchSentryErrorsForTenant(tenantId: string): Promise<number | null> {
    const token = process.env.SENTRY_API_TOKEN?.trim();
    const org = process.env.SENTRY_ORG_SLUG?.trim();
    const project = process.env.SENTRY_PROJECT_SLUG?.trim();
    if (!token || !org || !project) {
      return null;
    }

    try {
      const url = `https://sentry.io/api/0/projects/${org}/${project}/issues/?query=is:unresolved+tenantId:${tenantId}&statsPeriod=7d`;
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return null;
      const issues = (await res.json()) as unknown[];
      return Array.isArray(issues) ? issues.length : null;
    } catch {
      return null;
    }
  }

  async getPilotHealth(): Promise<{ outlets: PilotOutletHealth[]; generatedAt: string }> {
    const pilotTenants = await this.prismaAdmin.tenant.findMany({
      where: { isPilot: true },
      include: {
        outlets: { where: { archivedAt: null } },
        activationEvents: { select: { eventType: true } },
      },
      orderBy: { createdAt: 'asc' },
    });

    const now = Date.now();
    const sevenDaysAgo = new Date(now - 7 * 24 * 60 * 60 * 1000);
    const twoHoursAgo = new Date(now - 2 * 60 * 60 * 1000);
    const twentyEightDaysAgo = new Date(now - 28 * 24 * 60 * 60 * 1000);

    const results: PilotOutletHealth[] = [];

    for (const tenant of pilotTenants) {
      const sentryErrorsCount = await this.fetchSentryErrorsForTenant(tenant.id);
      const activationChecklist = tenant.activationEvents.map((e) => e.eventType);

      for (const outlet of tenant.outlets) {
        const [
          bills7d,
          devices,
          syncedCommands7d,
          reviewItemsCount,
          printFailures7d,
          openSupportTickets,
          cashDiffSessions,
          invoices28d,
          failedPrints28d,
        ] = await Promise.all([
          this.prismaAdmin.invoice.count({
            where: { tenantId: tenant.id, outletId: outlet.id, issuedAt: { gte: sevenDaysAgo } },
          }),
          this.prismaAdmin.posDevice.findMany({
            where: { tenantId: tenant.id, outletId: outlet.id, revokedAt: null },
            select: { id: true, lastSyncedAt: true },
          }),
          this.prismaAdmin.posOrder.count({
            where: {
              tenantId: tenant.id,
              outletId: outlet.id,
              deviceId: { not: null },
              receivedAt: { gte: sevenDaysAgo },
            },
          }),
          this.prismaAdmin.syncReview.count({
            where: { tenantId: tenant.id, outletId: outlet.id, status: 'PENDING' },
          }),
          this.prismaAdmin.printJob.count({
            where: {
              tenantId: tenant.id,
              outletId: outlet.id,
              status: 'FAILED',
              createdAt: { gte: sevenDaysAgo },
            },
          }),
          this.prismaAdmin.supportTicket.count({
            where: { tenantId: tenant.id, outletId: outlet.id, status: 'OPEN' },
          }),
          this.prismaAdmin.daySession.findMany({
            where: {
              tenantId: tenant.id,
              outletId: outlet.id,
              differencePaise: { not: 0 },
              closedAt: { gte: sevenDaysAgo },
            },
            orderBy: { closedAt: 'desc' },
            take: 7,
            select: { businessDate: true, differencePaise: true },
          }),
          this.prismaAdmin.invoice.findMany({
            where: { tenantId: tenant.id, outletId: outlet.id, issuedAt: { gte: twentyEightDaysAgo } },
            select: { issuedAt: true },
          }),
          this.prismaAdmin.printJob.findMany({
            where: {
              tenantId: tenant.id,
              outletId: outlet.id,
              status: 'FAILED',
              createdAt: { gte: twentyEightDaysAgo },
            },
            select: { createdAt: true },
          }),
        ]);

        const staleCount = devices.filter(
          (d) => !d.lastSyncedAt || d.lastSyncedAt < twoHoursAgo,
        ).length;

        const weeklyComparison: OutletWeekBucket[] = [1, 2, 3, 4].map((weekNum) => {
          const start = now - (5 - weekNum) * 7 * 24 * 60 * 60 * 1000;
          const end = now - (4 - weekNum) * 7 * 24 * 60 * 60 * 1000;
          const bills = invoices28d.filter(
            (i) => i.issuedAt.getTime() >= start && i.issuedAt.getTime() < end,
          ).length;
          const failures = failedPrints28d.filter(
            (p) => p.createdAt.getTime() >= start && p.createdAt.getTime() < end,
          ).length;
          return { week: weekNum, bills, failures };
        });

        results.push({
          tenantId: tenant.id,
          tenantName: tenant.name,
          outletId: outlet.id,
          outletName: outlet.name,
          outletCode: outlet.code,
          billsPerDayAvg7d: Number((bills7d / 7).toFixed(1)),
          activeDevices: devices.length,
          offlineDevicesStale2h: staleCount,
          syncedCommands7d,
          reviewItemsCount,
          printFailures7d,
          sentryErrorsCount,
          openSupportTickets,
          dayCloseCashDifferences: cashDiffSessions.map((s) => ({
            businessDate: s.businessDate,
            differencePaise: s.differencePaise ?? 0,
          })),
          activationChecklist,
          weeklyComparison,
        });
      }
    }

    return { outlets: results, generatedAt: new Date().toISOString() };
  }

  async listFeedback() {
    return this.prismaAdmin.pilotFeedback.findMany({
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: {
        tenant: { select: { id: true, name: true, isPilot: true } },
      },
    });
  }

  async sendWeeklyPilotReport(): Promise<{ sentTo: string[]; outletCount: number }> {
    const recipients = (process.env.PILOT_REPORT_EMAILS ?? process.env.ALERT_EMAILS ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    const health = await this.getPilotHealth();
    if (recipients.length === 0) {
      return { sentTo: [], outletCount: health.outlets.length };
    }

    const lines = health.outlets.map(
      (o) =>
        `${o.tenantName} / ${o.outletName} (${o.outletCode}): ${o.billsPerDayAvg7d} bills/day, ${o.activeDevices} devices (${o.offlineDevicesStale2h} stale), ${o.printFailures7d} print fails, ${o.reviewItemsCount} review items, ${o.openSupportTickets} open tickets`,
    );
    const text = `Weekly Pilot Health Summary (${health.generatedAt})\n\n${
      lines.length > 0 ? lines.join('\n') : 'No pilot outlets configured.'
    }`;
    const htmlRows = health.outlets
      .map(
        (o) =>
          `<tr><td>${o.tenantName} — ${o.outletName} (${o.outletCode})</td><td>${o.billsPerDayAvg7d}</td><td>${o.activeDevices} (${o.offlineDevicesStale2h} stale)</td><td>${o.printFailures7d}</td><td>${o.reviewItemsCount}</td><td>${o.openSupportTickets}</td></tr>`,
      )
      .join('');
    const html = `<h2>Weekly Pilot Health Summary</h2><table border="1" cellpadding="6" cellspacing="0"><thead><tr><th>Outlet</th><th>Bills/Day (7d)</th><th>Devices</th><th>Print Fails</th><th>Review Items</th><th>Open Tickets</th></tr></thead><tbody>${htmlRows}</tbody></table>`;

    for (const to of recipients) {
      await this.emailSender.sendEmail({
        to,
        subject: `Weekly Pilot Report (${health.outlets.length} outlets)`,
        text,
        html,
      });
    }

    return { sentTo: recipients, outletCount: health.outlets.length };
  }
}
