import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AuditService } from '../audit/audit.service.js';
import type { AuthenticatedUser } from '../auth/decorators/current-user.decorator.js';
import { EMAIL_SENDER, type EmailSender } from '../messaging/email-sender.interface.js';
import { PrismaMigrateService } from '../prisma/prisma-migrate.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { sanitizeSpreadsheetCell } from '../reports/report-export.util.js';
import type {
  AnonymiseDinerDto,
  RequestClosureDto,
  UpdateRetentionSettingsDto,
} from './dto/privacy.dto.js';
import { buildZipBuffer, type ZipEntryInput } from './zip.util.js';

const EXPORT_TTL_HOURS = 24;
const CLOSURE_GRACE_DAYS = 30;
const LOCAL_EXPORT_DIR = join(tmpdir(), 'pooja-pos-privacy-exports');

export function maskDinerPhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const trimmed = phone.trim();
  if (trimmed.length <= 4) return '****';
  return `${'*'.repeat(Math.max(4, trimmed.length - 4))}${trimmed.slice(-4)}`;
}

export function maskDinerName(name: string | null | undefined): string | null {
  if (!name) return null;
  const trimmed = name.trim();
  if (!trimmed) return null;
  return trimmed
    .split(/\s+/)
    .map((part) => (part.length <= 1 ? '*' : `${part[0]}***`))
    .join(' ');
}

