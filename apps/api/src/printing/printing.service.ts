import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  type OnModuleDestroy,
  type OnModuleInit,
  Optional,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import {
  KotPrintStatus,
  type PrintDevice,
  type Printer,
  PrinterConnection,
  PrinterRole,
  type PrintJob,
  PrintJobKind,
  PrintJobStatus,
  type Prisma,
} from '@prisma/client';
import {
  buildDiagnosticsTestPage,
  buildKotDocument,
  buildReceiptDocument,
  type ReceiptInvoiceInput,
  type ReceiptKotInput,
  toEscPos,
  toHtml,
} from '@restaurant-saas/receipt';
import { createHash, randomBytes, randomInt } from 'crypto';
import type { IncomingMessage } from 'http';
import type { Duplex } from 'stream';
import { WebSocket, WebSocketServer } from 'ws';
import { AuditService } from '../audit/audit.service.js';
import type { AuthenticatedUser } from '../auth/decorators/current-user.decorator.js';
import { PrismaMigrateService } from '../prisma/prisma-migrate.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RealtimeService } from '../realtime/realtime.service.js';
import { RedisService } from '../redis/redis.service.js';
import type {
  CreatePairCodeDto,
  CreatePrinterDto,
  PairDeviceDto,
  PrintInvoiceDto,
  SavePrinterDiagnosticsDto,
  UpdatePrinterDto,
} from './dto/printing.dto.js';

const PAIR_CODE_TTL_SEC = 600; // 10 minutes
const JOB_ACK_TIMEOUT_MS = 30_000;
const MAX_JOB_ATTEMPTS = 3;

interface PairCodePayload {
  tenantId: string;
  outletId: string;
}

interface AgentSocketMeta {
  ws: WebSocket;
  deviceId: string;
  tenantId: string;
  outletId: string;
}

export type PrintInvoiceResponse =
  | { mode: 'BROWSER'; html: string }
  | { mode: 'LAN' | 'AGENT_USB'; jobId: string; status: PrintJobStatus };

