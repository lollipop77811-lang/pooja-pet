import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  listWindowsPrinters,
  sendToLanPrinter,
  sendToWindowsRawPrinter,
} from '@restaurant-saas/print-core';
import type { DesktopPrinterDescriptor } from './bridge-guard';

export interface PrinterDispatchDeps {
  sendLan: (host: string, port: number, rawBytes: Buffer, timeoutMs?: number) => Promise<void>;
  sendUsbRaw: (printerName: string, rawBytes: Buffer) => Promise<void>;
  listUsbPrinters: () => Promise<Array<{ name: string; driverName: string; portName: string; isDefault: boolean }>>;
}

const defaultDeps: PrinterDispatchDeps = {
  sendLan: sendToLanPrinter,
  sendUsbRaw: sendToWindowsRawPrinter,
  listUsbPrinters: listWindowsPrinters,
};

export function loadRegisteredPrinters(registryPath: string): DesktopPrinterDescriptor[] {
  if (!existsSync(registryPath)) {
    return [];
  }
  try {
    const raw = readFileSync(registryPath, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as DesktopPrinterDescriptor[]) : [];
  } catch {
    return [];
  }
}

export function saveRegisteredPrinters(
  registryPath: string,
  printers: DesktopPrinterDescriptor[],
): void {
  mkdirSync(dirname(registryPath), { recursive: true });
  writeFileSync(registryPath, JSON.stringify(printers, null, 2), 'utf8');
}

export function parsePrinterTarget(
  printerId: string,
  registered: DesktopPrinterDescriptor[],
): DesktopPrinterDescriptor {
  const found = registered.find((p) => p.id === printerId);
  if (found) return found;

  // Support direct descriptor encoding: "lan:192.168.1.50:9100" or "usb:POS80"
  if (printerId.startsWith('lan:')) {
    const [, host, portStr] = printerId.split(':');
    if (host) {
      return {
        id: printerId,
        name: `LAN ${host}`,
        connection: 'LAN',
        host,
        port: Number(portStr) || 9100,
      };
    }
  }
  if (printerId.startsWith('usb:')) {
    const windowsName = printerId.slice(4);
    if (windowsName) {
      return {
        id: printerId,
        name: windowsName,
        connection: 'AGENT_USB',
        windowsPrinterName: windowsName,
      };
    }
  }

  throw new Error(`Printer "${printerId}" is not registered on this terminal`);
}

export async function dispatchEscPosPrint(
  params: {
    printerId: string;
    bytes: Uint8Array | number[];
    registryPath: string;
  },
  deps: PrinterDispatchDeps = defaultDeps,
): Promise<{ ok: true }> {
  const registered = loadRegisteredPrinters(params.registryPath);
  const printer = parsePrinterTarget(params.printerId, registered);
  const rawBuffer = Buffer.from(params.bytes);

  if (printer.connection === 'LAN') {
    if (!printer.host) {
      throw new Error(`LAN printer "${printer.name}" has no host IP configured`);
    }
    await deps.sendLan(printer.host, printer.port ?? 9100, rawBuffer, 5_000);
    return { ok: true };
  }

  if (printer.connection === 'AGENT_USB') {
    const queueName = printer.windowsPrinterName || printer.name;
    await deps.sendUsbRaw(queueName, rawBuffer);
    return { ok: true };
  }

  throw new Error(`Unsupported desktop printer connection: ${String(printer.connection)}`);
}

export async function listDesktopPrinters(
  registryPath: string,
  deps: PrinterDispatchDeps = defaultDeps,
): Promise<DesktopPrinterDescriptor[]> {
  const registered = loadRegisteredPrinters(registryPath);
  const winPrinters = await deps.listUsbPrinters();
  const seen = new Set(registered.map((p) => p.id));

  const combined = [...registered];
  for (const wp of winPrinters) {
    const id = `usb:${wp.name}`;
    if (!seen.has(id)) {
      combined.push({
        id,
        name: wp.name,
        connection: 'AGENT_USB',
        windowsPrinterName: wp.name,
      });
    }
  }
  return combined;
}

export function getPrintersRegistryPath(userDataDir: string): string {
  return join(userDataDir, 'pos-printers.json');
}
