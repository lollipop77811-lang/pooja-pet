import type { INestApplicationContext } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import { Redis } from 'ioredis';
import type { Server, ServerOptions } from 'socket.io';
import { REALTIME_HEARTBEAT_CONFIG } from './realtime.types.js';

export class RedisIoAdapter extends IoAdapter {
  private adapterConstructor: ReturnType<typeof createAdapter> | null = null;
  private pubClient: Redis | null = null;
  private subClient: Redis | null = null;

  constructor(app: INestApplicationContext) {
    super(app);
  }

  async connectToRedis(redisUrl = process.env.REDIS_URL || 'redis://localhost:6379'): Promise<void> {
    if (this.pubClient || this.subClient) {
      return;
    }

    const pubClient = new Redis(redisUrl, {
      lazyConnect: true,
      maxRetriesPerRequest: 3,
    });
    const subClient = pubClient.duplicate({
      lazyConnect: true,
      maxRetriesPerRequest: 3,
    });

    pubClient.on('error', () => {
      // Handled by connection lifecycle / retries.
    });
    subClient.on('error', () => {
      // Handled by connection lifecycle / retries.
    });

    await Promise.all([pubClient.connect(), subClient.connect()]);

    this.pubClient = pubClient;
    this.subClient = subClient;
    this.adapterConstructor = createAdapter(pubClient, subClient);
  }

  override createIOServer(port: number, options?: ServerOptions): Server {
    const serverOptions: Partial<ServerOptions> = {
      ...options,
      pingInterval: options?.pingInterval ?? REALTIME_HEARTBEAT_CONFIG.pingIntervalMs,
      pingTimeout: options?.pingTimeout ?? REALTIME_HEARTBEAT_CONFIG.pingTimeoutMs,
      cors: options?.cors ?? {
        origin: true,
        credentials: true,
      },
    };

    const server = super.createIOServer(port, serverOptions as ServerOptions) as Server;
    if (this.adapterConstructor) {
      server.adapter(this.adapterConstructor);
    }
    return server;
  }

  async close(): Promise<void> {
    const clients = [this.pubClient, this.subClient].filter(
      (c): c is Redis => c !== null,
    );
    this.pubClient = null;
    this.subClient = null;
    this.adapterConstructor = null;

    await Promise.all(
      clients.map(async (client) => {
        if (
          client.status === 'ready' ||
          client.status === 'connect' ||
          client.status === 'connecting'
        ) {
          await client.quit();
        } else {
          client.disconnect();
        }
      }),
    );
  }
}
