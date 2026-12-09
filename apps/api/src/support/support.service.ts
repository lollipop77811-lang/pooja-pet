import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { type Prisma } from '@prisma/client';
import { type Job, Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { AuditService } from '../audit/audit.service.js';
import type { AuthenticatedUser } from '../auth/decorators/current-user.decorator.js';
import { PrismaMigrateService } from '../prisma/prisma-migrate.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreateSupportTicketDto } from './dto/support.dto.js';
import {
  SUPPORT_PROVIDER,
  type SupportProvider,
  type SupportTicketDispatchPayload,
} from './support-provider.interface.js';

const SUPPORT_QUEUE_NAME = 'support-ticket-dispatch';

interface SupportJobData {
  ticketId: string;
  tenantId: string;
}

@Injectable()
export class SupportService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SupportService.name);
  private queueConnection: Redis | null = null;
  private workerConnection: Redis | null = null;
  private queue: Queue<SupportJobData> | null = null;
  private worker: Worker<SupportJobData> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly ownerPrisma: PrismaMigrateService,
    private readonly auditService: AuditService,
    @Inject(SUPPORT_PROVIDER) private readonly supportProvider: SupportProvider,
  ) {}

  onModuleInit(): void {
    if (process.env.DISABLE_SUPPORT_WORKER === 'true') {
      return;
    }

    const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379';
    this.queueConnection = new Redis(redisUrl, {
      maxRetriesPerRequest: null,
      lazyConnect: true,
    });
    this.workerConnection = new Redis(redisUrl, {
      maxRetriesPerRequest: null,
      lazyConnect: true,
    });

    this.queue = new Queue<SupportJobData>(SUPPORT_QUEUE_NAME, {
      connection: this.queueConnection,
    });

    this.worker = new Worker<SupportJobData>(
      SUPPORT_QUEUE_NAME,
      async (job: Job<SupportJobData>) => {
        await this.dispatchTicket(job.data.ticketId);
      },
      { connection: this.workerConnection },
    );

    this.worker.on('failed', (job, err) => {
      this.logger.warn(
        `Support dispatch job ${job?.id ?? 'unknown'} failed: ${String(err)}`,
      );
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker?.close();
    await this.queue?.close();
    await this.workerConnection?.quit().catch(() => undefined);
    await this.queueConnection?.quit().catch(() => undefined);
  }

  async listTickets(user: AuthenticatedUser) {
    return this.prisma.withTenant(user.tenantId, (tx) =>
      tx.supportTicket.findMany({
        where: { tenantId: user.tenantId },
        orderBy: { createdAt: 'desc' },
        take: 25,
      }),
    );
  }

  async createTicket(
    user: AuthenticatedUser,
    dto: CreateSupportTicketDto,
    ip: string,
  ) {
    const ticket = await this.prisma.withTenant(user.tenantId, async (tx) => {
      const targetOutletId = dto.outletId ?? user.outletId ?? null;
      const [tenant, appUser, outlet] = await Promise.all([
        tx.tenant.findUniqueOrThrow({
          where: { id: user.tenantId },
          select: { name: true },
        }),
        tx.appUser.findFirst({
          where: { id: user.userId, tenantId: user.tenantId },
          select: { name: true, email: true },
        }),
        targetOutletId
          ? tx.outlet.findFirst({
              where: { id: targetOutletId, tenantId: user.tenantId },
              select: { id: true, name: true, code: true },
            })
          : tx.outlet.findFirst({
              where: { tenantId: user.tenantId, archivedAt: null },
              orderBy: { createdAt: 'asc' },
              select: { id: true, name: true, code: true },
            }),
      ]);

      const contextPayload: SupportTicketDispatchPayload = {
        ticketId: '',
        tenantId: user.tenantId,
        tenantName: tenant.name,
        userId: user.userId,
        userName: appUser?.name ?? 'User',
        userEmail: appUser?.email ?? null,
        role: user.role,
        outletId: outlet?.id ?? null,
        outletName: outlet?.name ?? null,
        outletCode: outlet?.code ?? null,
        app: dto.app ?? 'dashboard',
        appVersion: dto.appVersion ?? '1.0.0',
        currentPage: dto.currentPage ?? null,
        category: dto.category,
        subject: dto.subject.trim(),
        message: dto.message.trim(),
        screenshot: dto.screenshot ?? null,
      };

      const created = await tx.supportTicket.create({
        data: {
          tenantId: user.tenantId,
          userId: user.userId,
          outletId: outlet?.id ?? null,
          subject: dto.subject.trim(),
          message: dto.message.trim(),
          category: dto.category,
          status: 'OPEN',
          app: contextPayload.app,
          appVersion: contextPayload.appVersion,
          currentPage: contextPayload.currentPage,
          screenshot: dto.screenshot ?? null,
          context: contextPayload as unknown as Prisma.InputJsonValue,
        },
      });

      await this.auditService.record({
        tx,
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'SUPPORT_TICKET_CREATED',
        entityType: 'support_ticket',
        entityId: created.id,
        ip,
        metadata: { category: dto.category, subject: created.subject },
      });

      return created;
    });

    if (this.queue) {
      await this.queue
        .add(
          'dispatch-support-ticket',
          { ticketId: ticket.id, tenantId: user.tenantId },
          { attempts: 5, backoff: { type: 'exponential', delay: 1000 } },
        )
        .catch((err: unknown) => {
          this.logger.warn(`Failed to enqueue support job: ${String(err)}`);
        });
    } else {
      await this.dispatchTicket(ticket.id).catch((err: unknown) => {
        this.logger.warn(
          `Support provider failed for ticket ${ticket.id} (queued for retry): ${String(err)}`,
        );
      });
    }

    return this.prisma.withTenant(user.tenantId, (tx) =>
      tx.supportTicket.findUniqueOrThrow({ where: { id: ticket.id } }),
    );
  }

  async dispatchTicket(ticketId: string): Promise<void> {
    const ticket = await this.ownerPrisma.supportTicket.findUnique({
      where: { id: ticketId },
    });
    if (!ticket || ticket.helpdeskTicketId) {
      return;
    }

    const ctx = (ticket.context ?? {}) as Partial<SupportTicketDispatchPayload>;
    const payload: SupportTicketDispatchPayload = {
      ticketId: ticket.id,
      tenantId: ticket.tenantId,
      tenantName: ctx.tenantName ?? 'Tenant',
      userId: ticket.userId ?? ctx.userId ?? '',
      userName: ctx.userName ?? 'User',
      userEmail: ctx.userEmail ?? null,
      role: ctx.role ?? 'User',
      outletId: ticket.outletId,
      outletName: ctx.outletName ?? null,
      outletCode: ctx.outletCode ?? null,
      app: ticket.app,
      appVersion: ticket.appVersion,
      currentPage: ticket.currentPage,
      category: ticket.category,
      subject: ticket.subject,
      message: ticket.message,
      screenshot: ticket.screenshot,
    };

    try {
      const result = await this.supportProvider.createTicket(payload);
      await this.ownerPrisma.supportTicket.update({
        where: { id: ticket.id },
        data: {
          helpdeskTicketId: result.externalId,
          providerError: null,
        },
      });
    } catch (err) {
      await this.ownerPrisma.supportTicket.update({
        where: { id: ticket.id },
        data: {
          providerError: err instanceof Error ? err.message : String(err),
        },
      });
      throw err;
    }
  }
}
