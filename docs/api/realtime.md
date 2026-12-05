# Realtime WebSocket API (`socket.io`)

The API exposes a Socket.IO gateway on the root namespace (`/`) backed by `@socket.io/redis-adapter` (`ioredis` pub/sub) so events fan out across multiple API instances.

## Authentication & Token Expiry

- Clients must provide a valid tenant access JWT during the Socket.IO handshake via:
  - `auth: { token: "<accessToken>" }` (recommended), or
  - `Authorization: Bearer <accessToken>` header, or
  - `?token=<accessToken>` query parameter.
- Invalid, missing, `super_admin`, or expired tokens are rejected during the handshake (`connect_error`).
- Active connections are automatically disconnected (`auth.expired` event followed by server disconnect) when the access token's `exp` timestamp is reached. Clients should refresh their access token via `POST /auth/refresh` before reconnecting.

## Rooms

Clients join rooms explicitly using the `join` event (and may leave with `leave`):

- `outlet:<outletId>` — receives all outlet events (`kot.*`, `order.*`, `print.failed`).
- `station:<stationId>` — receives station-scoped KOT events (`kot.created`, `kot.updated`, `kot.recalled`).

Request payload:

```json
{ "outletId": "<uuid>" }
```

or

```json
{ "rooms": ["outlet:<uuid>", "station:<uuid>"] }
```

Access rules:
- A client may only join rooms for outlets within its own tenant that the user is assigned to (or any outlet in its tenant if the user holds `Owner` role or `outlet.manage`).
- Attempting to join another tenant's outlet/station or an unassigned outlet returns `{ ok: false, error: "Forbidden: ..." }` and does not join the room.

## Events & Payloads

All events are emitted **only after** the database transaction commits. Payloads are intentionally small (IDs, status, version, and sequence number); clients fetch full details over REST when needed.

Every event carries:
- `seq`: monotonically increasing per-outlet sequence number (`number`) allocated via Redis (`INCR realtime:seq:<outletId>`).
- `outletId`: outlet UUID (`string`).
- `emittedAt`: UTC ISO-8601 timestamp (`string`).

| Event | Rooms | Payload fields |
| --- | --- | --- |
| `kot.created` | `outlet:<outletId>`, `station:<stationId>` | `seq`, `outletId`, `orderId`, `kotIds`, `stationIds?`, `version?`, `emittedAt` |
| `kot.updated` | `outlet:<outletId>`, `station:<stationId>` | `seq`, `outletId`, `orderId`, `kotId`, `stationId?`, `status`, `version?`, `emittedAt` |
| `kot.recalled` | `outlet:<outletId>`, `station:<stationId>` | `seq`, `outletId`, `orderId`, `kotId`, `stationId?`, `status`, `version?`, `emittedAt` |
| `order.updated` | `outlet:<outletId>` | `seq`, `outletId`, `orderId`, `status`, `version`, `emittedAt` |
| `order.ready` | `outlet:<outletId>` | `seq`, `outletId`, `orderId`, `status`, `version`, `readyAt`, `emittedAt` |
| `print.failed` | `outlet:<outletId>` | `seq`, `outletId`, `printerId`, `jobId`, `kind`, `kotId?`, `error?`, `emittedAt` |

## Heartbeat & Automatic Reconnect

Server Socket.IO heartbeat settings (`RedisIoAdapter`):
- `pingInterval`: `25000` ms (25 seconds)
- `pingTimeout`: `20000` ms (20 seconds)

Recommended `socket.io-client` settings for POS and Kitchen Display (KDS):

```ts
import { io } from 'socket.io-client';

const socket = io(API_BASE_URL, {
  transports: ['websocket'],
  auth: (cb) => cb({ token: getFreshAccessToken() }),
  reconnection: true,
  reconnectionAttempts: Infinity,
  reconnectionDelay: 1000,
  reconnectionDelayMax: 10000,
  randomizationFactor: 0.5,
  timeout: 10000,
});
```

## Resync Rule (Project Rule 34)

> The kitchen screen and POS must recover from a lost connection by re-fetching active KOTs; real-time events are a speed-up, never the only source of truth.

Clients must track the latest `(seq, emittedAt)` received per `outletId`:
1. **On initial connect** and **on every `connect` after reconnect**: re-join the required `outlet:<outletId>` / `station:<stationId>` rooms and fetch active KOTs via `GET /kots?outletId=<outletId>` (optionally passing `&since=<lastEmittedAt>` when only incremental updates are needed, or omitting `since` for a full active-KOT snapshot).
2. **On sequence gap detection**: if an incoming event has `event.seq > lastSeq + 1`, missed events occurred while disconnected or in-flight. Immediately trigger `GET /kots?outletId=<outletId>&since=<lastEmittedAt>` (or a full `GET /kots?outletId=<outletId>`) to reconcile state and update `lastSeq` / `lastEmittedAt`.
