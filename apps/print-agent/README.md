# Print Agent (`apps/print-agent`)

Lightweight Node.js print agent that bridges the cloud POS API to local LAN (and shared USB) ESC/POS thermal printers inside a restaurant.

## Prerequisites
- Node.js 20+ (later packaged as a standalone Windows executable/service)
- Network access to the API server and local LAN thermal printers on port `9100`

## Installation & Build (from monorepo root)
```bash
pnpm install
pnpm --filter print-agent build
```

## First-Run Pairing & Running
1. In the Admin/Manager settings, generate a 6-digit pairing code via `POST /print-devices/pair-code` (valid for 10 minutes).
2. Start the agent:
   ```bash
   pnpm --filter print-agent start
   ```
3. On first run, enter:
   - **API URL** (e.g. `https://api.yourpos.in` or `http://localhost:3000`)
   - **6-digit pairing code**
   - **Device name** (defaults to `POS-Agent-<hostname>`)
4. The paired device token is saved to `~/.pooja-print-agent/config.json` (override with `PRINT_AGENT_CONFIG`).
5. Logs rotate automatically (5 MB, up to 3 files) at `~/.pooja-print-agent/agent.log` (override with `PRINT_AGENT_LOG`).

## USB Printers on Windows (Shared Printer Path)
For USB-connected thermal printers on Windows (`AGENT_USB`):
1. Open **Control Panel -> Devices and Printers -> Printer Properties -> Sharing**.
2. Enable **Share this printer** and give it a short share name (e.g. `POS80`).
3. Raw ESC/POS bytes can then be sent to `\\localhost\POS80` (or via `copy /b job.bin \\localhost\POS80`).

## Revoking a Device
If a POS terminal is replaced or compromised, call `POST /print-devices/:id/revoke`. The server closes the WebSocket with code `4001` and the agent stops automatically until re-paired.
