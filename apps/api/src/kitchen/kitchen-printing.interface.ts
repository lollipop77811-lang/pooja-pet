export const KOT_PRINT_GATEWAY = Symbol('KOT_PRINT_GATEWAY');

export interface KotPrintGateway {
  queueKotPrint(kotIds: string[], tenantId: string): Promise<void>;
}

export class NoopKotPrintGateway implements KotPrintGateway {
  async queueKotPrint(): Promise<void> {
    // Implemented in Stage 4 KOT printing task.
  }
}

export const KOT_EVENT_EMITTER = Symbol('KOT_EVENT_EMITTER');

export interface KotCreatedEvent {
  tenantId: string;
  outletId: string;
  orderId: string;
  kotIds: string[];
  stationIds?: string[];
  version?: number;
}

export interface KotUpdatedEvent {
  tenantId: string;
  outletId: string;
  orderId: string;
  kotId: string;
  stationId?: string;
  status: string;
  version?: number;
}

export interface KotEventEmitter {
  emitKotCreated(event: KotCreatedEvent): Promise<void>;
  emitKotUpdated(event: KotUpdatedEvent): Promise<void>;
  emitKotRecalled?(event: KotUpdatedEvent): Promise<void>;
}

export class NoopKotEventEmitter implements KotEventEmitter {
  async emitKotCreated(): Promise<void> {
    // Implemented in Stage 4 WebSocket real-time events task.
  }

  async emitKotUpdated(): Promise<void> {
    // Implemented in Stage 4 WebSocket real-time events task.
  }

  async emitKotRecalled(): Promise<void> {
    // Implemented in Stage 4 WebSocket real-time events task.
  }
}
