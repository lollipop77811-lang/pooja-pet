export interface DesktopPrinterDescriptor {
  id: string;
  name: string;
  connection: 'LAN' | 'AGENT_USB';
  host?: string | null;
  port?: number;
  windowsPrinterName?: string | null;
  paperWidth?: number;
}

export interface DesktopAppInfo {
  platform: string;
  arch: string;
  version: string;
  electronVersion: string;
  posUrl: string;
  isPackaged: boolean;
}

export interface SafePosBridge {
  printEscPos: (printerId: string, bytes: Uint8Array | number[]) => Promise<{ ok: true }>;
  listPrinters: () => Promise<DesktopPrinterDescriptor[]>;
  getAppInfo: () => Promise<DesktopAppInfo>;
}

export const ALLOWED_BRIDGE_METHODS = [
  'printEscPos',
  'listPrinters',
  'getAppInfo',
] as const;

export function createSafePosBridge(handlers: SafePosBridge): SafePosBridge {
  const api: SafePosBridge = {
    printEscPos: async (printerId: string, bytes: Uint8Array | number[]) => {
      if (typeof printerId !== 'string' || printerId.trim().length === 0) {
        throw new Error('printerId must be a non-empty string');
      }
      if (!(bytes instanceof Uint8Array) && !Array.isArray(bytes)) {
        throw new Error('bytes must be a Uint8Array or number[]');
      }
      return handlers.printEscPos(printerId.trim(), bytes);
    },
    listPrinters: async () => handlers.listPrinters(),
    getAppInfo: async () => handlers.getAppInfo(),
  };

  Object.freeze(api);

  return new Proxy(api, {
    get(target, prop, receiver) {
      if (typeof prop === 'symbol') {
        return Reflect.get(target, prop, receiver);
      }
      if (!ALLOWED_BRIDGE_METHODS.includes(prop as (typeof ALLOWED_BRIDGE_METHODS)[number])) {
        throw new Error(`Access denied: "${String(prop)}" is not exposed by posDesktop bridge`);
      }
      return Reflect.get(target, prop, receiver);
    },
    set(_target, prop) {
      throw new Error(`Modification denied on posDesktop bridge property "${String(prop)}"`);
    },
    defineProperty() {
      throw new Error('defineProperty denied on posDesktop bridge');
    },
  });
}
