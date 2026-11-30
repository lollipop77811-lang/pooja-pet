import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { Plan, Prisma } from '@prisma/client';
import * as argon2 from 'argon2';
import { maskPhone } from '../audit/audit.service.js';
import { RateLimiterService } from '../auth/rate-limiter.service.js';
import { PrismaAdminService } from '../prisma/prisma-admin.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  type AdminLoginResponse,
  type PaginatedAdminTenantsResponse,
  SUPER_ADMIN_JWT_AUDIENCE,
  type SuperAdminJwtPayload,
  getSuperAdminJwtSecret,
} from './admin.types.js';
import type { AdminLoginDto, GetAdminTenantsQueryDto } from './dto/admin.dto.js';

@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly prismaAdmin: PrismaAdminService,
    private readonly jwtService: JwtService,
    private readonly rateLimiter: RateLimiterService,
  ) {}

  async login(dto: AdminLoginDto, ip: string): Promise<AdminLoginResponse> {
    const email = dto.email.trim().toLowerCase();
    await this.rateLimiter.checkAdminLoginRateLimit(email, ip);

    const admin = await this.prisma.superAdmin.findUnique({
      where: { email },
    });

    if (!admin) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const passwordMatches = await argon2.verify(admin.passwordHash, dto.password);
    if (!passwordMatches) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const accessToken = await this.jwtService.signAsync(
      {
        sub: admin.id,
        adminId: admin.id,
        email: admin.email,
        tokenType: 'super_admin',
      } satisfies SuperAdminJwtPayload,
      {
        secret: getSuperAdminJwtSecret(),
        audience: SUPER_ADMIN_JWT_AUDIENCE,
        expiresIn: '8h',
      },
    );

    return {
      accessToken,
      admin: {
        id: admin.id,
        email: admin.email,
      },
    };
  }

  async listTenants(query: GetAdminTenantsQueryDto): Promise<PaginatedAdminTenantsResponse> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const search = query.search?.trim();

    const where: Prisma.TenantWhereInput = search
      ? {
          OR: [
            { name: { contains: search, mode: 'insensitive' } },
            {
              users: {
                some: {
                  archivedAt: null,
                  phone: { contains: search },
                },
              },
            },
          ],
        }
      : {};

    const [rows, total] = await Promise.all([
      this.prismaAdmin.tenant.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        include: {
          plan: {
            select: {
              code: true,
              name: true,
            },
          },
          _count: {
            select: {
              outlets: {
                where: { archivedAt: null },
              },
            },
          },
          users: {
            where: {
              archivedAt: null,
              phone: { not: null },
            },
            orderBy: { createdAt: 'asc' },
            take: 1,
            select: {
              phone: true,
            },
          },
        },
      }),
      this.prismaAdmin.tenant.count({ where }),
    ]);

    const items = rows.map((row) => ({
      id: row.id,
      name: row.name,
      status: row.status,
      plan: row.plan ? { code: row.plan.code, name: row.plan.name } : null,
      outletCount: row._count.outlets,
      ownerPhone: row.users[0]?.phone ? maskPhone(row.users[0].phone) : null,
      createdAt: row.createdAt,
    }));

    return {
      items,
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  async listPlans(): Promise<Plan[]> {
    return this.prismaAdmin.plan.findMany({
      orderBy: { priceMonthlyPaise: 'asc' },
    });
  }
}
