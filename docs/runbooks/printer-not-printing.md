# Runbook: Printer Not Printing at an Outlet

1. **Check printing mode on the counter POS:** Tap the top-bar `Print:` button (`Desktop`, `Cloud`, or `Browser`):
   - If offline and set to **Cloud**, switch to **Desktop** (Windows app) or **Browser** (`58mm`/`80mm` fallback).
2. **Check LAN / USB connection:**
   - **LAN printer (TCP 9100):** Verify printer power, Ethernet/Wi-Fi, and static IP (`ping <printer-ip>` from counter PC).
   - **USB printer (Windows Desktop App):** Open Windows **Printers & scanners**, confirm the printer is **Ready** (not Offline/Paused), and uses the vendor driver or `Generic / Text Only` in `RAW` mode.
3. **Check failed print jobs (online):** In Dashboard -> Settings -> Printers, inspect recent `FAILED` jobs and click **Test Print**.
4. **Temporary workaround:** Switch the terminal to **Browser Print** mode (`chrome.exe --kiosk-printing` on Windows) so billing continues uninterrupted.
