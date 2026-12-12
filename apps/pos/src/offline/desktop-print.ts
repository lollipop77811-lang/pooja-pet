import {
  buildKotDocument,
  buildReceiptDocument,
  type ReceiptInvoiceInput,
  type ReceiptKotInput,
  type ReceiptPaperWidthEscPos,
  toEscPos,
  toHtml,
} from '@restaurant-saas/receipt';
import type {
  KitchenStationSummary,
  OrderItemSummary,
  OutletSummary,
  PosMenuResponse,
  PosOrderSummary,
} from '@restaurant-saas/shared-types';
import { getSetting, setSetting } from './offline-db.ts';

export type PrintingMode = 'DESKTOP_APP' | 'CLOUD' | 'BROWSER';

const PRINTING_MODE_STORAGE_KEY = 'pooja_pos_printing_mode';
const PAPER_WIDTH_STORAGE_KEY = 'pooja_pos_paper_width';

export interface PosDesktopPrinterInfo {
  id: string;
  name: string;
  connection: 'LAN' | 'AGENT_USB';
  host?: string | null;
  port?: number;
  windowsPrinterName?: string | null;
  paperWidth?: number;
}

export interface PosDesktopAppInfo {
  platform: string;
  arch: string;
  version: string;
  electronVersion: string;
  posUrl: string;
  isPackaged: boolean;
}

export interface PosDesktopBridge {
  printEscPos: (printerId: string, bytes: Uint8Array | number[]) => Promise<{ ok: true }>;
  listPrinters: () => Promise<PosDesktopPrinterInfo[]>;
  getAppInfo: () => Promise<PosDesktopAppInfo>;
}

declare global {
  interface Window {
    posDesktop?: PosDesktopBridge;
  }
}

export interface CachedOutletPrinter {
  id: string;
  name: string;
  role: 'BILLING' | 'KOT' | 'BOTH' | string;
  connection: 'LAN' | 'AGENT_USB' | 'BROWSER' | string;
  paperWidth: number;
  host?: string | null;
  port?: number | null;
}

export interface CachedStationRoute {
  categoryId: string | null;
  itemId: string | null;
  stationId: string;
}

export type CachedKitchenStation = KitchenStationSummary & {
  printers?: Array<{ printer: CachedOutletPrinter }>;
};

export interface CachedPrintingMetadata {
  printers: CachedOutletPrinter[];
  stations: CachedKitchenStation[];
  routes: CachedStationRoute[];
}

function metadataKey(outletId: string): string {
  return `printing_metadata:${outletId}`;
}

export async function saveCachedPrintingMetadata(
  outletId: string,
  data: CachedPrintingMetadata,
  idb?: IDBFactory,
): Promise<void> {
  await setSetting(metadataKey(outletId), data, idb);
}

export async function loadCachedPrintingMetadata(
  outletId: string,
  idb?: IDBFactory,
): Promise<CachedPrintingMetadata> {
  return (
    (await getSetting<CachedPrintingMetadata>(metadataKey(outletId), idb)) ?? {
      printers: [],
      stations: [],
      routes: [],
    }
  );
}

export function getDesktopBridge(): PosDesktopBridge | null {
  if (typeof window === 'undefined' || !window.posDesktop) {
    return null;
  }
  return window.posDesktop;
}

export function getPrintingMode(): PrintingMode {
  if (getDesktopBridge()) {
    return 'DESKTOP_APP';
  }
  if (typeof window !== 'undefined') {
    const saved = window.localStorage.getItem(PRINTING_MODE_STORAGE_KEY);
    if (saved === 'CLOUD' || saved === 'BROWSER') {
      return saved;
    }
  }
  return 'CLOUD';
}

export function setPrintingMode(mode: PrintingMode): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(PRINTING_MODE_STORAGE_KEY, mode);
}

export function getBrowserPaperWidth(): ReceiptPaperWidthEscPos {
  if (typeof window !== 'undefined') {
    const saved = Number(window.localStorage.getItem(PAPER_WIDTH_STORAGE_KEY));
    if (saved === 58) return 58;
  }
  return 80;
}

