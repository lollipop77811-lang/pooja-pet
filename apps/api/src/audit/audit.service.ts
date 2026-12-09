import { Injectable } from '@nestjs/common';
import { ActivationEventType, type AuditLog, type Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import type { GetAuditLogsQueryDto } from './dto/audit.dto.js';

export interface RecordAuditParams {
  action: string;
  entityType: string;
  entityId?: string | null;
  metadata?: Record<string, unknown>;
  userId?: string | null;
  tenantId: string;
  ip?: string | null;
  tx?: Prisma.TransactionClient;
}

export interface PaginatedAuditLogsResponse {
  items: AuditLog[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

const SECRET_KEY_PATTERN = /(otp|pin|password|secret|jwt|token|authorization)/i;
const PHONE_KEY_PATTERN = /(phone|mobile)/i;
const PHONE_VALUE_PATTERN = /^\+?[1-9]\d{7,14}$/;
const JWT_VALUE_PATTERN = /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

export function maskPhone(phone: string): string {
  const trimmed = phone.trim();
  if (trimmed.length <= 4) {
    return '****';
  }
  const last4 = trimmed.slice(-4);
  const prefix = trimmed.slice(0, -4).replace(/\d/g, '*');
  return `${prefix}${last4}`;
}

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async record(params: RecordAuditParams): Promise<void> {
    const sanitizedMetadata = this.sanitizeValue(params.metadata ?? {}) as Prisma.InputJsonValue;

    const data: Prisma.AuditLogUncheckedCreateInput = {
      tenantId: params.tenantId,
      userId: params.userId ?? null,
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId ?? null,
      metadata: sanitizedMetadata,
      ip: params.ip ?? null,
    };

    if (params.tx) {
      await params.tx.auditLog.create({ data });
      return;
    }

    await this.prisma.withTenant(params.tenantId, async (tx) => {
      await tx.auditLog.create({ data });
    });
  }

  async recordActivationEvent(
    tenantId: string,
    eventType: ActivationEventType,
    metadata?: Record<string, unknown>,
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    const sanitized = this.sanitizeValue(metadata ?? {}) as Prisma.InputJsonValue;
    const row = {
      tenantId,
      eventType,
      metadata: sanitized,
    };

    if (tx) {
      await tx.activationEvent.createMany({
        data: [row],
        skipDuplicates: true,
      });
      return;
    }

    await this.prisma.withTenant(tenantId, async (tenantTx) => {
      await tenantTx.activationEvent.createMany({
        data: [row],
        skipDuplicates: true,
      });
    });
  }

  async findAll(
    tenantId: string,
    query: GetAuditLogsQueryDto,
  ): Promise<PaginatedAuditLogsResponse> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const gteValue = query.from ?? query.startDate;
    const lteValue = query.to ?? query.endDate;

    const where: Prisma.AuditLogWhereInput = {
      tenantId,
      ...(query.action ? { action: query.action.trim() } : {}),
      ...(query.userId ? { userId: query.userId } : {}),
      ...(gteValue || lteValue
        ? {
            createdAt: {
              ...(gteValue ? { gte: new Date(gteValue) } : {}),
              ...(lteValue ? { lte: new Date(lteValue) } : {}),
            },
          }
        : {}),
    };

    return this.prisma.withTenant(tenantId, async (tx) => {
      const [items, total] = await Promise.all([
        tx.auditLog.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          skip: (page - 1) * limit,
          take: limit,
        }),
        tx.auditLog.count({ where }),
      ]);

      return {
        items,
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      };
    });
  }

  private sanitizeValue(value: unknown, key?: string): unknown {
    if (key && SECRET_KEY_PATTERN.test(key)) {
      return '[REDACTED]';
    }

    if (typeof value === 'string') {
      if (JWT_VALUE_PATTERN.test(value.trim())) {
        return '[REDACTED]';
      }
      if (key && PHONE_KEY_PATTERN.test(key)) {
        return maskPhone(value);
      }
      if (PHONE_VALUE_PATTERN.test(value.trim())) {
        return maskPhone(value);
      }
      return value;
    }

    if (Array.isArray(value)) {
      return value.map((item) => this.sanitizeValue(item));
    }

    if (value instanceof Date) {
      return value.toISOString();
    }

    if (value !== null && typeof value === 'object') {
      const sanitized: Record<string, unknown> = {};
      for (const [entryKey, entryVal] of Object.entries(value)) {
        if (entryVal !== undefined) {
          sanitized[entryKey] = this.sanitizeValue(entryVal, entryKey);
        }
      }
      return sanitized;
    }

    return value;
  }
}
