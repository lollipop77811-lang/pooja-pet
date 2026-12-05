import { JwtService } from '@nestjs/jwt';
import {
  ConnectedSocket,
  MessageBody,
  type OnGatewayConnection,
  type OnGatewayDisconnect,
  type OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
} from '@nestjs/websockets';
import type { Server, Socket } from 'socket.io';
import type { JwtPayload } from '../auth/auth.service.js';
import { PermissionsCacheService } from '../auth/permissions-cache.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RealtimeService } from './realtime.service.js';
import {
  type JoinRoomsRequest,
  type JoinRoomsResponse,
  outletRoom,
  stationRoom,
} from './realtime.types.js';

type VerifiedTenantJwt = JwtPayload & {
  aud?: string | string[];
  tokenType?: string;
  exp?: number;
};

interface SocketUserContext {
  userId: string;
  tenantId: string;
  role: string;
  permissions: string[];
  exp: number;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

@WebSocketGateway({ namespace: '/' })
export class RealtimeGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect
{
  private readonly expiryTimers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(
    private readonly jwtService: JwtService,
    private readonly prisma: PrismaService,
    private readonly permissionsCache: PermissionsCacheService,
    private readonly realtimeService: RealtimeService,
  ) {}

  afterInit(server: Server): void {
    this.realtimeService.bindServer(server);

    server.use((socket, next) => {
      void this.authenticateSocket(socket)
        .then((user) => {
          (socket.data as { user?: SocketUserContext }).user = user;
          next();
        })
        .catch((err: unknown) => {
          const message = err instanceof Error ? err.message : 'Unauthorized';
          next(new Error(message));
        });
    });
  }

  handleConnection(client: Socket): void {
    const user = (client.data as { user?: SocketUserContext }).user;
    if (!user) {
      client.disconnect(true);
      return;
    }

    const msRemaining = user.exp * 1000 - Date.now();
    if (msRemaining <= 0) {
      client.emit('auth.expired', { reason: 'Access token expired' });
      client.disconnect(true);
      return;
    }

    const delay = Math.min(msRemaining, 2_147_483_647);
    const timer = setTimeout(() => {
      this.expiryTimers.delete(client.id);
      client.emit('auth.expired', { reason: 'Access token expired' });
      client.disconnect(true);
    }, delay);
    timer.unref?.();
    this.expiryTimers.set(client.id, timer);
  }

  handleDisconnect(client: Socket): void {
    const timer = this.expiryTimers.get(client.id);
    if (timer) {
      clearTimeout(timer);
      this.expiryTimers.delete(client.id);
    }
  }

  @SubscribeMessage('join')
  async handleJoin(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: JoinRoomsRequest | undefined,
  ): Promise<JoinRoomsResponse> {
    const user = (client.data as { user?: SocketUserContext }).user;
    if (!user) {
      return { ok: false, error: 'Unauthorized' };
    }

    const requestedRooms = this.collectRequestedRooms(body);
    if (requestedRooms.length === 0) {
      return { ok: false, error: 'No valid rooms specified' };
    }

    try {
      await this.authorizeRooms(user, requestedRooms);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Forbidden';
      return { ok: false, error: message };
    }

    await client.join(requestedRooms);
    return { ok: true, joined: requestedRooms };
  }

  @SubscribeMessage('leave')
  async handleLeave(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: JoinRoomsRequest | undefined,
  ): Promise<{ ok: boolean; left: string[] }> {
    const requestedRooms = this.collectRequestedRooms(body);
    for (const room of requestedRooms) {
      await client.leave(room);
    }
    return { ok: true, left: requestedRooms };
  }

  private collectRequestedRooms(body?: JoinRoomsRequest): string[] {
    if (!body || typeof body !== 'object') {
      return [];
    }
    const rooms = new Set<string>();
    if (typeof body.outletId === 'string' && body.outletId.length > 0) {
      rooms.add(outletRoom(body.outletId));
    }
    if (typeof body.stationId === 'string' && body.stationId.length > 0) {
      rooms.add(stationRoom(body.stationId));
    }
    if (Array.isArray(body.rooms)) {
      for (const room of body.rooms) {
        if (typeof room === 'string' && room.length > 0) {
          rooms.add(room);
        }
      }
    }
    return Array.from(rooms);
  }

