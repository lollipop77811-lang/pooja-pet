import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma, UserStatus } from '@prisma/client';
import * as argon2 from 'argon2';
import { AuditService } from '../audit/audit.service.js';
import type { AuthenticatedUser } from '../auth/decorators/current-user.decorator.js';
import { EntitlementService } from '../entitlement/entitlement.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreateStaffDto, SetPinDto, UpdateStaffDto } from './dto/staff.dto.js';

export interface AssignableRoleResponse {
  id: string;
  name: string;
  isSystem: boolean;
}

export interface StaffMemberResponse {
  id: string;
  tenantId: string;
  name: string;
  phone: string | null;
  email: string | null;
  username: string;
  roleId: string;
  status: UserStatus;
  lastLoginAt: Date | null;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  role: {
    id: string;
    name: string;
    isSystem: boolean;
  };
  outletIds: string[];
}

type StaffWithRelations = Prisma.AppUserGetPayload<{
  include: {
    role: true;
    userOutlets: true;
  };
}>;

@Injectable()
export class StaffService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly entitlementService: EntitlementService,
  ) {}

  async create(
    actor: AuthenticatedUser,
    dto: CreateStaffDto,
    ip: string,
  ): Promise<StaffMemberResponse> {
    await this.entitlementService.assertCanCreateUser(actor.tenantId);

    const username = dto.username.trim();
    const uniqueOutletIds = [...new Set(dto.outletIds)];

    return this.prisma.withTenant(actor.tenantId, async (tx) => {
      const targetRole = await this.loadVisibleRole(tx, actor.tenantId, dto.roleId);
      await this.assertCanAssignRole(actor, targetRole, ip);

      await this.assertValidTenantOutlets(tx, actor.tenantId, uniqueOutletIds);

      const existingUsername = await tx.appUser.findFirst({
        where: { tenantId: actor.tenantId, username },
      });
      if (existingUsername) {
        throw new ConflictException('Username is already taken in this tenant');
      }

      const created = await tx.appUser.create({
        data: {
          tenantId: actor.tenantId,
          name: dto.name.trim(),
          phone: dto.phone ? dto.phone.trim() : null,
          email: dto.email ? dto.email.trim().toLowerCase() : null,
          username,
          roleId: targetRole.id,
          status: 'ACTIVE',
        },
      });

      if (uniqueOutletIds.length > 0) {
        await tx.userOutlet.createMany({
          data: uniqueOutletIds.map((outletId) => ({
            tenantId: actor.tenantId,
            userId: created.id,
            outletId,
          })),
        });
      }

      await this.auditService.record({
        tenantId: actor.tenantId,
        userId: actor.userId,
        action: 'STAFF_CREATED',
        entityType: 'app_user',
        entityId: created.id,
        metadata: {
          username: created.username,
          phone: created.phone,
          roleId: targetRole.id,
          roleName: targetRole.name,
          outletIds: uniqueOutletIds,
        },
        ip,
        tx,
      });

      const hydrated = await tx.appUser.findUniqueOrThrow({
        where: { id: created.id },
        include: { role: true, userOutlets: true },
      });

      return this.toResponse(hydrated);
    });
  }

  async findAssignableRoles(actor: AuthenticatedUser): Promise<AssignableRoleResponse[]> {
    return this.prisma.withTenant(actor.tenantId, async (tx) => {
      const rows = await tx.role.findMany({
        where: {
          OR: [{ tenantId: actor.tenantId }, { tenantId: null }],
        },
        include: {
          rolePermissions: {
            include: {
              permission: true,
            },
          },
        },
        orderBy: { name: 'asc' },
      });

      const byName = new Map<string, (typeof rows)[number]>();
      for (const role of rows) {
        const existing = byName.get(role.name);
        if (!existing || role.tenantId === actor.tenantId) {
          byName.set(role.name, role);
        }
      }

      const actorPermissions = new Set(actor.permissions);
      const assignable: AssignableRoleResponse[] = [];
      for (const role of byName.values()) {
        if (role.name === 'Owner' && actor.role !== 'Owner') {
          continue;
        }
        const roleCodes = role.rolePermissions.map((rp) => rp.permission.code);
        const exceedsActor = roleCodes.some((code) => !actorPermissions.has(code));
        if (exceedsActor) {
          continue;
        }
        assignable.push({
          id: role.id,
          name: role.name,
          isSystem: role.isSystem,
        });
      }

      return assignable;
    });
  }

  async findAll(actor: AuthenticatedUser): Promise<StaffMemberResponse[]> {
    return this.prisma.withTenant(actor.tenantId, async (tx) => {
      const rows = await tx.appUser.findMany({
        where: {
          tenantId: actor.tenantId,
          archivedAt: null,
        },
        include: {
          role: true,
          userOutlets: true,
        },
        orderBy: { createdAt: 'asc' },
      });

      return rows.map((row) => this.toResponse(row));
    });
  }

  async update(
    actor: AuthenticatedUser,
    staffId: string,
    dto: UpdateStaffDto,
    ip: string,
  ): Promise<StaffMemberResponse> {
    return this.prisma.withTenant(actor.tenantId, async (tx) => {
      const existing = await tx.appUser.findFirst({
        where: {
          id: staffId,
          tenantId: actor.tenantId,
          archivedAt: null,
        },
        include: {
          role: true,
        },
      });

      if (!existing) {
        throw new NotFoundException('Staff member not found');
      }

      if (existing.role.name === 'Owner' && actor.role !== 'Owner') {
        await this.auditService.record({
          tenantId: actor.tenantId,
          userId: actor.userId,
          action: 'PERMISSION_DENIED',
          entityType: 'app_user',
          entityId: existing.id,
          metadata: { reason: 'CANNOT_EDIT_OWNER', role: actor.role },
          ip,
        });
        throw new ForbiddenException('Only an Owner can edit an Owner account');
      }

      let newRoleName = existing.role.name;
      if (dto.roleId !== undefined) {
        const targetRole = await this.loadVisibleRole(tx, actor.tenantId, dto.roleId);
        await this.assertCanAssignRole(actor, targetRole, ip, existing.id);
        newRoleName = targetRole.name;
      }

      if (dto.username !== undefined && dto.username.trim() !== existing.username) {
        const duplicate = await tx.appUser.findFirst({
          where: {
            tenantId: actor.tenantId,
            username: dto.username.trim(),
            id: { not: existing.id },
          },
        });
        if (duplicate) {
          throw new ConflictException('Username is already taken in this tenant');
        }
      }

      if (dto.outletIds !== undefined) {
        const uniqueOutletIds = [...new Set(dto.outletIds)];
        await this.assertValidTenantOutlets(tx, actor.tenantId, uniqueOutletIds);

        await tx.userOutlet.deleteMany({
          where: { userId: existing.id, tenantId: actor.tenantId },
        });
        if (uniqueOutletIds.length > 0) {
          await tx.userOutlet.createMany({
            data: uniqueOutletIds.map((outletId) => ({
              tenantId: actor.tenantId,
              userId: existing.id,
              outletId,
            })),
          });
        }
      }

      const data: Prisma.AppUserUncheckedUpdateInput = {};
      if (dto.name !== undefined) data.name = dto.name.trim();
      if (dto.phone !== undefined) data.phone = dto.phone ? dto.phone.trim() : null;
      if (dto.email !== undefined) data.email = dto.email ? dto.email.trim().toLowerCase() : null;
      if (dto.username !== undefined) data.username = dto.username.trim();
      if (dto.roleId !== undefined) data.roleId = dto.roleId;
      if (dto.status !== undefined) data.status = dto.status;

      const updated = await tx.appUser.update({
        where: { id: existing.id },
        data,
        include: {
          role: true,
          userOutlets: true,
        },
      });

      if (dto.roleId !== undefined && dto.roleId !== existing.roleId) {
        await this.auditService.record({
          tenantId: actor.tenantId,
          userId: actor.userId,
          action: 'STAFF_ROLE_CHANGED',
          entityType: 'app_user',
          entityId: updated.id,
          metadata: {
            previousRoleId: existing.roleId,
            previousRoleName: existing.role.name,
            newRoleId: dto.roleId,
            newRoleName,
          },
          ip,
          tx,
        });
      }

      const hasOtherChanges =
        dto.name !== undefined ||
        dto.phone !== undefined ||
        dto.email !== undefined ||
        dto.username !== undefined ||
        dto.status !== undefined ||
        dto.outletIds !== undefined;

      if (hasOtherChanges) {
        await this.auditService.record({
          tenantId: actor.tenantId,
          userId: actor.userId,
          action: 'STAFF_UPDATED',
          entityType: 'app_user',
          entityId: updated.id,
          metadata: { changes: dto },
          ip,
          tx,
        });
      }

      return this.toResponse(updated);
    });
  }

  async archive(
    actor: AuthenticatedUser,
    staffId: string,
    ip: string,
  ): Promise<StaffMemberResponse> {
    return this.prisma.withTenant(actor.tenantId, async (tx) => {
      const existing = await tx.appUser.findFirst({
        where: {
          id: staffId,
          tenantId: actor.tenantId,
        },
        include: {
          role: true,
          userOutlets: true,
        },
      });

      if (!existing) {
        throw new NotFoundException('Staff member not found');
      }

      if (existing.role.name === 'Owner' && actor.role !== 'Owner') {
        await this.auditService.record({
          tenantId: actor.tenantId,
          userId: actor.userId,
          action: 'PERMISSION_DENIED',
          entityType: 'app_user',
          entityId: existing.id,
          metadata: { reason: 'CANNOT_ARCHIVE_OWNER', role: actor.role },
          ip,
        });
        throw new ForbiddenException('Only an Owner can archive an Owner account');
      }

      if (existing.id === actor.userId) {
        throw new BadRequestException('Cannot archive your own account');
      }

      if (existing.archivedAt !== null) {
        return this.toResponse(existing);
      }

      const archived = await tx.appUser.update({
        where: { id: existing.id },
        data: {
          archivedAt: new Date(),
          status: 'DISABLED',
        },
        include: {
          role: true,
          userOutlets: true,
        },
      });

      await tx.refreshToken.updateMany({
        where: { userId: existing.id, tenantId: actor.tenantId, revokedAt: null },
        data: { revokedAt: new Date() },
      });

      await this.auditService.record({
        tenantId: actor.tenantId,
        userId: actor.userId,
        action: 'STAFF_ARCHIVED',
        entityType: 'app_user',
        entityId: archived.id,
        metadata: { username: archived.username, roleName: archived.role.name },
        ip,
        tx,
      });

      return this.toResponse(archived);
    });
  }

  async setPin(
    actor: AuthenticatedUser,
    staffId: string,
    dto: SetPinDto,
    ip: string,
  ): Promise<{ message: string }> {
    const pinHash = await argon2.hash(dto.pin);

    return this.prisma.withTenant(actor.tenantId, async (tx) => {
      const existing = await tx.appUser.findFirst({
        where: {
          id: staffId,
          tenantId: actor.tenantId,
          archivedAt: null,
        },
        include: {
          role: true,
        },
      });

      if (!existing) {
        throw new NotFoundException('Staff member not found');
      }

      if (existing.role.name === 'Owner' && actor.role !== 'Owner') {
        await this.auditService.record({
          tenantId: actor.tenantId,
          userId: actor.userId,
          action: 'PERMISSION_DENIED',
          entityType: 'app_user',
          entityId: existing.id,
          metadata: { reason: 'CANNOT_SET_OWNER_PIN', role: actor.role },
          ip,
        });
        throw new ForbiddenException('Only an Owner can set PIN for an Owner account');
      }

      await tx.appUser.update({
        where: { id: existing.id },
        data: { pinHash },
      });

      // Never log the plaintext or hashed PIN in audit metadata
      await this.auditService.record({
        tenantId: actor.tenantId,
        userId: actor.userId,
        action: 'STAFF_PIN_SET',
        entityType: 'app_user',
        entityId: existing.id,
        metadata: {
          targetUsername: existing.username,
          targetRoleName: existing.role.name,
        },
        ip,
        tx,
      });

      return { message: 'PIN updated successfully' };
    });
  }

  private async loadVisibleRole(
    tx: Prisma.TransactionClient,
    tenantId: string,
    roleId: string,
  ) {
    const role = await tx.role.findFirst({
      where: {
        id: roleId,
        OR: [{ tenantId }, { tenantId: null }],
      },
      include: {
        rolePermissions: {
          include: {
            permission: true,
          },
        },
      },
    });

    if (!role) {
      throw new NotFoundException('Role not found');
    }
    return role;
  }

  private async assertCanAssignRole(
    actor: AuthenticatedUser,
    targetRole: Prisma.RoleGetPayload<{
      include: { rolePermissions: { include: { permission: true } } };
    }>,
    ip: string,
    targetUserId?: string,
  ): Promise<void> {
    if (targetRole.name === 'Owner' && actor.role !== 'Owner') {
      await this.auditService.record({
        tenantId: actor.tenantId,
        userId: actor.userId,
        action: 'PERMISSION_DENIED',
        entityType: 'app_user',
        entityId: targetUserId ?? null,
        metadata: { reason: 'CANNOT_ASSIGN_OWNER_ROLE', role: actor.role },
        ip,
      });
      throw new ForbiddenException('Only an Owner can create or assign an Owner role');
    }

    const targetPermCodes = targetRole.rolePermissions.map((rp) => rp.permission.code);
    const exceedsPermissions = targetPermCodes.some((code) => !actor.permissions.includes(code));
    if (exceedsPermissions) {
      await this.auditService.record({
        tenantId: actor.tenantId,
        userId: actor.userId,
        action: 'PERMISSION_DENIED',
        entityType: 'app_user',
        entityId: targetUserId ?? null,
        metadata: {
          reason: 'ROLE_EXCEEDS_ACTOR_PERMISSIONS',
          targetRoleId: targetRole.id,
          role: actor.role,
        },
        ip,
      });
      throw new ForbiddenException(
        'Cannot assign a role with more permissions than your own',
      );
    }
  }

  private async assertValidTenantOutlets(
    tx: Prisma.TransactionClient,
    tenantId: string,
    outletIds: string[],
  ): Promise<void> {
    if (outletIds.length === 0) {
      return;
    }

    const outlets = await tx.outlet.findMany({
      where: {
        id: { in: outletIds },
        tenantId,
        archivedAt: null,
      },
      select: { id: true },
    });

    if (outlets.length !== outletIds.length) {
      throw new BadRequestException('One or more outlets do not exist in this tenant');
    }
  }

  private toResponse(row: StaffWithRelations): StaffMemberResponse {
    return {
      id: row.id,
      tenantId: row.tenantId,
      name: row.name,
      phone: row.phone,
      email: row.email,
      username: row.username,
      roleId: row.roleId,
      status: row.status,
      lastLoginAt: row.lastLoginAt,
      archivedAt: row.archivedAt,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      role: {
        id: row.role.id,
        name: row.role.name,
        isSystem: row.role.isSystem,
      },
      outletIds: row.userOutlets.map((uo) => uo.outletId),
    };
  }
}
