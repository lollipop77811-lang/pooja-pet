import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { BusinessType, type Outlet, Prisma } from '@prisma/client';
import { randomInt } from 'crypto';
import { AuditService } from '../audit/audit.service.js';
import type { AuthenticatedUser } from '../auth/decorators/current-user.decorator.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  type CreateOutletDto,
  defaultKotModeForBusinessType,
  type UpdateOutletDto,
} from './dto/outlet.dto.js';

const OUTLET_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const OUTLET_CODE_LENGTH = 6;
const MAX_CODE_GENERATION_ATTEMPTS = 5;

export interface OutletModules {
  tables: boolean;
  kds: boolean;
  aggregators: boolean;
  dineIn: boolean;
}

export const DEFAULT_MODULES_BY_BUSINESS_TYPE: Record<BusinessType, OutletModules> = {
  CLOUD_KITCHEN: { tables: false, kds: true, aggregators: true, dineIn: false },
  RESTAURANT: { tables: true, kds: true, aggregators: false, dineIn: true },
  HYBRID: { tables: true, kds: true, aggregators: true, dineIn: true },
};

@Injectable()
export class OutletsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async create(user: AuthenticatedUser, dto: CreateOutletDto, ip: string): Promise<Outlet> {
    for (let attempt = 0; attempt < MAX_CODE_GENERATION_ATTEMPTS; attempt++) {
      try {
        return await this.createOnce(user, dto, ip);
      } catch (error) {
        if (this.isCodeUniqueConflict(error) && attempt < MAX_CODE_GENERATION_ATTEMPTS - 1) {
          continue;
        }
        throw error;
      }
    }
    throw new Error('Failed to generate unique outlet code');
  }

  async findAll(user: AuthenticatedUser): Promise<Outlet[]> {
    const canManageAll = user.permissions.includes('outlet.manage');

    return this.prisma.withTenant(user.tenantId, async (tx) => {
      return tx.outlet.findMany({
        where: {
          tenantId: user.tenantId,
          archivedAt: null,
          ...(canManageAll
            ? {}
            : {
                userOutlets: {
                  some: { userId: user.userId },
                },
              }),
        },
        orderBy: { createdAt: 'asc' },
      });
    });
  }

  async update(
    user: AuthenticatedUser,
    outletId: string,
    dto: UpdateOutletDto,
    ip: string,
  ): Promise<Outlet> {
    const canManageAll = user.permissions.includes('outlet.manage');

    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const existing = await tx.outlet.findFirst({
        where: {
          id: outletId,
          tenantId: user.tenantId,
          archivedAt: null,
        },
      });

      if (!existing) {
        throw new NotFoundException('Outlet not found');
      }

      if (!canManageAll) {
        const assignment = await tx.userOutlet.findUnique({
          where: {
            userId_outletId: {
              userId: user.userId,
              outletId,
            },
          },
        });
        if (!assignment) {
          await this.auditService.record({
            tenantId: user.tenantId,
            userId: user.userId,
            action: 'PERMISSION_DENIED',
            entityType: 'outlet',
            entityId: outletId,
            metadata: { reason: 'OUTLET_NOT_ASSIGNED', role: user.role },
            ip,
          });
          throw new ForbiddenException('You are not assigned to this outlet');
        }
      }

      const data: Prisma.OutletUpdateInput = {};
      if (dto.name !== undefined) {
        data.name = dto.name.trim();
      }
      if (dto.businessType !== undefined) {
        data.businessType = dto.businessType;
      }
      if (dto.gstin !== undefined) {
        data.gstin = dto.gstin ? dto.gstin.trim() : null;
      }
      if (dto.address !== undefined) {
        data.address = dto.address ? dto.address.trim() : null;
      }
      if (dto.modules !== undefined) {
        data.modules = this.mergeJsonObject(existing.modules, dto.modules);
      }
      if (dto.settings !== undefined) {
        data.settings = this.mergeJsonObject(existing.settings, dto.settings);
      }

      const updated = await tx.outlet.update({
        where: { id: existing.id },
        data,
      });

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'OUTLET_UPDATED',
        entityType: 'outlet',
        entityId: updated.id,
        metadata: { changes: dto },
        ip,
        tx,
      });

      return updated;
    });
  }

  async archive(user: AuthenticatedUser, outletId: string, ip: string): Promise<Outlet> {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const existing = await tx.outlet.findFirst({
        where: {
          id: outletId,
          tenantId: user.tenantId,
        },
      });

      if (!existing) {
        throw new NotFoundException('Outlet not found');
      }

      if (existing.archivedAt !== null) {
        return existing;
      }

      const archived = await tx.outlet.update({
        where: { id: existing.id },
        data: { archivedAt: new Date() },
      });

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'OUTLET_ARCHIVED',
        entityType: 'outlet',
        entityId: archived.id,
        metadata: { code: archived.code },
        ip,
        tx,
      });

      return archived;
    });
  }

  private async createOnce(
    user: AuthenticatedUser,
    dto: CreateOutletDto,
    ip: string,
  ): Promise<Outlet> {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      // Lock tenant row to prevent concurrent outlet creation from bypassing max_outlets
      await tx.$executeRaw`SELECT id FROM tenant WHERE id = ${user.tenantId}::uuid FOR UPDATE`;

      const tenant = await tx.tenant.findUnique({
        where: { id: user.tenantId },
        include: { plan: true },
      });

      if (!tenant) {
        throw new NotFoundException('Tenant not found');
      }

      if (!tenant.plan) {
        throw new ForbiddenException('Tenant has no active plan assigned');
      }

      const activeOutlets = await tx.outlet.count({
        where: {
          tenantId: user.tenantId,
          archivedAt: null,
        },
      });

      if (activeOutlets >= tenant.plan.maxOutlets) {
        throw new ForbiddenException(
          `Outlet limit reached: your ${tenant.plan.name} plan allows a maximum of ${tenant.plan.maxOutlets} outlet(s).`,
        );
      }

      const code = this.generateOutletCode();
      const defaultModules = DEFAULT_MODULES_BY_BUSINESS_TYPE[dto.businessType];

      const outlet = await tx.outlet.create({
        data: {
          tenantId: user.tenantId,
          name: dto.name.trim(),
          code,
          businessType: dto.businessType,
          modules: defaultModules as unknown as Prisma.InputJsonValue,
          settings: {
            kotMode: defaultKotModeForBusinessType(dto.businessType),
          } as unknown as Prisma.InputJsonValue,
          gstin: dto.gstin ? dto.gstin.trim() : null,
          address: dto.address ? dto.address.trim() : null,
        },
      });

      await tx.kitchenStation.create({
        data: {
          tenantId: user.tenantId,
          outletId: outlet.id,
          name: 'Kitchen',
          isDefault: true,
          sortOrder: 0,
        },
      });

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'OUTLET_CREATED',
        entityType: 'outlet',
        entityId: outlet.id,
        metadata: {
          name: outlet.name,
          code: outlet.code,
          businessType: outlet.businessType,
        },
        ip,
        tx,
      });

      return outlet;
    });
  }

  private generateOutletCode(): string {
    let code = '';
    for (let i = 0; i < OUTLET_CODE_LENGTH; i++) {
      code += OUTLET_CODE_ALPHABET[randomInt(0, OUTLET_CODE_ALPHABET.length)];
    }
    return code;
  }

  private mergeJsonObject(
    existing: Prisma.JsonValue,
    patch: object,
  ): Prisma.InputJsonValue {
    const base =
      existing && typeof existing === 'object' && !Array.isArray(existing)
        ? (existing as Record<string, unknown>)
        : {};
    return { ...base, ...patch } as Prisma.InputJsonValue;
  }

  private isCodeUniqueConflict(error: unknown): boolean {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const target = error.meta?.target;
      return Array.isArray(target) ? target.includes('code') : target === 'code';
    }
    return false;
  }
}
