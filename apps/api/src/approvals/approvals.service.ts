import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ApprovalAction, type Approval, type Prisma } from '@prisma/client';
import * as argon2 from 'argon2';
import { AuditService } from '../audit/audit.service.js';
import type { AuthenticatedUser } from '../auth/decorators/current-user.decorator.js';
import { PermissionsCacheService } from '../auth/permissions-cache.service.js';
import { RateLimiterService } from '../auth/rate-limiter.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreateApprovalDto } from './dto/approvals.dto.js';

const APPROVAL_TTL_MS = 2 * 60 * 1000;

export interface CreateApprovalResult {
  approvalId: string;
  expiresAt: Date;
}

@Injectable()
export class ApprovalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly rateLimiter: RateLimiterService,
    private readonly permissionsCache: PermissionsCacheService,
  ) {}

  async create(
    user: AuthenticatedUser,
    dto: CreateApprovalDto,
    ip: string,
  ): Promise<CreateApprovalResult> {
    await this.rateLimiter.checkPinLoginIpRateLimit(ip);
    const username = dto.username.trim();

    return this.prisma.withTenant(user.tenantId, async (tx) => {
      await this.assertRequesterOutletAccess(tx, user, dto.outletId);

      const order = await tx.posOrder.findFirst({
        where: { id: dto.orderId, tenantId: user.tenantId, outletId: dto.outletId },
        select: { id: true },
      });
      if (!order) {
        throw new NotFoundException('Order not found in this outlet');
      }

      const approver = await tx.appUser.findFirst({
        where: {
          tenantId: user.tenantId,
          archivedAt: null,
          username: { equals: username, mode: 'insensitive' },
        },
        include: {
          role: { select: { id: true, name: true } },
          userOutlets: {
            where: { outletId: dto.outletId },
            select: { id: true },
          },
        },
      });

      if (!approver || approver.status !== 'ACTIVE') {
        throw new UnauthorizedException('Invalid approver credentials');
      }

      const locked = await this.rateLimiter.isPinLocked(user.tenantId, approver.id);
      if (locked) {
        await this.auditService.record({
          tenantId: user.tenantId,
          userId: approver.id,
          action: 'APPROVAL_FAILED',
          entityType: 'approval',
          entityId: dto.orderId,
          metadata: {
            outletId: dto.outletId,
            requestedBy: user.userId,
            action: dto.action,
            reason: 'LOCKED',
          },
          ip,
          tx,
        });
        throw new UnauthorizedException(
          'Approver PIN is temporarily locked due to too many failed attempts',
        );
      }

      if (!approver.pinHash) {
        throw new UnauthorizedException('Approver PIN is not configured');
      }

      const isValidPin = await argon2.verify(approver.pinHash, dto.pin);
      if (!isValidPin) {
        const failure = await this.rateLimiter.recordPinFailure(user.tenantId, approver.id);
        await this.auditService.record({
          tenantId: user.tenantId,
          userId: approver.id,
          action: 'APPROVAL_FAILED',
          entityType: 'approval',
          entityId: dto.orderId,
          metadata: {
            outletId: dto.outletId,
            requestedBy: user.userId,
            action: dto.action,
            reason: 'INVALID_PIN',
            attemptCount: failure.count,
          },
          ip,
          tx,
        });
        throw new UnauthorizedException('Invalid approver credentials');
      }

      await this.rateLimiter.clearPinFailures(user.tenantId, approver.id);

      const approverPermissions = await this.permissionsCache.getRolePermissions(
        user.tenantId,
        approver.role.id,
      );

      const canAccessAllOutlets =
        approver.role.name === 'Owner' || approverPermissions.includes('outlet.manage');
      if (!canAccessAllOutlets && approver.userOutlets.length === 0) {
        throw new ForbiddenException('Approver is not assigned to this outlet');
      }

      this.assertApproverAuthorized(dto.action, approver.role.name, approverPermissions);

      const expiresAt = new Date(Date.now() + APPROVAL_TTL_MS);
      const approval = await tx.approval.create({
        data: {
          tenantId: user.tenantId,
          outletId: dto.outletId,
          action: dto.action,
          orderId: dto.orderId ?? null,
          approvedBy: approver.id,
          requestedBy: user.userId,
          expiresAt,
          metadata: (dto.metadata ?? {}) as Prisma.InputJsonValue,
        },
      });

      await this.auditService.record({
        tenantId: user.tenantId,
        userId: approver.id,
        action: 'APPROVAL_GRANTED',
        entityType: 'approval',
        entityId: approval.id,
        metadata: {
          outletId: dto.outletId,
          orderId: dto.orderId ?? null,
          approvalAction: dto.action,
          requestedBy: user.userId,
          approvedBy: approver.id,
        },
        ip,
        tx,
      });

      return {
        approvalId: approval.id,
        expiresAt: approval.expiresAt,
      };
    });
  }

  async consumeApproval(
    tx: Prisma.TransactionClient,
    params: {
      tenantId: string;
      outletId: string;
      orderId?: string;
      action: ApprovalAction;
      approvalId: string;
    },
  ): Promise<Approval> {
    const approval = await tx.approval.findFirst({
      where: {
        id: params.approvalId,
        tenantId: params.tenantId,
      },
    });

    if (!approval) {
      throw new ForbiddenException('Approval not found');
    }
    if (
      approval.outletId !== params.outletId ||
      (params.orderId !== undefined && approval.orderId !== params.orderId)
    ) {
      throw new ForbiddenException('Approval is not valid for this order or outlet');
    }
    if (approval.action !== params.action) {
      throw new ForbiddenException(`Approval action mismatch (expected ${params.action})`);
    }
    if (approval.usedAt !== null) {
      throw new ForbiddenException('Approval has already been used');
    }
    if (approval.expiresAt.getTime() < Date.now()) {
      throw new ForbiddenException('Approval has expired');
    }

    return tx.approval.update({
      where: { id: approval.id },
      data: { usedAt: new Date() },
    });
  }

  private assertApproverAuthorized(
    action: ApprovalAction,
    roleName: string,
    permissions: string[],
  ): void {
    switch (action) {
      case ApprovalAction.VOID_ITEM:
      case ApprovalAction.CANCEL_BILL:
      case ApprovalAction.REFUND:
        if (!permissions.includes('bill.void')) {
          throw new ForbiddenException('Approver lacks bill.void permission');
        }
        return;
      case ApprovalAction.DISCOUNT:
        if (
          !permissions.includes('discount.apply') ||
          (roleName !== 'Manager' && roleName !== 'Owner')
        ) {
          throw new ForbiddenException(
            'Discount approval requires discount.apply permission and Manager or Owner role',
          );
        }
        return;
      case ApprovalAction.REPRINT:
        if (!permissions.includes('bill.void') && roleName !== 'Manager' && roleName !== 'Owner') {
          throw new ForbiddenException('Approver lacks permission for reprint approval');
        }
        return;
      case ApprovalAction.PAY_OUT:
        if (
          !permissions.includes('payment.collect') ||
          (roleName !== 'Manager' && roleName !== 'Owner')
        ) {
          throw new ForbiddenException(
            'Pay-out approval requires payment.collect permission and Manager or Owner role',
          );
        }
        return;
      default:
        throw new BadRequestException('Unsupported approval action');
    }
  }

  private async assertRequesterOutletAccess(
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
