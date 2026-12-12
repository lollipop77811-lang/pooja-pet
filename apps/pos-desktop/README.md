# Pooja POS Desktop (Windows 10 & 11, 64-bit)

Pooja POS Desktop runs the counter POS with persistent offline storage, auto-start on Windows login, and silent direct printing to LAN (TCP 9100) and USB thermal printers.

## 1. Installing on Windows 10 / 11 (64-bit)

1. Download **`Pooja POS Desktop Setup <version>.exe`** from the release link provided by your administrator.
2. Double-click the installer and follow the setup wizard.
   - **[SCREENSHOT PLACEHOLDER: Installer welcome & destination folder]**
   - **Code Signing Note:** Before distributing builds to customers, sign the installer with a Windows Code Signing Certificate (`WIN_CSC_LINK` / `WIN_CSC_KEY_PASSWORD`). Unsigned builds will trigger a Windows SmartScreen warning ("Windows protected your PC" -> *More info* -> *Run anyway*).
3. Once installed, **Pooja POS** launches automatically and is configured to start when Windows boots.
4. Enter your **Outlet Code** and sign in with your staff **Username + PIN**.
   - **[SCREENSHOT PLACEHOLDER: Outlet Code & PIN Login screen]**

## 2. Connecting a USB Thermal Printer (RAW Mode)

USB receipt and KOT printers must accept raw ESC/POS bytes through the Windows print queue:

1. Plug in the USB thermal printer and power it on.
2. Open **Windows Settings -> Bluetooth & devices -> Printers & scanners -> Add device** (or **Control Panel -> Devices and Printers -> Add a printer**).
3. Choose **The printer that I want isn't listed** -> **Add a local printer or network printer with manual settings**.
4. Select the printer's USB port (for example, `USB001 (Virtual printer port for USB)`).
5. For the driver, select either:
   - The **printer vendor's official Windows driver** (e.g., Epson, Rongta, TVS, Citizen), **OR**
   - **Generic -> Generic / Text Only** (recommended when no vendor driver is available, so Windows passes ESC/POS bytes straight through in `RAW` mode).
6. Give the printer a clear name (for example, `Counter_POS80`) and **do not** print a Windows test page if using Generic / Text Only—use the POS app's test print instead.
   - **[SCREENSHOT PLACEHOLDER: Windows Add Printer -> Generic / Text Only driver]**

## 3. Connecting a LAN / Ethernet Printer (TCP 9100)

1. Connect the printer to the same Wi-Fi/LAN router as the counter PC and note its static IP address (e.g., `192.168.1.50`).
2. Add the printer in your **Dashboard -> Settings -> Printers** with connection **LAN**, host IP `192.168.1.50`, port `9100`, and paper width (`80mm` or `58mm`).
3. While online once, the POS Desktop terminal caches your printers and kitchen station routing automatically so **bills and KOTs continue printing silently even if the internet drops**.

## 4. Configuration File (Optional Staging / Custom URL)

By default, Pooja POS Desktop loads the production POS URL. To point a counter terminal to staging or a local server, create `%APPDATA%\pos-desktop\pos-desktop.config.json`:

```json
{
  "posUrl": "https://staging-pos.poojapos.in",
  "sentryDsn": "",
  "autoStart": true
}
```
