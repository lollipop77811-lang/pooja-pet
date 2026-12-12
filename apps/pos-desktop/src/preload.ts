import { contextBridge, ipcRenderer } from 'electron';
import {
  createSafePosBridge,
  type DesktopAppInfo,
  type DesktopPrinterDescriptor,
} from './bridge-guard';

const bridge = createSafePosBridge({
  printEscPos: (printerId: string, bytes: Uint8Array | number[]) =>
    ipcRenderer.invoke('pos-desktop:print-escpos', {
      printerId,
      bytes: Array.from(bytes),
    }) as Promise<{ ok: true }>,
  listPrinters: () =>
    ipcRenderer.invoke('pos-desktop:list-printers') as Promise<DesktopPrinterDescriptor[]>,
  getAppInfo: () =>
    ipcRenderer.invoke('pos-desktop:get-app-info') as Promise<DesktopAppInfo>,
});

contextBridge.exposeInMainWorld('posDesktop', bridge);
