import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import type { Observable } from 'rxjs';
import type { RequestWithUser } from '../auth/decorators/current-user.decorator.js';
import { PrismaMigrateService } from '../prisma/prisma-migrate.service.js';

@Injectable()
export class ImpersonationAuditInterceptor implements NestInterceptor {
  constructor(private readonly ownerPrisma: PrismaMigrateService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() === 'http') {
      const req = context.switchToHttp().getRequest<RequestWithUser>();
      const user = req.user;
      if (user?.impersonatedBy) {
        const ip = req.ip || req.socket?.remoteAddress || 'unknown';
        const reason = user.impersonationReason ?? 'Support';
        const path = req.originalUrl || req.url;

        void Promise.all([
          this.ownerPrisma.adminAuditLog.create({
            data: {
              adminId: user.impersonatedBy,
              action: 'IMPERSONATION_REQUEST',
              targetType: 'tenant',
              targetId: user.tenantId,
              targetTenantId: user.tenantId,
              ipAddress: ip,
              metadata: {
                method: req.method,
                path,
                mode: user.impersonationMode ?? 'READ_ONLY',
                reason,
              },
            },
          }),
          this.ownerPrisma.auditLog.create({
            data: {
              tenant: { connect: { id: user.tenantId } },
              user: { connect: { id: user.userId } },
              action: 'SUPPORT_VIEWED_ACCOUNT',
              entityType: 'tenant',
              entityId: user.tenantId,
              ip,
              metadata: {
                message: `Support viewed your account: ${reason}`,
                adminId: user.impersonatedBy,
                method: req.method,
                path,
              },
            },
          }),
        ]).catch(() => undefined);
      }
    }
    return next.handle();
  }
}
