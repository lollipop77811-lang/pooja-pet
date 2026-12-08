import { Injectable, NotFoundException } from '@nestjs/common';
import type { Supplier } from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import type { AuthenticatedUser } from '../auth/decorators/current-user.decorator.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreateSupplierDto, UpdateSupplierDto } from './dto/inventory.dto.js';

@Injectable()
export class SuppliersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async list(user: AuthenticatedUser, includeArchived = false): Promise<Supplier[]> {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      return tx.supplier.findMany({
        where: {
          tenantId: user.tenantId,
          ...(includeArchived ? {} : { archivedAt: null }),
        },
        orderBy: { name: 'asc' },
      });
    });
  }

  async create(
    user: AuthenticatedUser,
    dto: CreateSupplierDto,
    ip: string,
  ): Promise<Supplier> {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const created = await tx.supplier.create({
        data: {
          tenantId: user.tenantId,
          name: dto.name.trim(),
          phone: dto.phone?.trim() || null,
          gstin: dto.gstin?.trim() || null,
          address: dto.address?.trim() || null,
        },
      });

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'SUPPLIER_CREATED',
        entityType: 'supplier',
        entityId: created.id,
        metadata: { name: created.name },
        ip,
        tx,
      });

      return created;
    });
  }

  async update(
    user: AuthenticatedUser,
    id: string,
    dto: UpdateSupplierDto,
    ip: string,
  ): Promise<Supplier> {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const existing = await tx.supplier.findFirst({
        where: { id, tenantId: user.tenantId, archivedAt: null },
      });
      if (!existing) {
        throw new NotFoundException('Supplier not found');
      }

      const updated = await tx.supplier.update({
        where: { id },
        data: {
          ...(dto.name ? { name: dto.name.trim() } : {}),
          ...(dto.phone !== undefined ? { phone: dto.phone?.trim() || null } : {}),
          ...(dto.gstin !== undefined ? { gstin: dto.gstin?.trim() || null } : {}),
          ...(dto.address !== undefined ? { address: dto.address?.trim() || null } : {}),
        },
      });

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'SUPPLIER_UPDATED',
        entityType: 'supplier',
        entityId: updated.id,
        metadata: { name: updated.name },
        ip,
        tx,
      });

      return updated;
    });
  }

  async archive(user: AuthenticatedUser, id: string, ip: string): Promise<Supplier> {
    return this.prisma.withTenant(user.tenantId, async (tx) => {
      const existing = await tx.supplier.findFirst({
        where: { id, tenantId: user.tenantId, archivedAt: null },
      });
      if (!existing) {
        throw new NotFoundException('Supplier not found');
      }

      const archived = await tx.supplier.update({
        where: { id },
        data: { archivedAt: new Date() },
      });

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: user.userId,
        action: 'SUPPLIER_ARCHIVED',
        entityType: 'supplier',
        entityId: archived.id,
        metadata: { name: archived.name },
        ip,
        tx,
      });

      return archived;
    });
  }
}
