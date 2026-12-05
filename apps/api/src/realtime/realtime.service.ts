import { Injectable } from '@nestjs/common';
import type { Server } from 'socket.io';
import type {
  KotCreatedEvent,
  KotEventEmitter,
  KotUpdatedEvent,
} from '../kitchen/kitchen-printing.interface.js';
import { RedisService } from '../redis/redis.service.js';
import {
  type KotCreatedPayload,
  type KotRecalledPayload,
  type KotUpdatedPayload,
  type OrderReadyPayload,
  type OrderUpdatedPayload,
  type PrintFailedPayload,
  REALTIME_EVENTS,
  outletRoom,
  stationRoom,
} from './realtime.types.js';

@Injectable()
export class RealtimeService implements KotEventEmitter {
  private server: Server | null = null;

  constructor(private readonly redis: RedisService) {}

  bindServer(server: Server): void {
    this.server = server;
  }

  async nextSequence(outletId: string): Promise<number> {
    return this.redis.incr(`realtime:seq:${outletId}`);
  }

  private emitToRooms(rooms: string[], eventName: string, payload: unknown): void {
    if (!this.server || rooms.length === 0) {
      return;
    }
    this.server.to(rooms).emit(eventName, payload);
  }

  async emitKotCreated(event: KotCreatedEvent): Promise<void> {
    const seq = await this.nextSequence(event.outletId);
    const payload: KotCreatedPayload = {
      seq,
      outletId: event.outletId,
      orderId: event.orderId,
      kotIds: event.kotIds,
      ...(event.stationIds ? { stationIds: event.stationIds } : {}),
      ...(event.version !== undefined ? { version: event.version } : {}),
      emittedAt: new Date().toISOString(),
    };

    const rooms = [
      outletRoom(event.outletId),
      ...(event.stationIds ?? []).map((id) => stationRoom(id)),
    ];
    this.emitToRooms(rooms, REALTIME_EVENTS.KOT_CREATED, payload);
  }

  async emitKotUpdated(event: KotUpdatedEvent): Promise<void> {
    const seq = await this.nextSequence(event.outletId);
    const payload: KotUpdatedPayload = {
      seq,
      outletId: event.outletId,
      orderId: event.orderId,
      kotId: event.kotId,
      ...(event.stationId ? { stationId: event.stationId } : {}),
      status: event.status,
      ...(event.version !== undefined ? { version: event.version } : {}),
      emittedAt: new Date().toISOString(),
    };

    const rooms = [
      outletRoom(event.outletId),
      ...(event.stationId ? [stationRoom(event.stationId)] : []),
    ];
    this.emitToRooms(rooms, REALTIME_EVENTS.KOT_UPDATED, payload);
  }

  async emitKotRecalled(event: KotUpdatedEvent): Promise<void> {
    const seq = await this.nextSequence(event.outletId);
    const payload: KotRecalledPayload = {
      seq,
      outletId: event.outletId,
      orderId: event.orderId,
      kotId: event.kotId,
      ...(event.stationId ? { stationId: event.stationId } : {}),
      status: event.status,
      ...(event.version !== undefined ? { version: event.version } : {}),
      emittedAt: new Date().toISOString(),
    };

    const rooms = [
      outletRoom(event.outletId),
      ...(event.stationId ? [stationRoom(event.stationId)] : []),
    ];
    this.emitToRooms(rooms, REALTIME_EVENTS.KOT_RECALLED, payload);
  }

  async emitOrderUpdated(event: {
    outletId: string;
    orderId: string;
    status: string;
    version: number;
  }): Promise<void> {
    const seq = await this.nextSequence(event.outletId);
    const payload: OrderUpdatedPayload = {
      seq,
      outletId: event.outletId,
      orderId: event.orderId,
      status: event.status,
      version: event.version,
      emittedAt: new Date().toISOString(),
    };

    this.emitToRooms([outletRoom(event.outletId)], REALTIME_EVENTS.ORDER_UPDATED, payload);
  }

  async emitOrderReady(event: {
    outletId: string;
    orderId: string;
    status: string;
    version: number;
    readyAt: Date;
  }): Promise<void> {
    const seq = await this.nextSequence(event.outletId);
    const payload: OrderReadyPayload = {
      seq,
      outletId: event.outletId,
      orderId: event.orderId,
      status: event.status,
      version: event.version,
      readyAt: event.readyAt.toISOString(),
      emittedAt: new Date().toISOString(),
    };

    this.emitToRooms([outletRoom(event.outletId)], REALTIME_EVENTS.ORDER_READY, payload);
  }

  async emitPrintFailed(event: {
    outletId: string;
    printerId: string;
    jobId: string;
    kind: string;
    kotId?: string;
    error?: string | null;
  }): Promise<void> {
    const seq = await this.nextSequence(event.outletId);
    const payload: PrintFailedPayload = {
      seq,
      outletId: event.outletId,
      printerId: event.printerId,
      jobId: event.jobId,
      kind: event.kind,
      ...(event.kotId ? { kotId: event.kotId } : {}),
      ...(event.error !== undefined ? { error: event.error } : {}),
      emittedAt: new Date().toISOString(),
    };

    this.emitToRooms([outletRoom(event.outletId)], REALTIME_EVENTS.PRINT_FAILED, payload);
  }
}
