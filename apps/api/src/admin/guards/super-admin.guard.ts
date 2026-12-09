import {
  CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { SuperAdminRole } from '@prisma/client';
import { IS_PUBLIC_KEY } from '../../auth/decorators/public.decorator.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { RedisService } from '../../redis/redis.service.js';
import {
  ADMIN_IDLE_TIMEOUT_SECONDS,
  type RequestWithSuperAdmin,
  SUPER_ADMIN_JWT_AUDIENCE,
  type SuperAdminJwtPayload,
  getSuperAdminJwtSecret,
} from '../admin.types.js';
import { SUPER_ADMIN_ROLES_KEY } from '../decorators/super-admin-roles.decorator.js';

@Injectable()
export class SuperAdminGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwtService: JwtService,
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const request = context.switchToHttp().getRequest<RequestWithSuperAdmin>();
    const token = this.extractBearerToken(request);
    if (!token) {
      throw new UnauthorizedException('Missing super admin authorization token');
    }

    let payload: SuperAdminJwtPayload;
    try {
      payload = await this.jwtService.verifyAsync<SuperAdminJwtPayload>(token, {
        secret: getSuperAdminJwtSecret(),
        audience: SUPER_ADMIN_JWT_AUDIENCE,
      });
    } catch {
      throw new UnauthorizedException('Invalid or expired super admin token');
    }

    if (payload.tokenType !== 'super_admin' || !payload.adminId || !payload.email) {
      throw new UnauthorizedException('Invalid super admin token payload');
    }

    if (payload.jti) {
      const sessionKey = `admin:session:${payload.jti}`;
      try {
        const exists = await this.redis.get(sessionKey);
        if (!exists) {
          throw new UnauthorizedException(
            'Admin session expired due to 30 minutes of inactivity',
          );
        }
        await this.redis.expire(sessionKey, ADMIN_IDLE_TIMEOUT_SECONDS);
      } catch (err) {
        if (err instanceof UnauthorizedException) throw err;
        // Ignore transient Redis outages
      }
    }

    const admin = await this.prisma.superAdmin.findUnique({
      where: { id: payload.adminId },
      select: { id: true, email: true, role: true },
    });

    if (!admin) {
      throw new UnauthorizedException('Super admin account not found');
    }

    const requiredRoles = this.reflector.getAllAndOverride<
      SuperAdminRole[] | undefined
    >(SUPER_ADMIN_ROLES_KEY, [context.getHandler(), context.getClass()]);
    if (
      requiredRoles &&
      requiredRoles.length > 0 &&
      !requiredRoles.includes(admin.role)
    ) {
      throw new ForbiddenException(
        `Requires Super Admin role: ${requiredRoles.join(' or ')}`,
      );
    }

    request.superAdmin = {
      adminId: admin.id,
      email: admin.email,
      role: admin.role,
      jti: payload.jti,
    };

    return true;
  }

  private extractBearerToken(request: RequestWithSuperAdmin): string | null {
    const authHeader = request.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return null;
    }
    const token = authHeader.slice('Bearer '.length).trim();
    return token.length > 0 ? token : null;
  }
}
