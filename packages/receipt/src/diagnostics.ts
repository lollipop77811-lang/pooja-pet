import type { ReceiptPaperWidthEscPos } from './types.js';

const encoder = new TextEncoder();

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

function buildNativeQrCommands(payload: string): Uint8Array {
  const data = encoder.encode(payload);
  const storeLen = data.length + 3;
  const pL = storeLen & 0xff;
  const pH = (storeLen >> 8) & 0xff;

  return concatBytes([
    // Select QR model 2
    new Uint8Array([0x1d, 0x28, 0x6b, 0x04, 0x00, 0x31, 0x41, 0x32, 0x00]),
    // Set module size 5
    new Uint8Array([0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x43, 0x05]),
    // Error correction level M (49)
    new Uint8Array([0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x45, 0x31]),
    // Store data
    new Uint8Array([0x1d, 0x28, 0x6b, pL, pH, 0x31, 0x50, 0x30]),
    data,
    // Print QR
    new Uint8Array([0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x51, 0x30]),
  ]);
}

export interface DiagnosticsTestPageOptions {
  printerName: string;
  paperWidth: ReceiptPaperWidthEscPos;
  charsPerLine?: number;
  qrPayload?: string;
}

/**
 * Generates raw ESC/POS bytes for the Printer Diagnostics test slip:
 * 1. Characters-per-line ruler
 * 2. Bold & double-size text
 * 3. Rupee sign across common code pages (0, 16, 19, 255)
 * 4. Hindi sample line
 * 5. Native ESC/POS QR code
 * 6. Paper cut
 * 7. Cash drawer kick (pin 2 & pin 5)
 */
export function buildDiagnosticsTestPage(options: DiagnosticsTestPageOptions): Buffer {
  const width =
    options.charsPerLine && options.charsPerLine > 0
      ? options.charsPerLine
      : options.paperWidth === 58
        ? 32
        : 48;

  const digits = '1234567890';
  const ruler = digits.repeat(Math.ceil(width / 10)).slice(0, width);
  const tens = Array.from({ length: Math.ceil(width / 10) }, (_, i) =>
    String(i + 1).padStart(10, ' '),
  )
    .join('')
    .slice(0, width);

  const chunks: Uint8Array[] = [
    new Uint8Array([0x1b, 0x40]), // ESC @ init
    new Uint8Array([0x1b, 0x61, 0x01]), // center
    new Uint8Array([0x1b, 0x45, 0x01]), // bold on
    new Uint8Array([0x1d, 0x21, 0x11]), // double width & height
    encoder.encode('PRINTER DIAGNOSTICS\n'),
    new Uint8Array([0x1d, 0x21, 0x00]), // normal size
    encoder.encode(`Printer: ${options.printerName}\n`),
    new Uint8Array([0x1b, 0x45, 0x00]), // bold off
    new Uint8Array([0x1b, 0x61, 0x00]), // left
    encoder.encode(`${'-'.repeat(width)}\n`),
    encoder.encode(`1. RULER (${width} chars / ${options.paperWidth}mm):\n`),
    encoder.encode(`${tens}\n`),
    encoder.encode(`${ruler}\n`),
    encoder.encode(`${'-'.repeat(width)}\n`),
    encoder.encode('2. BOLD & DOUBLE SIZE:\n'),
    new Uint8Array([0x1b, 0x45, 0x01]),
    encoder.encode('Bold text sample\n'),
    new Uint8Array([0x1b, 0x45, 0x00]),
    new Uint8Array([0x1d, 0x21, 0x11]),
    encoder.encode('LARGE TEXT\n'),
    new Uint8Array([0x1d, 0x21, 0x00]),
    encoder.encode(`${'-'.repeat(width)}\n`),
    encoder.encode('3. RUPEE SIGN CODE PAGES:\n'),
  ];

  const codePages: Array<{ code: number; label: string }> = [
    { code: 0, label: 'CP437 (0)' },
    { code: 16, label: 'WPC1252 (16)' },
    { code: 19, label: 'PC858 (19)' },
    { code: 255, label: 'UTF-8 (255)' },
  ];
  for (const cp of codePages) {
    chunks.push(new Uint8Array([0x1b, 0x74, cp.code]));
    chunks.push(encoder.encode(`${cp.label}: `));
    chunks.push(encoder.encode('₹ 1,250.00 | Rs. 1,250.00\n'));
  }
  chunks.push(new Uint8Array([0x1b, 0x74, 0x00])); // reset to CP437

  chunks.push(
    encoder.encode(`${'-'.repeat(width)}\n`),
    encoder.encode('4. HINDI LINE (UTF-8):\n'),
    encoder.encode('पनीर टिक्का - Paneer Tikka\n'),
    encoder.encode(`${'-'.repeat(width)}\n`),
    encoder.encode('5. QR CODE:\n'),
    new Uint8Array([0x1b, 0x61, 0x01]),
    buildNativeQrCommands(options.qrPayload ?? 'https://poojapos.in/printer-diagnostics'),
    encoder.encode('\nScan QR above\n'),
    new Uint8Array([0x1b, 0x61, 0x00]),
    encoder.encode(`${'-'.repeat(width)}\n`),
    encoder.encode('6. CUT + 7. CASH DRAWER KICK\n\n\n\n'),
    new Uint8Array([0x1d, 0x56, 0x42, 0x00]), // partial cut
    new Uint8Array([0x1b, 0x70, 0x00, 0x19, 0xfa]), // drawer pin 2
    new Uint8Array([0x1b, 0x70, 0x01, 0x19, 0xfa]), // drawer pin 5
  );

  const out = concatBytes(chunks);
  return (typeof Buffer !== 'undefined' ? Buffer.from(out) : out) as Buffer;
}