@Injectable()
export class PrintingService implements OnModuleInit, OnModuleDestroy {
  private wss: WebSocketServer | null = null;
  private retryTimer: NodeJS.Timeout | null = null;
  private readonly agentsByOutlet = new Map<string, Set<AgentSocketMeta>>();
  private readonly agentByDeviceId = new Map<string, AgentSocketMeta>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly ownerPrisma: PrismaMigrateService,
    private readonly redis: RedisService,
    private readonly auditService: AuditService,
    private readonly httpAdapterHost: HttpAdapterHost,
    @Optional() private readonly realtimeService?: RealtimeService,
  ) {}

  onModuleInit(): void {
    const httpServer = this.httpAdapterHost.httpAdapter?.getHttpServer();
    if (httpServer) {
      this.attachToHttpServer(httpServer);
    }
    this.retryTimer = setInterval(() => {
      void this.processTimedOutJobs();
    }, 5_000);
    this.retryTimer.unref();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.retryTimer) {
      clearInterval(this.retryTimer);
      this.retryTimer = null;
    }
    if (this.wss) {
      for (const client of this.wss.clients) {
        client.close(1001, 'Server shutting down');
      }
      await new Promise<void>((resolve) => {
        this.wss?.close(() => resolve());
      });
      this.wss = null;
    }
    this.agentsByOutlet.clear();
    this.agentByDeviceId.clear();
  }

  attachToHttpServer(server: {
    on: (
      event: 'upgrade',
      listener: (req: IncomingMessage, socket: Duplex, head: Buffer) => void,
    ) => void;
  }): void {
    if (this.wss) {
      return;
    }
    this.wss = new WebSocketServer({ noServer: true });

    server.on('upgrade', (req, socket, head) => {
      const url = new URL(req.url ?? '/', 'http://localhost');
      if (url.pathname !== '/ws/print-agent') {
        return;
      }
      this.wss?.handleUpgrade(req, socket, head, (ws) => {
        void this.handleAgentConnection(ws, req, url);
      });
    });
  }

  private async handleAgentConnection(
    ws: WebSocket,
    req: IncomingMessage,
    url: URL,
  ): Promise<void> {
    const authHeader = req.headers.authorization;
    const bearerToken =
      typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
        ? authHeader.slice(7).trim()
        : null;
    const rawToken = url.searchParams.get('token')?.trim() || bearerToken;

    if (!rawToken) {
      ws.close(4001, 'Missing device token');
      return;
    }

    const tokenHash = this.hashToken(rawToken);
    const device = await this.ownerPrisma.printDevice.findUnique({
      where: { tokenHash },
      select: { id: true, tenantId: true, outletId: true, revokedAt: true },
    });

    if (!device || device.revokedAt !== null) {
      ws.close(4001, 'Invalid or revoked device token');
      return;
    }

    const meta: AgentSocketMeta = {
      ws,
      deviceId: device.id,
      tenantId: device.tenantId,
      outletId: device.outletId,
    };

    const existing = this.agentByDeviceId.get(device.id);
    if (existing && existing.ws.readyState === WebSocket.OPEN) {
      existing.ws.close(1000, 'Replaced by newer connection');
    }

    this.agentByDeviceId.set(device.id, meta);
    const outletSet = this.agentsByOutlet.get(device.outletId) ?? new Set<AgentSocketMeta>();
    outletSet.add(meta);
    this.agentsByOutlet.set(device.outletId, outletSet);

    await this.ownerPrisma.printDevice.update({
      where: { id: device.id },
      data: { lastSeenAt: new Date() },
    });

    ws.on('message', (rawData) => {
      const text =
        typeof rawData === 'string'
          ? rawData
          : Buffer.isBuffer(rawData)
            ? rawData.toString('utf8')
            : Array.isArray(rawData)
              ? Buffer.concat(rawData).toString('utf8')
              : Buffer.from(rawData).toString('utf8');
      void this.handleAgentMessage(meta, text);
    });

    ws.on('close', () => {
      if (this.agentByDeviceId.get(device.id) === meta) {
        this.agentByDeviceId.delete(device.id);
      }
      const set = this.agentsByOutlet.get(device.outletId);
      if (set) {
        set.delete(meta);
        if (set.size === 0) {
          this.agentsByOutlet.delete(device.outletId);
        }
      }
    });

    await this.dispatchQueuedJobsForOutlet(device.tenantId, device.outletId);
  }

  private async handleAgentMessage(meta: AgentSocketMeta, raw: string): Promise<void> {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return;
    }
    const msg = parsed as Record<string, unknown>;
    if (msg.type !== 'JOB_RESULT' || typeof msg.jobId !== 'string') {
      return;
    }

    const nextStatus =
      msg.status === 'PRINTED'
        ? PrintJobStatus.PRINTED
        : msg.status === 'FAILED'
          ? PrintJobStatus.FAILED
          : null;
    if (!nextStatus) {
      return;
    }

    const errorText = typeof msg.error === 'string' ? msg.error.slice(0, 500) : null;

    await this.prisma.withTenant(meta.tenantId, async (tx) => {
      await tx.printJob.updateMany({
        where: {
          id: msg.jobId as string,
          tenantId: meta.tenantId,
          outletId: meta.outletId,
        },
        data: {
          status: nextStatus,
          error: nextStatus === PrintJobStatus.FAILED ? errorText : null,
        },
      });
    });

    await this.ownerPrisma.printDevice.update({
      where: { id: meta.deviceId },
      data: { lastSeenAt: new Date() },
    });

    const kotId = await this.syncKotPrintStatusFromJob(
      meta.tenantId,
      msg.jobId as string,
      nextStatus,
    );

    if (nextStatus === PrintJobStatus.FAILED) {
      const failedJob = await this.prisma.withTenant(meta.tenantId, async (tx) => {
        return tx.printJob.findFirst({
          where: { id: msg.jobId as string, tenantId: meta.tenantId },
          select: { id: true, printerId: true, kind: true },
        });
      });
      if (failedJob) {
        await this.realtimeService?.emitPrintFailed({
          outletId: meta.outletId,
          printerId: failedJob.printerId,
          jobId: failedJob.id,
          kind: failedJob.kind,
          ...(kotId ? { kotId } : {}),
          error: errorText,
        });
      }
    }
  }

  async listPrinters(user: AuthenticatedUser, outletId: string): Promise<Printer[]> {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      await this.assertOutletAccess(tx, user, outletId);
      return tx.printer.findMany({
        where: { tenantId: user.tenantId, outletId, archivedAt: null },
        orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
      });
    });
  }

  async createPrinter(
    user: AuthenticatedUser,
    outletId: string,
    dto: CreatePrinterDto,
    ip: string,
  ): Promise<Printer> {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      await this.assertOutletAccess(tx, user, outletId);
      const role = dto.role ?? PrinterRole.RECEIPT;
      const connection = dto.connection ?? PrinterConnection.LAN;

      if (connection === PrinterConnection.LAN && !dto.host?.trim()) {
        throw new BadRequestException('LAN printers require a host address');
      }

      if (dto.isDefault) {
        await tx.printer.updateMany({
          where: { tenantId: user.tenantId, outletId, role, archivedAt: null },
          data: { isDefault: false },
        });
      }

      const printer = await tx.printer.create({
        data: {
          tenantId: user.tenantId,
          outletId,
          name: dto.name.trim(),
          role,
          connection,
          host: dto.host?.trim() || null,
          port: dto.port ?? 9100,
          paperWidth: dto.paperWidth ?? 80,
          model: dto.model?.trim() || null,
          settings: (dto.settings ?? {}) as Prisma.InputJsonValue,
          isDefault: dto.isDefault ?? false,
        },
      });

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'PRINTER_CREATED',
        entityType: 'printer',
        entityId: printer.id,
        metadata: { outletId, name: printer.name, role, connection },
        ip,
        tx,
      });

      return printer;
    });
  }

  async updatePrinter(
    user: AuthenticatedUser,
    outletId: string,
    printerId: string,
    dto: UpdatePrinterDto,
    ip: string,
  ): Promise<Printer> {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      await this.assertOutletAccess(tx, user, outletId);
      const existing = await tx.printer.findFirst({
        where: { id: printerId, tenantId: user.tenantId, outletId, archivedAt: null },
      });
      if (!existing) {
        throw new NotFoundException('Printer not found');
      }

      const nextRole = dto.role ?? existing.role;
      if (dto.isDefault) {
        await tx.printer.updateMany({
          where: {
            tenantId: user.tenantId,
            outletId,
            role: nextRole,
            archivedAt: null,
            id: { not: existing.id },
          },
          data: { isDefault: false },
        });
      }

      const updated = await tx.printer.update({
        where: { id: existing.id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
          ...(dto.role !== undefined ? { role: dto.role } : {}),
          ...(dto.connection !== undefined ? { connection: dto.connection } : {}),
          ...(dto.host !== undefined ? { host: dto.host.trim() || null } : {}),
          ...(dto.port !== undefined ? { port: dto.port } : {}),
          ...(dto.paperWidth !== undefined ? { paperWidth: dto.paperWidth } : {}),
          ...(dto.model !== undefined ? { model: dto.model.trim() || null } : {}),
          ...(dto.settings !== undefined ? { settings: dto.settings as Prisma.InputJsonValue } : {}),
          ...(dto.isDefault !== undefined ? { isDefault: dto.isDefault } : {}),
        },
      });

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'PRINTER_UPDATED',
        entityType: 'printer',
        entityId: updated.id,
        metadata: { outletId, changes: dto },
        ip,
        tx,
      });

      return updated;
    });
  }

  async archivePrinter(
    user: AuthenticatedUser,
    outletId: string,
    printerId: string,
    ip: string,
  ): Promise<Printer> {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      await this.assertOutletAccess(tx, user, outletId);
      const existing = await tx.printer.findFirst({
        where: { id: printerId, tenantId: user.tenantId, outletId },
      });
      if (!existing) {
        throw new NotFoundException('Printer not found');
      }
      if (existing.archivedAt !== null) {
        return existing;
      }

      const archived = await tx.printer.update({
        where: { id: existing.id },
        data: { archivedAt: new Date(), isDefault: false },
      });

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'PRINTER_ARCHIVED',
        entityType: 'printer',
        entityId: archived.id,
        metadata: { outletId, name: archived.name },
        ip,
        tx,
      });

      return archived;
    });
  }

  async createPairCode(
    user: AuthenticatedUser,
    dto: CreatePairCodeDto,
  ): Promise<{ code: string; expiresInSeconds: number }> {
    await this.prisma.withTenant(user.tenantId, async (tx) => {
      await this.assertOutletAccess(tx, user, dto.outletId);
    });

    const code = String(randomInt(100_000, 1_000_000));
    const payload: PairCodePayload = {
      tenantId: user.tenantId,
      outletId: dto.outletId,
    };
    await this.redis.set(
      `print:pair:${code}`,
      JSON.stringify(payload),
      'EX',
      PAIR_CODE_TTL_SEC,
    );

    return { code, expiresInSeconds: PAIR_CODE_TTL_SEC };
  }

  async pairDevice(
    dto: PairDeviceDto,
    ip: string,
  ): Promise<{ deviceId: string; outletId: string; name: string; token: string }> {
    const key = `print:pair:${dto.code.trim()}`;
    const raw = await this.redis.get(key);
    if (!raw) {
      throw new BadRequestException('Invalid or expired pairing code');
    }
    await this.redis.del(key);

    const parsed = JSON.parse(raw) as PairCodePayload;
    const rawToken = randomBytes(32).toString('hex');
    const tokenHash = this.hashToken(rawToken);

    const device = await this.prisma.withTenant(parsed.tenantId, async (tx) => {
      const created = await tx.printDevice.create({
        data: {
          tenantId: parsed.tenantId,
          outletId: parsed.outletId,
          name: dto.name.trim(),
          tokenHash,
        },
      });

      await this.auditService.record({
        tenantId: parsed.tenantId,
        userId: null,
        action: 'PRINT_DEVICE_PAIRED',
        entityType: 'print_device',
        entityId: created.id,
        metadata: { outletId: parsed.outletId, name: created.name },
        ip,
        tx,
      });

      return created;
    });

    return {
      deviceId: device.id,
      outletId: device.outletId,
      name: device.name,
      token: rawToken,
    };
  }

  async listDevices(user: AuthenticatedUser, outletId: string): Promise<PrintDevice[]> {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      await this.assertOutletAccess(tx, user, outletId);
      return tx.printDevice.findMany({
        where: { tenantId: user.tenantId, outletId },
        orderBy: { createdAt: 'desc' },
      });
    });
  }

  async revokeDevice(
    user: AuthenticatedUser,
    deviceId: string,
    ip: string,
  ): Promise<PrintDevice> {
    const revoked = await this.prisma.withTenant(user.tenantId, async (tx) => {
      const existing = await tx.printDevice.findFirst({
        where: { id: deviceId, tenantId: user.tenantId },
      });
      if (!existing) {
        throw new NotFoundException('Print device not found');
      }
      await this.assertOutletAccess(tx, user, existing.outletId);

      if (existing.revokedAt !== null) {
        return existing;
      }

      const updated = await tx.printDevice.update({
        where: { id: existing.id },
        data: { revokedAt: new Date() },
      });

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'PRINT_DEVICE_REVOKED',
        entityType: 'print_device',
        entityId: updated.id,
        metadata: { outletId: updated.outletId, name: updated.name },
        ip,
        tx,
      });

      return updated;
    });

    const activeSocket = this.agentByDeviceId.get(revoked.id);
    if (activeSocket && activeSocket.ws.readyState === WebSocket.OPEN) {
      activeSocket.ws.send(JSON.stringify({ type: 'REVOKED' }));
      activeSocket.ws.close(4001, 'Device token revoked');
    }

    return revoked;
  }

  async queueTestPrint(
    user: AuthenticatedUser,
    printerId: string,
  ): Promise<PrintJob> {
    const job = await this.prisma.withTenant(user.tenantId, async (tx) => {
      const printer = await tx.printer.findFirst({
        where: { id: printerId, tenantId: user.tenantId, archivedAt: null },
      });
      if (!printer) {
        throw new NotFoundException('Printer not found');
      }
      await this.assertOutletAccess(tx, user, printer.outletId);

      const paperWidth = printer.paperWidth === 58 ? 58 : 80;
      const testDoc = {
        title: 'Printer Test',
        blocks: [
          {
            type: 'text' as const,
            text: 'PRINTER TEST PAGE',
            align: 'center' as const,
            bold: true,
            size: 'large' as const,
          },
          { type: 'separator' as const, char: '-' as const },
          {
            type: 'text' as const,
            text: `Printer: ${printer.name}`,
            align: 'left' as const,
          },
          {
            type: 'text' as const,
            text: `Connection: ${printer.connection} (${paperWidth}mm)`,
            align: 'left' as const,
          },
          {
            type: 'text' as const,
            text: `Time: ${new Date().toISOString()}`,
            align: 'left' as const,
          },
        ],
      };

      const escPosBuf = toEscPos(testDoc, { paperWidth });

      return tx.printJob.create({
        data: {
          tenantId: user.tenantId,
          outletId: printer.outletId,
          printerId: printer.id,
          kind: PrintJobKind.TEST,
          payload: escPosBuf.toString('base64'),
          status: PrintJobStatus.QUEUED,
          createdBy: user.userId,
        },
      });
    });

    await this.dispatchQueuedJobsForOutlet(job.tenantId, job.outletId);
    return job;
  }

  async queueDiagnosticsTestPrint(
    user: AuthenticatedUser,
    printerId: string,
  ): Promise<PrintJob> {
    const job = await this.prisma.withTenant(user.tenantId, async (tx) => {
      const printer = await tx.printer.findFirst({
        where: { id: printerId, tenantId: user.tenantId, archivedAt: null },
      });
      if (!printer) {
        throw new NotFoundException('Printer not found');
      }
      await this.assertOutletAccess(tx, user, printer.outletId);

      const paperWidth = printer.paperWidth === 58 ? 58 : 80;
      const settingsObj =
        printer.settings && typeof printer.settings === 'object' && !Array.isArray(printer.settings)
          ? (printer.settings as { charsPerLine?: number })
          : {};

      const escPosBuf = buildDiagnosticsTestPage({
        printerName: printer.name,
        paperWidth,
        charsPerLine: settingsObj.charsPerLine,
      });

      return tx.printJob.create({
        data: {
          tenantId: user.tenantId,
          outletId: printer.outletId,
          printerId: printer.id,
          kind: PrintJobKind.TEST,
          payload: escPosBuf.toString('base64'),
          status: PrintJobStatus.QUEUED,
          createdBy: user.userId,
        },
      });
    });

    await this.dispatchQueuedJobsForOutlet(job.tenantId, job.outletId);
    return job;
  }

  async saveDiagnosticsResult(
    user: AuthenticatedUser,
    printerId: string,
    dto: SavePrinterDiagnosticsDto,
    ip: string,
  ): Promise<Printer> {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const printer = await tx.printer.findFirst({
        where: { id: printerId, tenantId: user.tenantId, archivedAt: null },
      });
      if (!printer) {
        throw new NotFoundException('Printer not found');
      }
      await this.assertOutletAccess(tx, user, printer.outletId);

      const diagnosticRecord = {
        model: dto.model.trim(),
        checks: dto.checks,
        notes: dto.notes?.trim() || null,
        testedAt: new Date().toISOString(),
        testedBy: user.userId,
      };

      const existingSettings =
        printer.settings && typeof printer.settings === 'object' && !Array.isArray(printer.settings)
          ? (printer.settings as Record<string, unknown>)
          : {};
      const nextSettings = dto.recommendedSettings
        ? { ...existingSettings, ...dto.recommendedSettings }
        : existingSettings;

      const updated = await tx.printer.update({
        where: { id: printer.id },
        data: {
          model: dto.model.trim(),
          diagnostics: diagnosticRecord as unknown as Prisma.InputJsonValue,
          settings: nextSettings as Prisma.InputJsonValue,
        },
      });

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'PRINTER_DIAGNOSTICS_SAVED',
        entityType: 'printer',
        entityId: printer.id,
        metadata: diagnosticRecord,
        ip,
        tx,
      });

      return updated;
    });
  }

  async printInvoice(
    user: AuthenticatedUser,
    invoiceId: string,
    dto: PrintInvoiceDto,
    ip: string,
  ): Promise<PrintInvoiceResponse> {
    if (dto.reprint && !user.permissions.includes('payment.collect')) {
      throw new ForbiddenException('Reprinting an invoice requires payment.collect permission');
    }

    const result = await this.prisma.withTenant(user.tenantId, async (tx) => {
      const invoice = await tx.invoice.findFirst({
        where: { id: invoiceId, tenantId: user.tenantId },
        include: {
          outlet: { select: { id: true, settings: true } },
          order: {
            include: {
              items: { orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] },
              payments: { orderBy: { createdAt: 'asc' } },
              table: { select: { name: true } },
              creator: { select: { name: true } },
            },
          },
        },
      });
      if (!invoice) {
        throw new NotFoundException('Invoice not found');
      }
      await this.assertOutletAccess(tx, user, invoice.outletId);

      const printer = dto.printerId
        ? await tx.printer.findFirst({
            where: {
              id: dto.printerId,
              tenantId: user.tenantId,
              outletId: invoice.outletId,
              archivedAt: null,
            },
          })
        : await tx.printer.findFirst({
            where: {
              tenantId: user.tenantId,
              outletId: invoice.outletId,
              role: PrinterRole.RECEIPT,
              archivedAt: null,
            },
            orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
          });

      if (!printer) {
        throw new NotFoundException('No active receipt printer configured for this outlet');
      }

      if (dto.reprint) {
        await this.auditService.record({
          tenantId: user.tenantId,
          userId: user.userId,
          action: 'INVOICE_REPRINTED',
          entityType: 'invoice',
          entityId: invoice.id,
          metadata: {
            outletId: invoice.outletId,
            invoiceNumber: invoice.invoiceNumber,
            printerId: printer.id,
          },
          ip,
          tx,
        });
      }

      const sellerObj =
        invoice.sellerSnapshot &&
        typeof invoice.sellerSnapshot === 'object' &&
        !Array.isArray(invoice.sellerSnapshot)
          ? (invoice.sellerSnapshot as Record<string, unknown>)
          : {};
      const totalsObj =
        invoice.totals && typeof invoice.totals === 'object' && !Array.isArray(invoice.totals)
          ? (invoice.totals as Record<string, unknown>)
          : {};
      const settingsObj =
        invoice.outlet.settings &&
        typeof invoice.outlet.settings === 'object' &&
        !Array.isArray(invoice.outlet.settings)
          ? (invoice.outlet.settings as Record<string, unknown>)
          : {};

      const receiptInput: ReceiptInvoiceInput = {
        invoiceNumber: invoice.invoiceNumber,
        documentType: invoice.documentType,
        status: invoice.status,
        issuedAt: invoice.issuedAt,
        sellerSnapshot: {
          legalName:
            typeof sellerObj.legalName === 'string' ? sellerObj.legalName : 'Restaurant',
          outletName: typeof sellerObj.outletName === 'string' ? sellerObj.outletName : null,
          address: typeof sellerObj.address === 'string' ? sellerObj.address : null,
          gstin: typeof sellerObj.gstin === 'string' ? sellerObj.gstin : null,
          fssaiNumber:
            typeof sellerObj.fssaiNumber === 'string' ? sellerObj.fssaiNumber : null,
          gstScheme:
            typeof sellerObj.gstScheme === 'string' ? sellerObj.gstScheme : 'REGULAR',
        },
        orderNumber: invoice.order.orderNumber,
        orderType: invoice.order.orderType,
        tableName: invoice.order.table?.name ?? null,
        cashierName: invoice.order.creator.name,
        customerName: invoice.order.customerName,
        customerPhone: invoice.order.customerPhone,
        items: invoice.order.items
          .filter((i) => i.status === 'ACTIVE')
          .map((i) => {
            const addons = Array.isArray(i.addons)
              ? (i.addons as Array<{ name: string; pricePaise: number }>)
              : [];
            const addonsUnit = addons.reduce((s, a) => s + a.pricePaise, 0);
            return {
              itemName: i.itemName,
              variantName: i.variantName,
              addons,
              qty: i.qty,
              unitPricePaise: i.unitPricePaise,
              lineTotalPaise: (i.unitPricePaise + addonsUnit) * i.qty,
            };
          }),
        totals: {
          grossPaise: Number(totalsObj.grossPaise ?? 0),
          discountPaise: Number(totalsObj.discountPaise ?? 0),
          taxablePaise: Number(totalsObj.taxablePaise ?? 0),
          cgstPaise: Number(totalsObj.cgstPaise ?? 0),
          sgstPaise: Number(totalsObj.sgstPaise ?? 0),
          serviceChargePaise: Number(totalsObj.serviceChargePaise ?? 0),
          serviceChargeTaxPaise: Number(totalsObj.serviceChargeTaxPaise ?? 0),
          roundOffPaise: Number(totalsObj.roundOffPaise ?? 0),
          grandTotalPaise: Number(totalsObj.grandTotalPaise ?? 0),
          taxSummary: Array.isArray(totalsObj.taxSummary)
            ? (totalsObj.taxSummary as ReceiptInvoiceInput['totals']['taxSummary'])
            : [],
        },
        payments: invoice.order.payments
          .filter((p) => p.status === 'COMPLETED')
          .map((p) => ({
            method: p.method,
            amountPaise: p.amountPaise,
            tenderedPaise: p.tenderedPaise,
            changePaise: p.changePaise,
            reference: p.reference,
          })),
      };

      const footerText =
        typeof settingsObj.receiptFooter === 'string' ? settingsObj.receiptFooter : null;
      const doc = buildReceiptDocument(receiptInput, {
        isReprint: Boolean(dto.reprint),
        footerText,
      });

      const paperWidth = printer.paperWidth === 58 ? 58 : 80;
      if (printer.connection === PrinterConnection.BROWSER) {
        return {
          mode: 'BROWSER' as const,
          html: toHtml(doc, { paperWidth }),
          job: null,
        };
      }

      const escPosBuf = toEscPos(doc, { paperWidth });
      const job = await tx.printJob.create({
        data: {
          tenantId: user.tenantId,
          outletId: invoice.outletId,
          printerId: printer.id,
          kind: PrintJobKind.RECEIPT,
          payload: escPosBuf.toString('base64'),
          status: PrintJobStatus.QUEUED,
          createdBy: user.userId,
        },
      });

      return {
        mode: printer.connection,
        html: null,
        job,
      };
    });

    if (result.mode === 'BROWSER') {
      return { mode: 'BROWSER', html: result.html };
    }

    const createdJob = result.job;
    await this.dispatchQueuedJobsForOutlet(createdJob.tenantId, createdJob.outletId);

    const latest = await this.prisma.withTenant(user.tenantId, async (tx) => {
      return tx.printJob.findUnique({ where: { id: createdJob.id } });
    });

    return {
      mode: result.mode,
      jobId: createdJob.id,
      status: latest?.status ?? createdJob.status,
    };
  }

  async dispatchQueuedJobsForOutlet(tenantId: string, outletId: string): Promise<void> {
    const connected = this.agentsByOutlet.get(outletId);
    if (!connected || connected.size === 0) {
      return;
    }

    const activeAgent = Array.from(connected).find(
      (a) => a.ws.readyState === WebSocket.OPEN,
    );
    if (!activeAgent) {
      return;
    }

    const jobs = await this.prisma.withTenant(tenantId, async (tx) => {
      return tx.printJob.findMany({
        where: { tenantId, outletId, status: PrintJobStatus.QUEUED },
        include: {
          printer: {
            select: {
              id: true,
              name: true,
              connection: true,
              host: true,
              port: true,
              paperWidth: true,
            },
          },
        },
        orderBy: { createdAt: 'asc' },
      });
    });

    for (const job of jobs) {
      await this.prisma.withTenant(tenantId, async (tx) => {
        await tx.printJob.update({
          where: { id: job.id },
          data: {
            status: PrintJobStatus.SENT,
            attempts: { increment: 1 },
            sentAt: new Date(),
          },
        });
      });

      if (activeAgent.ws.readyState === WebSocket.OPEN) {
        activeAgent.ws.send(
          JSON.stringify({
            type: 'PRINT_JOB',
            job: {
              id: job.id,
              kind: job.kind,
              payloadBase64: job.payload,
              printer: job.printer,
            },
          }),
        );
      }
    }
  }

  async processTimedOutJobs(timeoutMs = JOB_ACK_TIMEOUT_MS): Promise<void> {
    const cutoff = new Date(Date.now() - timeoutMs);
    const staleJobs = await this.ownerPrisma.printJob.findMany({
      where: {
        status: PrintJobStatus.SENT,
        sentAt: { lt: cutoff },
      },
      select: { id: true, tenantId: true, outletId: true, attempts: true },
    });

    const outletsToDispatch = new Map<string, string>();
    for (const job of staleJobs) {
      if (job.attempts < MAX_JOB_ATTEMPTS) {
        await this.prisma.withTenant(job.tenantId, async (tx) => {
          await tx.printJob.updateMany({
            where: { id: job.id, tenantId: job.tenantId, status: PrintJobStatus.SENT },
            data: { status: PrintJobStatus.QUEUED, error: null },
          });
        });
        outletsToDispatch.set(job.outletId, job.tenantId);
      } else {
        const timeoutError = `Print agent did not acknowledge within ${Math.floor(timeoutMs / 1000)}s after ${MAX_JOB_ATTEMPTS} attempts`;
        const failedJob = await this.prisma.withTenant(job.tenantId, async (tx) => {
          await tx.printJob.updateMany({
            where: { id: job.id, tenantId: job.tenantId, status: PrintJobStatus.SENT },
            data: {
              status: PrintJobStatus.FAILED,
              error: timeoutError,
            },
          });
          return tx.printJob.findFirst({
            where: { id: job.id, tenantId: job.tenantId },
            select: { id: true, printerId: true, kind: true },
          });
        });
        const kotId = await this.syncKotPrintStatusFromJob(
          job.tenantId,
          job.id,
          PrintJobStatus.FAILED,
        );
        if (failedJob) {
          await this.realtimeService?.emitPrintFailed({
            outletId: job.outletId,
            printerId: failedJob.printerId,
            jobId: failedJob.id,
            kind: failedJob.kind,
            ...(kotId ? { kotId } : {}),
            error: timeoutError,
          });
        }
      }
    }

    for (const [outletId, tenantId] of outletsToDispatch.entries()) {
      await this.dispatchQueuedJobsForOutlet(tenantId, outletId);
    }
  }

  async queueKotPrint(
    kotIds: string[],
    tenantId: string,
    options: { isReprint?: boolean; reprintCount?: number } = {},
  ): Promise<void> {
    for (const kotId of kotIds) {
      try {
        const queued = await this.prisma.withTenant(tenantId, async (tx) => {
          const kot = await tx.kot.findFirst({
            where: { id: kotId, tenantId },
            include: {
              station: {
                include: {
                  printers: {
                    include: {
                      printer: true,
                    },
                  },
                },
              },
              items: { orderBy: { createdAt: 'asc' } },
              creator: { select: { name: true } },
              order: {
                select: {
                  orderNumber: true,
                  orderType: true,
                  aggregator: true,
                  aggregatorOrderRef: true,
                  table: { select: { name: true } },
                },
              },
            },
          });
          if (!kot) {
            return null;
          }

          const printers = kot.station.printers
            .map((sp) => sp.printer)
            .filter(
              (p) =>
                p.archivedAt === null &&
                (p.connection === PrinterConnection.LAN ||
                  p.connection === PrinterConnection.AGENT_USB),
            );

          if (printers.length === 0) {
            return null;
          }

          const kotInput: ReceiptKotInput = {
            stationName: kot.station.name,
            kotNumber: kot.kotNumber,
            kind: kot.kind,
            orderNumber: kot.order.orderNumber,
            orderType: kot.order.orderType,
            tableName: kot.order.table?.name ?? null,
            aggregator: kot.order.aggregator ?? null,
            aggregatorOrderRef: kot.order.aggregatorOrderRef ?? null,
            staffName: kot.creator.name,
            sentAt: kot.sentAt,
            items: kot.items.map((item) => ({
              itemName: item.itemName,
              variantName: item.variantName,
              addons: Array.isArray(item.addons)
                ? (item.addons as Array<{ name: string }>)
                : [],
              qty: item.qty,
              notes: item.notes,
            })),
          };

          const doc = buildKotDocument(kotInput, options);
          const createdJobIds: string[] = [];

          for (const printer of printers) {
            const escPosBuf = toEscPos(doc, {
              paperWidth: printer.paperWidth === 58 ? 58 : 80,
              beep: true,
            });

            const job = await tx.printJob.create({
              data: {
                tenantId,
                outletId: kot.outletId,
                printerId: printer.id,
                kind: PrintJobKind.KOT,
                payload: escPosBuf.toString('base64'),
                status: PrintJobStatus.QUEUED,
                createdBy: kot.createdBy,
              },
            });
            createdJobIds.push(job.id);
          }

          await tx.kot.update({
            where: { id: kot.id },
            data: { printStatus: KotPrintStatus.QUEUED },
          });

          return { outletId: kot.outletId, createdJobIds };
        });

        if (queued) {
          for (const jobId of queued.createdJobIds) {
            await this.redis.set(`printjob:kot:${jobId}`, kotId, 'EX', 86400);
          }
          await this.dispatchQueuedJobsForOutlet(tenantId, queued.outletId);
        }
      } catch {
        // Print failures must never fail or block order/KOT requests.
        try {
          const failedKot = await this.prisma.withTenant(tenantId, async (tx) => {
            await tx.kot.updateMany({
              where: { id: kotId, tenantId },
              data: { printStatus: KotPrintStatus.FAILED },
            });
            return tx.kot.findFirst({
              where: { id: kotId, tenantId },
              select: { outletId: true },
            });
          });
          if (failedKot) {
            await this.realtimeService?.emitPrintFailed({
              outletId: failedKot.outletId,
              printerId: 'unknown',
              jobId: kotId,
              kind: PrintJobKind.KOT,
              kotId,
              error: 'Failed to queue KOT print job',
            });
          }
        } catch {
          // Best-effort status update.
        }
      }
    }
  }

  async printKotReprint(
    user: AuthenticatedUser,
    kotId: string,
    ip: string,
  ): Promise<{ kotId: string; reprintCount: number; printStatus: KotPrintStatus; html?: string }> {
    const updated = await this.prisma.withTenant(user.tenantId, async (tx) => {
      const kot = await tx.kot.findFirst({
        where: { id: kotId, tenantId: user.tenantId },
        include: {
          station: {
            include: {
              printers: { include: { printer: true } },
            },
          },
          items: { orderBy: { createdAt: 'asc' } },
          creator: { select: { name: true } },
          order: {
            select: {
              orderNumber: true,
              orderType: true,
              aggregator: true,
              aggregatorOrderRef: true,
              table: { select: { name: true } },
            },
          },
        },
      });
      if (!kot) {
        throw new NotFoundException('KOT not found');
      }
      await this.assertOutletAccess(tx, user, kot.outletId);

      const nextKot = await tx.kot.update({
        where: { id: kot.id },
        data: { reprintCount: { increment: 1 } },
      });

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'KOT_REPRINTED',
        entityType: 'kot',
        entityId: kot.id,
        metadata: {
          outletId: kot.outletId,
          kotNumber: kot.kotNumber,
          reprintCount: nextKot.reprintCount,
        },
        ip,
        tx,
      });

      const hasBrowserPrinter = kot.station.printers.some(
        (sp) => sp.printer.archivedAt === null && sp.printer.connection === PrinterConnection.BROWSER,
      );

      let html: string | undefined;
      if (hasBrowserPrinter) {
        const doc = buildKotDocument(
          {
            stationName: kot.station.name,
            kotNumber: kot.kotNumber,
            kind: kot.kind,
            orderNumber: kot.order.orderNumber,
            orderType: kot.order.orderType,
            tableName: kot.order.table?.name ?? null,
            aggregator: kot.order.aggregator ?? null,
            aggregatorOrderRef: kot.order.aggregatorOrderRef ?? null,
            staffName: kot.creator.name,
            sentAt: kot.sentAt,
            items: kot.items.map((item) => ({
              itemName: item.itemName,
              variantName: item.variantName,
              addons: Array.isArray(item.addons)
                ? (item.addons as Array<{ name: string }>)
                : [],
              qty: item.qty,
              notes: item.notes,
            })),
          },
          { isReprint: true, reprintCount: nextKot.reprintCount },
        );
        html = toHtml(doc, { paperWidth: 80 });
      }

      return {
        kotId: nextKot.id,
        reprintCount: nextKot.reprintCount,
        html,
      };
    });

    await this.queueKotPrint([updated.kotId], user.tenantId, {
      isReprint: true,
      reprintCount: updated.reprintCount,
    });

    const latest = await this.prisma.withTenant(user.tenantId, async (tx) => {
      return tx.kot.findUnique({
        where: { id: updated.kotId },
        select: { printStatus: true },
      });
    });

    return {
      kotId: updated.kotId,
      reprintCount: updated.reprintCount,
      printStatus: latest?.printStatus ?? KotPrintStatus.NOT_PRINTED,
      ...(updated.html ? { html: updated.html } : {}),
    };
  }

  private async syncKotPrintStatusFromJob(
    tenantId: string,
    jobId: string,
    jobStatus: PrintJobStatus,
  ): Promise<string | null> {
    const kotId = await this.redis.get(`printjob:kot:${jobId}`);
    if (!kotId) {
      return null;
    }

    await this.prisma.withTenant(tenantId, async (tx) => {
      if (jobStatus === PrintJobStatus.FAILED) {
        await tx.kot.updateMany({
          where: { id: kotId, tenantId },
          data: { printStatus: KotPrintStatus.FAILED },
        });
      } else if (jobStatus === PrintJobStatus.PRINTED) {
        await tx.kot.updateMany({
          where: {
            id: kotId,
            tenantId,
            printStatus: { not: KotPrintStatus.FAILED },
          },
          data: { printStatus: KotPrintStatus.PRINTED },
        });
      }
    });

    return kotId;
  }

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private async assertOutletAccess(
    tx: Prisma.TransactionClient,
    user: AuthenticatedUser,
    outletId: string,
  ): Promise<void> {
    const outlet = await tx.outlet.findFirst({
      where: { id: outletId, tenantId: user.tenantId, archivedAt: null },
      select: { id: true },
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
  }
}
