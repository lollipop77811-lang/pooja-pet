import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ALLOWED_BRIDGE_METHODS,
  createSafePosBridge,
} from './bridge-guard';
import {
  dispatchEscPosPrint,
  getPrintersRegistryPath,
  loadRegisteredPrinters,
  saveRegisteredPrinters,
} from './printer-dispatch';

describe('pos-desktop safe bridge, virtual printer, and crash persistence', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('exposes only printEscPos, listPrinters, and getAppInfo and refuses anything else', async () => {
    const bridge = createSafePosBridge({
      printEscPos: async () => ({ ok: true }),
      listPrinters: async () => [],
      getAppInfo: async () => ({
        platform: 'win32',
        arch: 'x64',
        version: '0.1.0',
        electronVersion: '35.1.5',
        posUrl: 'https://pos.poojapos.in',
        isPackaged: false,
      }),
    });

    expect(Object.keys(bridge).sort()).toEqual([...ALLOWED_BRIDGE_METHODS].sort());
    expect(await bridge.listPrinters()).toEqual([]);
    expect((await bridge.getAppInfo()).arch).toBe('x64');
    expect(await bridge.printEscPos('p1', new Uint8Array([0x1b, 0x40]))).toEqual({ ok: true });

    // Refuses any property outside the 3 allowlisted methods
    expect(() => (bridge as unknown as Record<string, unknown>).require).toThrow(
      /Access denied/i,
    );
    expect(() => (bridge as unknown as Record<string, unknown>).exec).toThrow(
      /Access denied/i,
    );
    expect(() => (bridge as unknown as Record<string, unknown>).ipcRenderer).toThrow(
      /Access denied/i,
    );

    // Refuses mutation
    expect(() => {
      (bridge as unknown as Record<string, unknown>).printEscPos = () => {};
    }).toThrow(/Modification denied/i);

    // Refuses invalid arguments
    await expect(bridge.printEscPos('', new Uint8Array([1]))).rejects.toThrow(
      /non-empty string/i,
    );
  });

  it('prints ESC/POS bytes to a virtual TCP 9100 printer with no network/server and persists registry across restart', async () => {
    const userDataDir = mkdtempSync(join(tmpdir(), 'pos-desktop-test-'));
    tempDirs.push(userDataDir);
    const registryPath = getPrintersRegistryPath(userDataDir);

    const receivedChunks: Buffer[] = [];
    let resolveReceived!: () => void;
    const receivedDone = new Promise<void>((resolve) => {
      resolveReceived = resolve;
    });
    const server = createServer((socket) => {
      socket.on('data', (chunk) => receivedChunks.push(chunk));
      socket.on('end', () => resolveReceived());
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    if (!addr || typeof addr === 'string') {
      throw new Error('Failed to bind virtual printer socket');
    }

    try {
      // Simulate saving printer configuration before a crash/restart
      saveRegisteredPrinters(registryPath, [
        {
          id: 'virtual-lan-1',
          name: 'Virtual Counter Printer',
          connection: 'LAN',
          host: '127.0.0.1',
          port: addr.port,
          paperWidth: 80,
        },
      ]);

      // Simulate "reopen" reading persisted registry
      const reloaded = loadRegisteredPrinters(registryPath);
      expect(reloaded).toHaveLength(1);
      expect(reloaded[0]!.id).toBe('virtual-lan-1');

      const escPosBytes = Buffer.from('\x1b@TEST RECEIPT\n\x1dV\x00', 'ascii');
      const result = await dispatchEscPosPrint({
        printerId: 'virtual-lan-1',
        bytes: escPosBytes,
        registryPath,
      });

      expect(result).toEqual({ ok: true });
      await receivedDone;
      const combined = Buffer.concat(receivedChunks);
      expect(combined.toString('ascii')).toContain('TEST RECEIPT');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
