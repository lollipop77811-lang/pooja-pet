# 0015: Printing on Android Tablets & Phones

- **Status:** Accepted
- **Date:** 2026-12-09
- **Context:** Counter PCs run `apps/pos-desktop` (Electron on Windows 10/11) with direct LAN TCP 9100 and USB RAW printing. Many outlets also use Android tablets (for floor captains/waiters or compact counters) where Electron is not available.

## What Works Today (Stage 7 / Phase 1)
1. **Browser Printing (`BROWSER` mode):**
   - `apps/pos` renders receipt and KOT HTML locally via `packages/receipt` (`toHtml`) with `58mm` / `80mm` `@page` thermal CSS and invokes `window.print()`.
   - On Android, Chrome hands the job to Android's built-in **Print Service** framework. Outlets install their printer vendor's Android Print Service plugin (or a generic Bluetooth/USB thermal print service) and pick the thermal printer & 58/80mm paper size in the Android print dialog.
   - Works offline and requires zero custom native app distribution.
2. **Cloud Printing (`CLOUD` mode, online only):**
   - When the Android tablet is online and a counter PC in the same outlet is running `apps/pos-desktop` (or `apps/print-agent`), `apps/pos` dispatches print jobs to the server (`POST /invoices/:id/print` / KOT send) and the counter PC prints silently to LAN or USB printers.
   - Shows a clear warning in `apps/pos` when offline because cloud print cannot reach the outlet print agent without internet.

## Phase 1.5 Plan (Deferred — Not Built Yet)
- Wrap `apps/pos` in **Capacitor** for Android with a lightweight native **TCP (port 9100) + Bluetooth SPP ESC/POS** printing plugin.
- Expose the exact same `window.posDesktop` interface (`printEscPos(printerId, bytes)`, `listPrinters()`, `getAppInfo()`) so `apps/pos` continues generating ESC/POS bytes via `packages/receipt` and prints silently over LAN/Bluetooth on Android with zero print dialogs, even while offline.
