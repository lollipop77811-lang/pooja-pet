# ADR 0011: Receipt Printing (`packages/receipt`)

## Decision
`packages/receipt` is a pure, offline-capable package (no DB or network access) that converts an invoice snapshot into a neutral `ReceiptDocument` (`buildReceiptDocument`), then renders it to:
- `toEscPos(doc, { paperWidth: 58 | 80, openCashDrawer? })` -> `Buffer` of ESC/POS commands (32 chars/line for 58mm, 48 chars/line for 80mm).
- `toHtml(doc, { paperWidth: 58 | 80 | 'A4' })` -> standalone UTF-8 HTML with `@page` print CSS for browser printing and PDF export.

## Non-Latin / Hindi Limitation on Thermal Printers
Most low-cost 58mm/80mm ESC/POS thermal printers only support single-byte ASCII/CP437 codepages in text mode and cannot render Unicode Devanagari/Hindi glyphs natively without rasterizing the entire receipt to a bitmap.

Therefore:
- `toHtml` renders Hindi and other Unicode scripts directly with UTF-8 and `Noto Sans Devanagari` / system fonts (use HTML/browser/PDF printing when native non-Latin script is required on paper).
- `toEscPos` checks for non-ASCII text: if `englishName` is provided on an item/add-on, it prints the English name; otherwise it transliterates Devanagari characters to ASCII so thermal output never prints garbled bytes.