export function setBrowserPaperWidth(width: ReceiptPaperWidthEscPos): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(PAPER_WIDTH_STORAGE_KEY, String(width));
}

export function canPrintOffline(mode: PrintingMode): boolean {
  return mode === 'DESKTOP_APP' || mode === 'BROWSER';
}

export function wrapThermalPrintHtml(
  rawHtml: string,
  paperWidth: ReceiptPaperWidthEscPos = 80,
): string {
  const widthMm = paperWidth === 58 ? '58mm' : '80mm';
  const thermalCss = `<style>@page { size: ${widthMm} auto; margin: 2mm; } @media print { html, body { width: ${widthMm}; margin: 0; padding: 0; } }</style>`;
  if (rawHtml.includes('</head>')) {
    return rawHtml.replace('</head>', `${thermalCss}</head>`);
  }
  return `<!doctype html><html><head>${thermalCss}</head><body>${rawHtml}</body></html>`;
}

export function printThermalHtmlInBrowser(
  html: string,
  paperWidth: ReceiptPaperWidthEscPos = getBrowserPaperWidth(),
): void {
  if (typeof window === 'undefined') return;
  const styled = wrapThermalPrintHtml(html, paperWidth);
  const popup = window.open('', '_blank', 'width=420,height=700');
  if (popup) {
    popup.document.open();
    popup.document.write(styled);
    popup.document.close();
    popup.focus();
    popup.print();
    return;
  }
  // Fallback if popups are blocked: hidden iframe
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);
  const doc = iframe.contentWindow?.document;
  if (doc) {
    doc.open();
    doc.write(styled);
    doc.close();
    iframe.contentWindow?.focus();
    iframe.contentWindow?.print();
  }
  window.setTimeout(() => {
    iframe.remove();
  }, 5_000);
}

export function buildReceiptInputFromOrder(
  order: PosOrderSummary,
  outlet: OutletSummary,
): ReceiptInvoiceInput {
  const activeItems = order.items.filter((i) => i.status === 'ACTIVE');
  const totals = order.totals ?? {};

  return {
    invoiceNumber: order.invoice?.invoiceNumber ?? `ORD-${order.orderNumber}`,
    documentType: order.invoice?.documentType ?? 'TAX_INVOICE',
    status: order.invoice?.status ?? 'ISSUED',
    issuedAt: order.invoice?.issuedAt ?? new Date().toISOString(),
    sellerSnapshot: {
      legalName: outlet.name,
      outletName: outlet.name,
      address: outlet.address,
      gstin: outlet.gstin,
      gstScheme: 'REGULAR',
    },
    orderNumber: order.orderNumber,
    orderType: order.orderType,
    tableName: order.table?.name ?? null,
    customerName: order.customerName ?? null,
    customerPhone: order.customerPhone ?? null,
    items: activeItems.map((it) => {
      const addonsSum = (it.addons ?? []).reduce((s, a) => s + a.pricePaise, 0);
      return {
        itemName: it.itemName,
        variantName: it.variantName,
        addons: (it.addons ?? []).map((a) => ({ name: a.name, pricePaise: a.pricePaise })),
        qty: it.qty,
        unitPricePaise: it.unitPricePaise,
        lineTotalPaise: (it.unitPricePaise + addonsSum) * it.qty,
      };
    }),
    totals: {
      grossPaise: totals.grossPaise ?? 0,
      discountPaise: totals.discountPaise ?? 0,
      taxablePaise: totals.taxablePaise ?? 0,
      cgstPaise: totals.cgstPaise ?? 0,
      sgstPaise: totals.sgstPaise ?? 0,
      serviceChargePaise: totals.serviceChargePaise ?? 0,
      serviceChargeTaxPaise: totals.serviceChargeTaxPaise ?? 0,
      roundOffPaise: totals.roundOffPaise ?? 0,
      grandTotalPaise: totals.grandTotalPaise ?? 0,
      taxSummary: totals.taxSummary,
    },
    payments: (order.payments ?? []).map((p) => ({
      method: p.method,
      amountPaise: p.amountPaise,
      tenderedPaise: p.tenderedPaise,
      changePaise: p.changePaise,
      reference: p.reference,
    })),
  };
}

