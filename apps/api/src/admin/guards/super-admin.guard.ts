import {
  CanActivate,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { IS_PUBLIC_KEY } from '../../auth/decorators/public.decorator.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import {
  type RequestWithSuperAdmin,
  SUPER_ADMIN_JWT_AUDIENCE,
  type SuperAdminJwtPayload,
  getSuperAdminJwtSecret,
} from '../admin.types.js';

@Injectable()
export class SuperAdminGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwtService: JwtService,
    private readonly prisma: PrismaService,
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

    const admin = await this.prisma.superAdmin.findUnique({
      where: { id: payload.adminId },
      select: { id: true, email: true },
    });

    if (!admin) {
      throw new UnauthorizedException('Super admin account not found');
    }

    request.superAdmin = {
      adminId: admin.id,
      email: admin.email,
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
