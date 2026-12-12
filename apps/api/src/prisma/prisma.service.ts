import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';

/**
 * Application Prisma client using DATABASE_URL (role: 'app_user').
 * Connects as the non-owner role with NOBYPASSRLS and NOSUPERUSER.
 * All tenant-scoped queries must use withTenant().
 */
export function buildDatabaseUrlWithPool(
  rawUrl = process.env.DATABASE_URL,
  connectionLimit = process.env.PRISMA_CONNECTION_LIMIT,
  poolTimeout = process.env.PRISMA_POOL_TIMEOUT,
): string | undefined {
  if (!rawUrl) {
    return rawUrl;
  }
  try {
    const parsed = new URL(rawUrl);
    if (connectionLimit && !parsed.searchParams.has('connection_limit')) {
      parsed.searchParams.set('connection_limit', connectionLimit);
    }
    if (poolTimeout && !parsed.searchParams.has('pool_timeout')) {
      parsed.searchParams.set('pool_timeout', poolTimeout);
    }
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor() {
    super({
      datasources: {
        db: {
          url: buildDatabaseUrlWithPool(),
        },
      },
    });
  }

  async onModuleInit() {
    await this.$connect();
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }

  /**
   * Helper that executes tenant-scoped operations inside an interactive transaction.
   * Runs SELECT set_config('app.tenant_id', tenantId, true) locally for the transaction,
   * then runs fn with the transaction client.
   *
   * @param tenantId The UUID of the current tenant
   * @param fn Callback receiving the transaction client
   */
  async withTenant<T>(
    tenantId: string,
    fn: (tx: Prisma.TransactionClient) => Promise<T>,
    options?: { maxWait?: number; timeout?: number },
  ): Promise<T> {
    return withTenant(this, tenantId, fn, options);
  }
}

/**
 * Helper withTenant(prisma, tenantId, fn) opens a Prisma interactive transaction,
 * runs SELECT set_config('app.tenant_id', tenantId, true) first,
 * then runs fn with the transaction client.
 *
 * Setting is_local to true ensures 'app.tenant_id' is scoped strictly to this transaction
 * and automatically cleaned up upon commit or rollback, preventing connection pool leakage.
 */
export async function withTenant<T>(
  prisma: PrismaClient,
  tenantId: string,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
  options?: { maxWait?: number; timeout?: number },
): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
    return fn(tx);
  }, options);
}