export function generateReceiptEscPosBytes(
  order: PosOrderSummary,
  outlet: OutletSummary,
  options: { isReprint?: boolean; paperWidth?: ReceiptPaperWidthEscPos } = {},
): Uint8Array {
  const input = buildReceiptInputFromOrder(order, outlet);
  const doc = buildReceiptDocument(input, { isReprint: options.isReprint });
  return toEscPos(doc, { paperWidth: options.paperWidth ?? 80 });
}

export function generateReceiptHtml(
  order: PosOrderSummary,
  outlet: OutletSummary,
  options: { isReprint?: boolean; paperWidth?: ReceiptPaperWidthEscPos } = {},
): string {
  const paperWidth = options.paperWidth ?? getBrowserPaperWidth();
  const doc = buildReceiptDocument(buildReceiptInputFromOrder(order, outlet), {
    isReprint: options.isReprint,
  });
  return wrapThermalPrintHtml(toHtml(doc, { paperWidth }), paperWidth);
}

export async function printInvoiceDesktopOrFallback(params: {
  order: PosOrderSummary;
  outlet: OutletSummary;
  isReprint?: boolean;
  isOffline: boolean;
  mode?: PrintingMode;
  cloudPrint: () => Promise<{ mode: string; jobId?: string; status?: string; html?: string }>;
  bridge?: PosDesktopBridge | null;
  idb?: IDBFactory;
}): Promise<{ mode: 'DESKTOP' | 'CLOUD' | 'BROWSER'; message: string; html?: string }> {
  const bridge = params.bridge !== undefined ? params.bridge : getDesktopBridge();
  const activeMode = params.mode ?? (bridge ? 'DESKTOP_APP' : getPrintingMode());
  const metadata = await loadCachedPrintingMetadata(params.outlet.id, params.idb);
  const billingPrinter =
    metadata.printers.find((p) => p.role === 'BILLING' || p.role === 'BOTH') ??
    metadata.printers[0];

  if (activeMode === 'DESKTOP_APP' && bridge) {
    let targetPrinterId = billingPrinter?.id;
    let paperWidth: ReceiptPaperWidthEscPos = billingPrinter?.paperWidth === 58 ? 58 : 80;
    if (!targetPrinterId) {
      const desktopPrinters = await bridge.listPrinters();
      if (desktopPrinters[0]) {
        targetPrinterId = desktopPrinters[0].id;
        paperWidth = desktopPrinters[0].paperWidth === 58 ? 58 : 80;
      }
    }
    if (targetPrinterId) {
      const bytes = generateReceiptEscPosBytes(params.order, params.outlet, {
        isReprint: params.isReprint,
        paperWidth,
      });
      await bridge.printEscPos(targetPrinterId, bytes);
      return {
        mode: 'DESKTOP',
        message: `Printed silently via desktop bridge (${targetPrinterId}).`,
      };
    }
  }

  if (activeMode === 'CLOUD') {
    if (params.isOffline) {
      throw new Error(
        'Cloud print mode requires internet. Switch to Browser print mode to print offline.',
      );
    }
    const res = await params.cloudPrint();
    if (res.mode === 'BROWSER' && res.html) {
      return {
        mode: 'BROWSER',
        message: 'Opened browser print dialog.',
        html: wrapThermalPrintHtml(res.html, getBrowserPaperWidth()),
      };
    }
    return {
      mode: 'CLOUD',
      message: `${params.isReprint ? 'Reprint' : 'Receipt'} sent to printer${res.jobId ? ` (Job #${res.jobId.slice(0, 8)})` : ''}.`,
    };
  }

  const paperWidth =
    billingPrinter?.paperWidth === 58 ? 58 : getBrowserPaperWidth();
  const html = generateReceiptHtml(params.order, params.outlet, {
    isReprint: params.isReprint,
    paperWidth,
  });
  return {
    mode: 'BROWSER',
    message: 'Printed via browser print fallback.',
    html,
  };
}

export async function printOfflineKotsThroughBridge(params: {
  order: PosOrderSummary;
  kotItems: OrderItemSummary[];
  outletId: string;
  menu: PosMenuResponse | null;
  mode?: PrintingMode;
  bridge?: PosDesktopBridge | null;
  idb?: IDBFactory;
  onBrowserPrint?: (html: string, paperWidth: ReceiptPaperWidthEscPos) => void;
}): Promise<number> {
  const bridge = params.bridge !== undefined ? params.bridge : getDesktopBridge();
  const activeMode = params.mode ?? (bridge ? 'DESKTOP_APP' : getPrintingMode());
  if (params.kotItems.length === 0) {
    return 0;
  }

  const metadata = await loadCachedPrintingMetadata(params.outletId, params.idb);
  const itemCategoryMap = new Map(
    (params.menu?.items ?? []).map((it) => [it.id, it.categoryId]),
  );
  const defaultStation =
    metadata.stations.find((s) => s.isDefault) ?? metadata.stations[0] ?? null;

  const grouped = new Map<
    string,
    { station: CachedKitchenStation | null; name: string; items: OrderItemSummary[] }
  >();

  const routesList = Array.isArray(metadata.routes) ? metadata.routes : [];
  for (const item of params.kotItems) {
    const itemRoute = routesList.find((r) => r.itemId === item.menuItemId);
    const catId = itemCategoryMap.get(item.menuItemId);
    const catRoute =
      !itemRoute && catId
        ? routesList.find((r) => !r.itemId && r.categoryId === catId)
        : undefined;
    const stationId = itemRoute?.stationId ?? catRoute?.stationId ?? defaultStation?.id ?? 'default';
    const station = metadata.stations.find((s) => s.id === stationId) ?? defaultStation;

    const bucket = grouped.get(stationId) ?? {
      station,
      name: station?.name ?? 'Kitchen',
      items: [],
    };
    bucket.items.push(item);
    grouped.set(stationId, bucket);
  }

  let printedCount = 0;
  let kotSeq = 1;
  for (const { station, name, items } of grouped.values()) {
    const kotInput: ReceiptKotInput = {
      stationName: name,
      kotNumber: kotSeq++,
      kind: 'NEW',
      orderNumber: params.order.orderNumber,
      orderType: params.order.orderType,
      tableName: params.order.table?.name ?? null,
      sentAt: new Date().toISOString(),
      items: items.map((i) => ({
        itemName: i.itemName,
        variantName: i.variantName,
        addons: (i.addons ?? []).map((a) => ({ name: a.name })),
        qty: i.qty,
        notes: i.notes,
      })),
    };

    const doc = buildKotDocument(kotInput);
    if (activeMode === 'DESKTOP_APP' && bridge && station?.printers && station.printers.length > 0) {
      for (const sp of station.printers) {
        const printerId = sp.printer.id;
        const paperWidth: ReceiptPaperWidthEscPos = sp.printer.paperWidth === 58 ? 58 : 80;
        const bytes = toEscPos(doc, { paperWidth });
        await bridge.printEscPos(printerId, bytes);
        printedCount += 1;
      }
    } else if (activeMode === 'BROWSER') {
      const paperWidth = getBrowserPaperWidth();
      const html = wrapThermalPrintHtml(toHtml(doc, { paperWidth }), paperWidth);
      if (params.onBrowserPrint) {
        params.onBrowserPrint(html, paperWidth);
      } else {
        printThermalHtmlInBrowser(html, paperWidth);
      }
      printedCount += 1;
    }
  }

  return printedCount;
}
