import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { RedisService } from '../redis/redis.service.js';

const PERMISSIONS_CACHE_TTL_SEC = 60;

@Injectable()
export class PermissionsCacheService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  async getRolePermissions(tenantId: string, roleId: string): Promise<string[]> {
    const cacheKey = this.roleCacheKey(roleId);
    const cached = await this.redis.get(cacheKey);
    if (cached !== null) {
      return JSON.parse(cached) as string[];
    }

    const rows = await this.prisma.withTenant(tenantId, async (tx) => {
      return tx.rolePermission.findMany({
        where: { roleId },
        include: { permission: true },
      });
    });

    const codes = rows.map((row) => row.permission.code);
    await this.redis.set(cacheKey, JSON.stringify(codes), 'EX', PERMISSIONS_CACHE_TTL_SEC);
    return codes;
  }

  async clearRoleCache(roleId: string): Promise<void> {
    await this.redis.del(this.roleCacheKey(roleId));
  }

  private roleCacheKey(roleId: string): string {
    return `perms:role:${roleId}`;
  }
}
