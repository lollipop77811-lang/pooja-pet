import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import type { AuthenticatedUser } from '../../auth/decorators/current-user.decorator.js';
import { IS_PUBLIC_KEY } from '../../auth/decorators/public.decorator.js';
import { ALLOW_READ_ONLY_KEY } from '../decorators/allow-read-only.decorator.js';
import { EntitlementService, UPGRADE_URL } from '../entitlement.service.js';

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const ALLOWED_WRITE_PREFIXES = [
  '/auth',
  '/subscriptions',
  '/billing',
  '/support',
  '/webhooks',
];

@Injectable()
export class ReadOnlyGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly entitlementService: EntitlementService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') {
      return true;
    }

    const req = context
      .switchToHttp()
      .getRequest<Request & { user?: AuthenticatedUser }>();

    if (!req?.method || READ_METHODS.has(req.method.toUpperCase())) {
      return true;
    }

    if (req.user?.impersonationMode === 'READ_ONLY') {
      throw new ForbiddenException({
        code: 'IMPERSONATION_READ_ONLY',
        message:
          'Support session is in READ_ONLY mode. Writes are not permitted.',
      });
    }

    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const allowReadOnly = this.reflector.getAllAndOverride<boolean>(
      ALLOW_READ_ONLY_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (allowReadOnly) return true;

    const path = req.path || req.url || '';
    if (ALLOWED_WRITE_PREFIXES.some((prefix) => path.startsWith(prefix))) {
      return true;
    }

    if (!req.user?.tenantId) {
      return true;
    }

    const readOnly = await this.entitlementService.isReadOnly(req.user.tenantId);
    if (readOnly) {
      throw new ForbiddenException({
        code: 'ACCOUNT_READ_ONLY',
        message:
          'Your account is in read-only mode (suspended or cancelled). You can still view and export data, or renew your subscription.',
        upgradeUrl: UPGRADE_URL,
      });
    }

    return true;
  }
}
