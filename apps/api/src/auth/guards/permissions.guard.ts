import {
  CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IS_SUPER_ADMIN_ONLY_KEY } from '../../admin/decorators/super-admin-only.decorator.js';
import { AuditService } from '../../audit/audit.service.js';
import { IS_AUTHENTICATED_ONLY_KEY } from '../decorators/authenticated.decorator.js';
import type { RequestWithUser } from '../decorators/current-user.decorator.js';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator.js';
import { REQUIRED_PERMISSIONS_KEY } from '../decorators/require-permission.decorator.js';

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly auditService: AuditService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') {
      return true;
    }

    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const isSuperAdminOnly = this.reflector.getAllAndOverride<boolean>(IS_SUPER_ADMIN_ONLY_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isSuperAdminOnly) {
      return true;
    }

    const request = context.switchToHttp().getRequest<RequestWithUser>();
    if (!request.user) {
      throw new ForbiddenException('Access denied: unauthenticated request');
    }

    const isAuthenticatedOnly = this.reflector.getAllAndOverride<boolean>(
      IS_AUTHENTICATED_ONLY_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (isAuthenticatedOnly) {
      return true;
    }

    const requiredPermissions = this.reflector.getAllAndOverride<string[] | undefined>(
      REQUIRED_PERMISSIONS_KEY,
      [context.getHandler(), context.getClass()],
    );

    const ip = request.ip || request.socket?.remoteAddress || 'unknown';
    const path = request.originalUrl || request.url;

    // Default is deny: every non-public endpoint must declare @RequirePermission
    if (!requiredPermissions || requiredPermissions.length === 0) {
      await this.auditService.record({
        tenantId: request.user.tenantId,
        userId: request.user.userId,
        action: 'PERMISSION_DENIED',
        entityType: 'endpoint',
        entityId: `${request.method} ${request.path}`,
        metadata: {
          method: request.method,
          path,
          reason: 'missing_permission_decorator',
          role: request.user.role,
        },
        ip,
      });
      throw new ForbiddenException('Access denied: missing permission requirement');
    }

    const userPermissions = request.user.permissions;
    const hasPermission = requiredPermissions.some((perm) => userPermissions.includes(perm));
    if (!hasPermission) {
      await this.auditService.record({
        tenantId: request.user.tenantId,
        userId: request.user.userId,
        action: 'PERMISSION_DENIED',
        entityType: 'endpoint',
        entityId: `${request.method} ${request.path}`,
        metadata: {
          method: request.method,
          path,
          requiredPermissions,
          role: request.user.role,
        },
        ip,
      });
      throw new ForbiddenException(
        `Missing required permission: ${requiredPermissions.join(' or ')}`,
      );
    }

    return true;
  }
}
