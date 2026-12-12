import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { PrismaMigrateService } from '../prisma/prisma-migrate.service.js';
import { RedisService } from '../redis/redis.service.js';

export interface HealthCheckResponse {
  status: 'ok' | 'degraded';
  timestamp: string;
  statusPage: {
    provider: string;
    url: string | null;
  };
  checks: {
    database: { status: 'up' | 'down'; latencyMs?: number; error?: string };
    redis: { status: 'up' | 'down'; latencyMs?: number; error?: string };
    queues: {
      status: 'up' | 'backed_up' | 'unknown';
      waitingJobs: number;
      failedJobs: number;
      outboxFailed: number;
    };
  };
}

@Injectable()
export class HealthService {
  constructor(
    private readonly ownerPrisma: PrismaMigrateService,
    private readonly redis: RedisService,
  ) {}

  async check(): Promise<HealthCheckResponse> {
    const now = new Date().toISOString();

    let dbStatus: HealthCheckResponse['checks']['database'] = { status: 'down' };
    try {
      const t0 = Date.now();
      await this.ownerPrisma.$queryRaw`SELECT 1`;
      dbStatus = { status: 'up', latencyMs: Date.now() - t0 };
    } catch (err) {
      dbStatus = {
        status: 'down',
        error: err instanceof Error ? err.message : 'Database unreachable',
      };
    }

    let redisStatus: HealthCheckResponse['checks']['redis'] = { status: 'down' };
    let waitingJobs = 0;
    let failedJobs = 0;
    try {
      const t0 = Date.now();
      const pong = await this.redis.ping();
      redisStatus = {
        status: pong === 'PONG' ? 'up' : 'down',
        latencyMs: Date.now() - t0,
      };
      const waitKeys = await this.redis.keys('bull:*:wait');
      for (const k of waitKeys) {
        waitingJobs += await this.redis.llen(k);
      }
      const failedKeys = await this.redis.keys('bull:*:failed');
      for (const k of failedKeys) {
        failedJobs += await this.redis.zcard(k);
      }
    } catch (err) {
      redisStatus = {
        status: 'down',
        error: err instanceof Error ? err.message : 'Redis unreachable',
      };
    }

    let outboxFailed = 0;
    if (dbStatus.status === 'up') {
      try {
        outboxFailed = await this.ownerPrisma.outboxEvent.count({
          where: { status: 'FAILED' },
        });
      } catch {
        outboxFailed = 0;
      }
    }

    const queueBacklogThreshold = Number(process.env.QUEUE_BACKLOG_ALERT_THRESHOLD ?? 100);
    const queuesStatus: HealthCheckResponse['checks']['queues'] = {
      status:
        redisStatus.status !== 'up'
          ? 'unknown'
          : waitingJobs > queueBacklogThreshold || failedJobs > 0 || outboxFailed > 0
            ? 'backed_up'
            : 'up',
      waitingJobs,
      failedJobs,
      outboxFailed,
    };

    const payload: HealthCheckResponse = {
      status:
        dbStatus.status === 'up' && redisStatus.status === 'up' ? 'ok' : 'degraded',
      timestamp: now,
      statusPage: {
        provider: process.env.STATUS_PAGE_PROVIDER || 'betterstack',
        url: process.env.STATUS_PAGE_URL || null,
      },
      checks: {
        database: dbStatus,
        redis: redisStatus,
        queues: queuesStatus,
      },
    };

    if (payload.status !== 'ok') {
      throw new ServiceUnavailableException(payload);
    }

    return payload;
  }
}
