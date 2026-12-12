# Physical Thermal Printer QA Checklist

Run this checklist for every thermal printer model before adding it to `docs/printers/supported.json`.

## Setup Matrix
- [ ] **58mm paper roll** tested (default 32 chars/line; adjust `charsPerLine` if clipped)
- [ ] **80mm paper roll** tested (default 48 chars/line; adjust `charsPerLine` if clipped)
- [ ] **LAN (TCP 9100)** connection tested
- [ ] **USB (Windows RAW queue / Print Agent)** connection tested

## 1. Diagnostic Test Slip
- [ ] Send diagnostic slip from **Dashboard → Settings → Printers → Diagnostics** (or Desktop POS **Printer Diagnostics**)
- [ ] Verify characters-per-line ruler fits without wrapping
- [ ] Verify bold and double-size (`GS ! 0x11`) headings render cleanly
- [ ] Verify `₹` sign code page (or confirm `useRsInsteadOfRupee: true`)
- [ ] Verify Hindi sample line (`पनीर टिक्का`) or confirm `nonLatinMode: IMAGE | ASCII_FALLBACK`
- [ ] Scan printed QR code with a phone camera
- [ ] Verify auto-cutter (`PARTIAL` / `FULL`) and cash drawer kick (`Pin 2` / `Pin 5`)

## 2. Stress & Fault Recovery Tests
- [ ] **50 bills in a row**: print 50 consecutive invoices; verify no buffer drops, garbled lines, or skipped cuts
- [ ] **KOT burst of 20**: send 20 KOTs back-to-back; verify every station KOT prints in order with zero missing items
- [ ] **Paper out mid-job & refill**: open paper cover mid-print, close after refilling roll; verify job recovers or retries cleanly without duplicate bill
- [ ] **Printer switched off and on**: power off printer, send a bill/KOT, power printer back on; verify queued job prints or cleanly alerts for retry
- [ ] **Network cable pulled (LAN)**: unplug Ethernet cable mid-shift, reconnect after 60s; verify POS/Desktop reconnects and drains queue

## 3. Edge Cases & Special Slips
- [ ] **Hindi item names**: print receipt & KOT containing Devanagari item names alongside English fallback
- [ ] **Long item names**: print items with 60+ character names and multiple add-ons; verify clean wrapping and aligned totals
- [ ] **CANCELLED KOT slip**: void a sent item with manager approval and verify the `CANCELLED` KOT banner prints clearly in bold/large text