  private async authorizeRooms(user: SocketUserContext, rooms: string[]): Promise<void> {
    await this.prisma.withTenant(user.tenantId, async (tx) => {
      const canAccessAllOutlets =
        user.role === 'Owner' || user.permissions.includes('outlet.manage');

      const assertOutlet = async (outletId: string): Promise<void> => {
        if (!UUID_REGEX.test(outletId)) {
          throw new Error(`Invalid outlet room id: ${outletId}`);
        }
        const outlet = await tx.outlet.findFirst({
          where: { id: outletId, tenantId: user.tenantId, archivedAt: null },
          select: { id: true },
        });
        if (!outlet) {
          throw new Error(`Forbidden: outlet ${outletId} not accessible`);
        }
        if (!canAccessAllOutlets) {
          const assignment = await tx.userOutlet.findUnique({
            where: {
              userId_outletId: {
                userId: user.userId,
                outletId,
              },
            },
            select: { id: true },
          });
          if (!assignment) {
            throw new Error(`Forbidden: not assigned to outlet ${outletId}`);
          }
        }
      };

      for (const room of rooms) {
        if (room.startsWith('outlet:')) {
          await assertOutlet(room.slice('outlet:'.length));
        } else if (room.startsWith('station:')) {
          const stationId = room.slice('station:'.length);
          if (!UUID_REGEX.test(stationId)) {
            throw new Error(`Invalid station room id: ${stationId}`);
          }
          const station = await tx.kitchenStation.findFirst({
            where: { id: stationId, tenantId: user.tenantId, archivedAt: null },
            select: { id: true, outletId: true },
          });
          if (!station) {
            throw new Error(`Forbidden: station ${stationId} not accessible`);
          }
          await assertOutlet(station.outletId);
        } else {
          throw new Error(`Invalid room name: ${room}`);
        }
      }
    });
  }

  private async authenticateSocket(socket: Socket): Promise<SocketUserContext> {
    const token = this.extractToken(socket);
    if (!token) {
      throw new Error('Unauthorized: Missing access token');
    }

    let payload: VerifiedTenantJwt;
    try {
      payload = await this.jwtService.verifyAsync<VerifiedTenantJwt>(token, {
        secret: process.env.JWT_SECRET,
      });
    } catch {
      throw new Error('Unauthorized: Invalid or expired access token');
    }

    const hasAdminAudience =
      payload.aud === 'super-admin' ||
      (Array.isArray(payload.aud) && payload.aud.includes('super-admin'));
    if (
      payload.tokenType === 'super_admin' ||
      hasAdminAudience ||
      !payload.userId ||
      !payload.tenantId ||
      typeof payload.exp !== 'number'
    ) {
      throw new Error('Unauthorized: Invalid token payload');
    }

    if (payload.exp * 1000 <= Date.now()) {
      throw new Error('Unauthorized: Access token expired');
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
      throw new Error('Unauthorized: User account is inactive or not found');
    }

    const permissions = await this.permissionsCache.getRolePermissions(
      userRecord.tenantId,
      userRecord.role.id,
    );

    return {
      userId: userRecord.id,
      tenantId: userRecord.tenantId,
      role: userRecord.role.name,
      permissions,
      exp: payload.exp,
    };
  }

  private extractToken(socket: Socket): string | null {
    const authToken = (socket.handshake.auth as { token?: unknown } | undefined)?.token;
    if (typeof authToken === 'string' && authToken.trim().length > 0) {
      return this.stripBearer(authToken);
    }

    const authHeader = socket.handshake.headers?.authorization;
    if (typeof authHeader === 'string' && authHeader.trim().length > 0) {
      return this.stripBearer(authHeader);
    }

    const queryToken = socket.handshake.query?.token;
    if (typeof queryToken === 'string' && queryToken.trim().length > 0) {
      return this.stripBearer(queryToken);
    }

    return null;
  }

  private stripBearer(raw: string): string {
    const trimmed = raw.trim();
    return trimmed.startsWith('Bearer ') ? trimmed.slice('Bearer '.length).trim() : trimmed;
  }
}