function toCsv(rows: Array<Record<string, unknown>>): string {
  if (rows.length === 0) return '';
  const headers = Array.from(
    rows.reduce((set, row) => {
      for (const key of Object.keys(row)) set.add(key);
      return set;
    }, new Set<string>()),
  );
  const formatCell = (val: unknown): string => {
    const raw =
      val === null || val === undefined
        ? ''
        : typeof val === 'object'
          ? JSON.stringify(val)
          : String(val);
    const safe = sanitizeSpreadsheetCell(raw);
    return /[",\n\r]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
  };
  return [
    headers.map(formatCell).join(','),
    ...rows.map((r) => headers.map((h) => formatCell(r[h])).join(',')),
  ].join('\r\n');
}

@Injectable()
export class PrivacyService {
  private readonly logger = new Logger(PrivacyService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ownerPrisma: PrismaMigrateService,
    private readonly auditService: AuditService,
    @Inject(EMAIL_SENDER) private readonly emailSender: EmailSender,
  ) {}

  private assertOwner(user: AuthenticatedUser) {
    if (user.role !== 'OWNER') {
      throw new ForbiddenException('Only the business Owner can perform this privacy action');
    }
  }

  async requestDataExport(user: AuthenticatedUser, ip: string) {
    this.assertOwner(user);

    const job = await this.prisma.withTenant(user.tenantId, async (tx) => {
      const created = await tx.dataExportJob.create({
        data: {
          tenantId: user.tenantId,
          requestedBy: user.userId,
          status: 'PENDING',
        },
      });
      await this.auditService.record({
        tx,
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'DATA_EXPORT_REQUESTED',
        entityType: 'data_export_job',
        entityId: created.id,
        ip,
      });
      return created;
    });

    // Build archive in background so HTTP response returns immediately
    setImmediate(() => {
      void this.processDataExportJob(user.tenantId, user.userId, job.id).catch((err) => {
        this.logger.error(`Data export job ${job.id} failed: ${(err as Error).message}`);
      });
    });

    return {
      id: job.id,
      status: job.status,
      createdAt: job.createdAt,
    };
  }

  async processDataExportJob(tenantId: string, ownerUserId: string, jobId: string): Promise<void> {
    await this.ownerPrisma.dataExportJob.update({
      where: { id: jobId },
      data: { status: 'PROCESSING' },
    });

    try {
      const bundle = await this.prisma.withTenant(tenantId, async (tx) => {
        const [
          menuItems,
          orders,
          invoices,
          staff,
          attendance,
          salarySheets,
          ingredients,
          auditLogs,
          owner,
        ] = await Promise.all([
          tx.menuItem.findMany({ where: { tenantId }, include: { variants: true } }),
          tx.posOrder.findMany({ where: { tenantId }, include: { items: true, payments: true } }),
          tx.invoice.findMany({ where: { tenantId } }),
          tx.appUser.findMany({
            where: { tenantId },
            select: {
              id: true,
              name: true,
              username: true,
              phone: true,
              email: true,
              status: true,
              createdAt: true,
              archivedAt: true,
            },
          }),
          tx.attendance.findMany({ where: { tenantId } }),
          tx.salarySheet.findMany({ where: { tenantId }, include: { lines: true } }),
          tx.ingredient.findMany({ where: { tenantId } }),
          tx.auditLog.findMany({ where: { tenantId }, orderBy: { createdAt: 'desc' }, take: 5000 }),
          tx.appUser.findFirst({ where: { id: ownerUserId, tenantId }, select: { email: true } }),
        ]);

        const dinerMap = new Map<string, { phone: string; name: string | null; orderCount: number }>();
        for (const o of orders) {
          if (o.customerPhone) {
            const existing = dinerMap.get(o.customerPhone);
            if (existing) {
              existing.orderCount += 1;
            } else {
              dinerMap.set(o.customerPhone, {
                phone: o.customerPhone,
                name: o.customerName ?? null,
                orderCount: 1,
              });
            }
          }
        }
        const customers = Array.from(dinerMap.values());

        return {
          ownerEmail: owner?.email ?? null,
          datasets: {
            menu: menuItems,
            orders,
            invoices,
            customers,
            staff,
            attendance,
            salary: salarySheets,
            inventory: ingredients,
            audit_log: auditLogs,
          },
        };
      });

      const entries: ZipEntryInput[] = [];
      for (const [name, rows] of Object.entries(bundle.datasets)) {
        entries.push({ name: `${name}.json`, content: JSON.stringify(rows, null, 2) });
        entries.push({
          name: `${name}.csv`,
          content: toCsv(rows as unknown as Array<Record<string, unknown>>),
        });
      }

      const zipBuf = buildZipBuffer(entries);
      mkdirSync(LOCAL_EXPORT_DIR, { recursive: true });
      const storageKey = `${tenantId}-${jobId}.zip`;
      writeFileSync(join(LOCAL_EXPORT_DIR, storageKey), zipBuf);

      const rawToken = randomBytes(24).toString('hex');
      const tokenHash = createHash('sha256').update(rawToken).digest('hex');
      const expiresAt = new Date(Date.now() + EXPORT_TTL_HOURS * 60 * 60 * 1000);

      await this.ownerPrisma.dataExportJob.update({
        where: { id: jobId },
        data: {
          status: 'READY',
          storageKey,
          downloadTokenHash: tokenHash,
          expiresAt,
        },
      });

      if (bundle.ownerEmail) {
        const baseUrl = (process.env.API_PUBLIC_URL ?? 'http://localhost:3000').replace(/\/$/, '');
        const downloadUrl = `${baseUrl}/privacy/exports/${jobId}/download?token=${rawToken}`;
        await this.emailSender.sendEmail({
          to: bundle.ownerEmail,
          subject: 'Your business data export is ready',
          text: `Your full business data export is ready. Download within ${EXPORT_TTL_HOURS} hours: ${downloadUrl}`,
          html: `<p>Your full business data export is ready.</p><p><a href="${downloadUrl}">Download ZIP</a> (expires in ${EXPORT_TTL_HOURS} hours).</p>`,
        });
      }
    } catch (err) {
      await this.ownerPrisma.dataExportJob.update({
        where: { id: jobId },
        data: { status: 'FAILED', error: (err as Error).message.slice(0, 500) },
      });
    }
  }

  async listExports(user: AuthenticatedUser) {
    this.assertOwner(user);
    return this.prisma.withTenant(user.tenantId, (tx) =>
      tx.dataExportJob.findMany({
        where: { tenantId: user.tenantId },
        orderBy: { createdAt: 'desc' },
        take: 20,
        select: {
          id: true,
          status: true,
          expiresAt: true,
          error: true,
          createdAt: true,
        },
      }),
    );
  }

  async getExportZipByToken(
    jobId: string,
    token: string | undefined,
    user: AuthenticatedUser | undefined,
  ): Promise<{ buffer: Buffer; fileName: string }> {
    const job = await this.ownerPrisma.dataExportJob.findUnique({ where: { id: jobId } });
    if (!job || job.status !== 'READY' || !job.storageKey) {
      throw new NotFoundException('Export not ready or not found');
    }
    if (job.expiresAt && job.expiresAt.getTime() < Date.now()) {
      throw new ForbiddenException('Export download link has expired');
    }

    let authorized = false;
    if (user && user.role === 'OWNER' && user.tenantId === job.tenantId) {
      authorized = true;
    } else if (token && job.downloadTokenHash) {
      const providedHash = createHash('sha256').update(token).digest('hex');
      if (providedHash === job.downloadTokenHash) {
        authorized = true;
      }
    }

    if (!authorized) {
      throw new ForbiddenException('Invalid or missing export download token');
    }

    const filePath = join(LOCAL_EXPORT_DIR, job.storageKey);
    const buffer = readFileSync(filePath);
    return { buffer, fileName: `data-export-${job.id.slice(0, 8)}.zip` };
  }

  async updateRetentionSettings(
    user: AuthenticatedUser,
    dto: UpdateRetentionSettingsDto,
    ip: string,
  ) {
    this.assertOwner(user);
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const updated = await tx.tenant.update({
        where: { id: user.tenantId },
        data: { taxRetentionYears: dto.taxRetentionYears },
        select: { id: true, taxRetentionYears: true },
      });
      await this.auditService.record({
        tx,
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'TAX_RETENTION_UPDATED',
        entityType: 'tenant',
        entityId: user.tenantId,
        ip,
        metadata: { taxRetentionYears: dto.taxRetentionYears },
      });
      return updated;
    });
  }

  async getClosureStatus(user: AuthenticatedUser) {
    this.assertOwner(user);
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const [tenant, latest] = await Promise.all([
        tx.tenant.findUnique({
          where: { id: user.tenantId },
          select: {
            taxRetentionYears: true,
            closureRequestedAt: true,
            closureConfirmedAt: true,
            closureScheduledPurgeAt: true,
          },
        }),
        tx.accountClosureRequest.findFirst({
          where: { tenantId: user.tenantId },
          orderBy: { createdAt: 'desc' },
        }),
      ]);
      return { tenant, latestRequest: latest };
    });
  }

  async requestClosure(user: AuthenticatedUser, dto: RequestClosureDto, ip: string) {
    this.assertOwner(user);
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const existing = await tx.accountClosureRequest.findFirst({
        where: { tenantId: user.tenantId, status: { in: ['REQUESTED', 'CONFIRMED'] } },
      });
      if (existing) {
        throw new ConflictException('An account closure request is already active');
      }

      const tenant = await tx.tenant.findUniqueOrThrow({
        where: { id: user.tenantId },
        select: { taxRetentionYears: true },
      });

      const now = new Date();
      const graceEndsAt = new Date(now.getTime() + CLOSURE_GRACE_DAYS * 24 * 60 * 60 * 1000);
      const taxRetentionUntil = new Date(now);
      taxRetentionUntil.setUTCFullYear(taxRetentionUntil.getUTCFullYear() + tenant.taxRetentionYears);

      const created = await tx.accountClosureRequest.create({
        data: {
          tenantId: user.tenantId,
          requestedBy: user.userId,
          reason: dto.reason?.trim() || null,
          status: 'REQUESTED',
          graceEndsAt,
          taxRetentionUntil,
        },
      });

      await tx.tenant.update({
        where: { id: user.tenantId },
        data: { closureRequestedAt: now },
      });

      await this.auditService.record({
        tx,
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'ACCOUNT_CLOSURE_REQUESTED',
        entityType: 'account_closure_request',
        entityId: created.id,
        ip,
        metadata: {
          graceEndsAt: graceEndsAt.toISOString(),
          taxRetentionUntil: taxRetentionUntil.toISOString(),
        },
      });

      return created;
    });
  }

  async cancelClosure(user: AuthenticatedUser, ip: string) {
    this.assertOwner(user);
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const active = await tx.accountClosureRequest.findFirst({
        where: { tenantId: user.tenantId, status: 'REQUESTED' },
        orderBy: { createdAt: 'desc' },
      });
      if (!active) {
        throw new NotFoundException('No pending account closure request to cancel');
      }
      const updated = await tx.accountClosureRequest.update({
        where: { id: active.id },
        data: { status: 'CANCELLED' },
      });
      await tx.tenant.update({
        where: { id: user.tenantId },
        data: { closureRequestedAt: null },
      });
      await this.auditService.record({
        tx,
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'ACCOUNT_CLOSURE_CANCELLED',
        entityType: 'account_closure_request',
        entityId: active.id,
        ip,
      });
      return updated;
    });
  }

  async anonymiseDiner(user: AuthenticatedUser, dto: AnonymiseDinerDto, ip: string) {
    this.assertOwner(user);
    const phone = dto.phone?.trim();
    if (!phone && !dto.orderId) {
      throw new BadRequestException('Provide phone or orderId to anonymise diner data');
    }

    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const orders = await tx.posOrder.findMany({
        where: {
          tenantId: user.tenantId,
          ...(dto.orderId ? { id: dto.orderId } : { customerPhone: phone }),
        },
        select: { id: true },
      });

      const orderIds = orders.map((o) => o.id);
      if (orderIds.length === 0) {
        return { ordersAnonymised: 0, invoicesAnonymised: 0 };
      }

      await tx.posOrder.updateMany({
        where: { tenantId: user.tenantId, id: { in: orderIds } },
        data: { customerName: 'Anonymised Diner', customerPhone: null },
      });

      const invoicesCount = await tx.invoice.count({
        where: { tenantId: user.tenantId, orderId: { in: orderIds } },
      });

      await this.auditService.record({
        tx,
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'DINER_DATA_ANONYMISED',
        entityType: 'pos_order',
        entityId: orderIds[0] ?? null,
        ip,
        metadata: { ordersAnonymised: orderIds.length, invoicesRetainedWithoutPii: invoicesCount },
      });

      return {
        ordersAnonymised: orderIds.length,
        invoicesAnonymised: invoicesCount,
      };
    });
  }

  async confirmClosureByAdmin(adminId: string, requestId: string, ip: string) {
    const req = await this.ownerPrisma.accountClosureRequest.findUnique({
      where: { id: requestId },
    });
    if (!req) {
      throw new NotFoundException('Closure request not found');
    }
    if (req.status !== 'REQUESTED') {
      throw new BadRequestException(`Closure request is already ${req.status}`);
    }

    const now = new Date();
    const updated = await this.ownerPrisma.accountClosureRequest.update({
      where: { id: requestId },
      data: {
        status: 'CONFIRMED',
        confirmedByAdminId: adminId,
        confirmedAt: now,
      },
    });

    await this.ownerPrisma.tenant.update({
      where: { id: req.tenantId },
      data: {
        status: 'CANCELLED',
        closureConfirmedAt: now,
        closureScheduledPurgeAt: req.graceEndsAt,
      },
    });

    await this.ownerPrisma.adminAuditLog.create({
      data: {
        adminId,
        action: 'ADMIN_CLOSURE_CONFIRMED',
        targetType: 'account_closure_request',
        targetId: requestId,
        targetTenantId: req.tenantId,
        ipAddress: ip,
        metadata: {
          graceEndsAt: req.graceEndsAt.toISOString(),
          taxRetentionUntil: req.taxRetentionUntil.toISOString(),
        },
      },
    });

    return updated;
  }

  async executeDueClosures(): Promise<number> {
    const due = await this.ownerPrisma.accountClosureRequest.findMany({
      where: {
        status: 'CONFIRMED',
        graceEndsAt: { lte: new Date() },
      },
    });

    for (const req of due) {
      await this.prisma.withTenant(req.tenantId, async (tx) => {
        await tx.posOrder.updateMany({
          where: { tenantId: req.tenantId },
          data: { customerName: 'Anonymised Diner', customerPhone: null },
        });
        await tx.appUser.updateMany({
          where: { tenantId: req.tenantId },
          data: {
            name: 'Closed Account User',
            phone: null,
            email: null,
            archivedAt: new Date(),
          },
        });
      });

      await this.ownerPrisma.accountClosureRequest.update({
        where: { id: req.id },
        data: { status: 'PURGED', purgedAt: new Date() },
      });
    }

    return due.length;
  }
}
