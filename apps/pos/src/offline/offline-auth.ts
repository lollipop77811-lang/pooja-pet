import type { MeResponse, OutletSummary } from '@restaurant-saas/shared-types';
import { deleteSetting, getSetting, setSetting } from './offline-db.ts';

const OFFLINE_PIN_TTL_MS = 24 * 60 * 60 * 1000;
const OFFLINE_VERIFIERS_KEY = 'offline_pin_verifiers';
const PBKDF2_ITERATIONS = 100_000;

export interface OfflinePinVerifierRecord {
  username: string;
  outletCode: string;
  saltHex: string;
  hashHex: string;
  expiresAt: number;
  cachedAt: string;
  me: MeResponse;
  outlet: OutletSummary;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function derivePinHashHex(pin: string, saltHex: string): Promise<string> {
  const enc = new TextEncoder();
  const saltBytes = hexToBytes(saltHex);
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    enc.encode(pin),
    { name: 'PBKDF2' },
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBytes.buffer as ArrayBuffer,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    256,
  );
  return bytesToHex(new Uint8Array(bits));
}

function verifierKey(outletCode: string, username: string): string {
  return `${outletCode.trim().toUpperCase()}:${username.trim().toLowerCase()}`;
}

export async function saveOfflinePinVerifier(
  params: {
    outletCode: string;
    username: string;
    pin: string;
    me: MeResponse;
    outlet: OutletSummary;
    nowMs?: number;
  },
  idb?: IDBFactory,
): Promise<OfflinePinVerifierRecord> {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const saltHex = bytesToHex(salt);
  const hashHex = await derivePinHashHex(params.pin, saltHex);
  const nowMs = params.nowMs ?? Date.now();

  const record: OfflinePinVerifierRecord = {
    username: params.username.trim(),
    outletCode: params.outletCode.trim().toUpperCase(),
    saltHex,
    hashHex,
    expiresAt: nowMs + OFFLINE_PIN_TTL_MS,
    cachedAt: new Date(nowMs).toISOString(),
    me: params.me,
    outlet: params.outlet,
  };

  const existing =
    (await getSetting<Record<string, OfflinePinVerifierRecord>>(OFFLINE_VERIFIERS_KEY, idb)) ?? {};
  existing[verifierKey(params.outletCode, params.username)] = record;
  await setSetting(OFFLINE_VERIFIERS_KEY, existing, idb);
  return record;
}

export async function verifyOfflinePin(
  params: {
    outletCode: string;
    username: string;
    pin: string;
    nowMs?: number;
  },
  idb?: IDBFactory,
): Promise<
  | { ok: true; me: MeResponse; outlet: OutletSummary }
  | { ok: false; reason: 'NOT_CACHED' | 'EXPIRED' | 'INVALID_PIN'; message: string }
> {
  const existing =
    (await getSetting<Record<string, OfflinePinVerifierRecord>>(OFFLINE_VERIFIERS_KEY, idb)) ?? {};
  const key = verifierKey(params.outletCode, params.username);
  const record = existing[key];
  if (!record) {
    return {
      ok: false,
      reason: 'NOT_CACHED',
      message:
        'Needs internet: user has not logged in online on this device in the last 24 hours.',
    };
  }
  const nowMs = params.nowMs ?? Date.now();
  if (nowMs > record.expiresAt) {
    return {
      ok: false,
      reason: 'EXPIRED',
      message: 'Offline PIN session expired (24h limit). Needs internet to log in.',
    };
  }
  const computed = await derivePinHashHex(params.pin, record.saltHex);
  if (!constantTimeEqual(computed, record.hashHex)) {
    return {
      ok: false,
      reason: 'INVALID_PIN',
      message: 'Invalid PIN.',
    };
  }
  return { ok: true, me: record.me, outlet: record.outlet };
}

export async function clearAllOfflinePinVerifiers(idb?: IDBFactory): Promise<void> {
  await deleteSetting(OFFLINE_VERIFIERS_KEY, idb);
}
