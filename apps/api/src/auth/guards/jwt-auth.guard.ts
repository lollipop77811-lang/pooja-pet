import {
  CanActivate,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { IS_SUPER_ADMIN_ONLY_KEY } from '../../admin/decorators/super-admin-only.decorator.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { JwtPayload } from '../auth.service.js';
import type { RequestWithUser } from '../decorators/current-user.decorator.js';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator.js';
import { PermissionsCacheService } from '../permissions-cache.service.js';

type VerifiedTenantJwt = JwtPayload & {
  aud?: string | string[];
  tokenType?: string;
  impersonatedBy?: string;
  impersonatedByName?: string;
  impersonationMode?: 'READ_ONLY' | 'FULL';
  impersonationReason?: string;
  impersonationExpiresAt?: string;
};

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwtService: JwtService,
    private readonly prisma: PrismaService,
    private readonly permissionsCache: PermissionsCacheService,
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
    const token = this.extractBearerToken(request);
    if (!token) {
      throw new UnauthorizedException('Missing authorization token');
    }

    let payload: VerifiedTenantJwt;
    try {
      payload = await this.jwtService.verifyAsync<VerifiedTenantJwt>(token, {
        secret: process.env.JWT_SECRET,
      });
    } catch {
      throw new UnauthorizedException('Invalid or expired access token');
    }

    const hasAdminAudience =
      payload.aud === 'super-admin' ||
      (Array.isArray(payload.aud) && payload.aud.includes('super-admin'));
    if (
      payload.tokenType === 'super_admin' ||
      hasAdminAudience ||
      !payload.userId ||
      !payload.tenantId
    ) {
      throw new UnauthorizedException('Invalid token payload');
    }

    const userRecord = await this.prisma.withTenant(payload.tenantId, async (tx) => {
      return tx.appUser.findFirst({
        where: {
          id: payload.userId,
          tenantId: payload.tenantId,
          archivedAt: null,
        },
        include: {
          role: {
            select: {
              id: true,
              name: true,
            },
          },
        },
      });
    });

    if (!userRecord || userRecord.status !== 'ACTIVE') {
      throw new UnauthorizedException('User account is inactive or not found');
    }

    let permissions = await this.permissionsCache.getRolePermissions(
      userRecord.tenantId,
      userRecord.role.id,
    );

    if (payload.impersonatedBy) {
      const tenant = await this.prisma.withTenant(userRecord.tenantId, (tx) =>
        tx.tenant.findUnique({
          where: { id: userRecord.tenantId },
          select: { settings: true },
        }),
      );
      const settingsObj =
        tenant?.settings && typeof tenant.settings === 'object' && !Array.isArray(tenant.settings)
          ? (tenant.settings as Record<string, unknown>)
          : {};
      if (settingsObj.allowSupportSalaryView !== true) {
        permissions = permissions.filter((p) => p !== 'salary.view');
      }
    }

    request.user = {
      userId: userRecord.id,
      tenantId: userRecord.tenantId,
      role: userRecord.role.name,
      permissions,
      ...(payload.outletId ? { outletId: payload.outletId } : {}),
      ...(payload.deviceId ? { deviceId: payload.deviceId } : {}),
      ...(payload.impersonatedBy
        ? {
            impersonatedBy: payload.impersonatedBy,
            impersonatedByName: payload.impersonatedByName,
            impersonationMode: payload.impersonationMode,
            impersonationReason: payload.impersonationReason,
            impersonationExpiresAt: payload.impersonationExpiresAt,
          }
        : {}),
    };

    return true;
  }

  private extractBearerToken(request: RequestWithUser): string | null {
    const authHeader = request.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.slice('Bearer '.length).trim();
      if (token.length > 0) {
        return token;
      }
    }

    const cookieHeader = request.headers.cookie;
    if (cookieHeader) {
      for (const pair of cookieHeader.split(';')) {
        const eqIdx = pair.indexOf('=');
        if (eqIdx === -1) continue;
        const name = pair.slice(0, eqIdx).trim();
        if (name === 'pos_access_token') {
          const val = decodeURIComponent(pair.slice(eqIdx + 1).trim());
          return val.length > 0 ? val : null;
        }
      }
    }

    return null;
  }
}
