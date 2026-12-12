import { toEscPosSafeText } from './format.js';
import type {
  PrinterCutType,
  PrinterDrawerPin,
  PrinterNonLatinMode,
  ReceiptColumnCell,
  ReceiptDocument,
  ReceiptPaperWidthEscPos,
} from './types.js';

export interface EscPosRenderOptions {
  paperWidth: ReceiptPaperWidthEscPos;
  charsPerLine?: number;
  codePage?: number;
  useRsInsteadOfRupee?: boolean;
  cutType?: PrinterCutType;
  drawerPin?: PrinterDrawerPin;
  nonLatinMode?: PrinterNonLatinMode;
  openCashDrawer?: boolean;
  beep?: boolean;
}

const textEncoder = new TextEncoder();

function encodeAscii(str: string): Uint8Array {
  return textEncoder.encode(str);
}

function concatUint8Arrays(chunks: Uint8Array[]): Uint8Array {
  const totalLen = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(totalLen);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

const ESC_INIT = new Uint8Array([0x1b, 0x40]);
const ESC_ALIGN_LEFT = new Uint8Array([0x1b, 0x61, 0x00]);
const ESC_ALIGN_CENTER = new Uint8Array([0x1b, 0x61, 0x01]);
const ESC_ALIGN_RIGHT = new Uint8Array([0x1b, 0x61, 0x02]);
const ESC_BOLD_ON = new Uint8Array([0x1b, 0x45, 0x01]);
const ESC_BOLD_OFF = new Uint8Array([0x1b, 0x45, 0x00]);
const GS_SIZE_NORMAL = new Uint8Array([0x1d, 0x21, 0x00]);
const GS_SIZE_LARGE = new Uint8Array([0x1d, 0x21, 0x11]);
const GS_CUT_PARTIAL = new Uint8Array([0x1d, 0x56, 0x42, 0x00]);
const GS_CUT_FULL = new Uint8Array([0x1d, 0x56, 0x41, 0x00]);
const ESC_CASH_DRAWER_KICK = new Uint8Array([0x1b, 0x70, 0x00, 0x19, 0xfa]);
const ESC_CASH_DRAWER_KICK_PIN5 = new Uint8Array([0x1b, 0x70, 0x01, 0x19, 0xfa]);
const ESC_BEEP = new Uint8Array([0x1b, 0x42, 0x03, 0x02]);

export function getLineWidth(
  paperWidth: ReceiptPaperWidthEscPos,
  charsPerLineOverride?: number,
): number {
  if (charsPerLineOverride && charsPerLineOverride > 0) {
    return charsPerLineOverride;
  }
  return paperWidth === 58 ? 32 : 48;
}

export function wrapText(text: string, maxWidth: number): string[] {
  const safeWidth = Math.max(1, maxWidth);
  const paragraphs = text.split(/\r?\n/);
  const lines: string[] = [];

  for (const para of paragraphs) {
    const trimmed = para.trimEnd();
    if (trimmed.length === 0) {
      lines.push('');
      continue;
    }

    const leadingSpacesMatch = trimmed.match(/^(\s+)/);
    const indent = leadingSpacesMatch ? leadingSpacesMatch[1] : '';
    const words = trimmed.trim().split(/\s+/);
    let current = indent;

    for (const word of words) {
      if (current.trim().length === 0) {
        if (current.length + word.length <= safeWidth) {
          current += word;
        } else {
          // Word longer than available width
          let remaining = word;
          while (remaining.length > safeWidth) {
            lines.push(remaining.slice(0, safeWidth));
            remaining = remaining.slice(safeWidth);
          }
          current = remaining;
        }
      } else if (current.length + 1 + word.length <= safeWidth) {
        current += ` ${word}`;
      } else {
        lines.push(current);
        current = indent.length < safeWidth ? `${indent}${word}` : word;
        if (current.length > safeWidth) {
          let remaining = current;
          while (remaining.length > safeWidth) {
            lines.push(remaining.slice(0, safeWidth));
            remaining = remaining.slice(safeWidth);
          }
          current = remaining;
        }
      }
    }

    if (current.length > 0) {
      lines.push(current);
    }
  }

  return lines;
}

function padCell(text: string, width: number, align: 'left' | 'right'): string {
  const clipped = text.length > width ? text.slice(0, width) : text;
  return align === 'right' ? clipped.padStart(width, ' ') : clipped.padEnd(width, ' ');
}

function formatColumns(columns: ReceiptColumnCell[], totalWidth: number): string[] {
  const widths = columns.map((c) => Math.max(1, Math.floor(c.widthRatio * totalWidth)));
  const sum = widths.reduce((a, b) => a + b, 0);
  widths[0] += totalWidth - sum;

  const wrappedPerCol = columns.map((col, idx) => {
    const raw = toEscPosSafeText(col.escPosText ?? col.text);
    return wrapText(raw, widths[idx]);
  });

  const maxLines = Math.max(...wrappedPerCol.map((lines) => lines.length));
  const result: string[] = [];

  for (let rowIdx = 0; rowIdx < maxLines; rowIdx++) {
    let line = '';
    for (let colIdx = 0; colIdx < columns.length; colIdx++) {
      const cellText = wrappedPerCol[colIdx][rowIdx] ?? '';
      line += padCell(cellText, widths[colIdx], columns[colIdx].align);
    }
    result.push(line);
  }

  return result;
}

function alignTextLine(
  line: string,
  width: number,
  align: 'left' | 'center' | 'right',
): string {
  if (line.length >= width) {
    return line.slice(0, width);
  }
  if (align === 'right') {
    return line.padStart(width, ' ');
  }
  if (align === 'center') {
    const leftPad = Math.floor((width - line.length) / 2);
    return `${' '.repeat(leftPad)}${line}`;
  }
  return line;
}

/**
 * Renders the neutral ReceiptDocument as plain fixed-width ASCII text lines
 * matching the exact wrapping and column alignment used by `toEscPos`.
 */
export function renderEscPosText(
  doc: ReceiptDocument,
  options: Pick<EscPosRenderOptions, 'paperWidth'>,
): string {
  const lineWidth = getLineWidth(options.paperWidth);
  const outLines: string[] = [];

  for (const block of doc.blocks) {
    switch (block.type) {
      case 'text': {
        const safeText = toEscPosSafeText(block.escPosText ?? block.text);
        const effectiveWidth = block.size === 'large' ? Math.floor(lineWidth / 2) : lineWidth;
        const wrapped = wrapText(safeText, effectiveWidth);
        for (const line of wrapped) {
          outLines.push(alignTextLine(line, effectiveWidth, block.align));
        }
        break;
      }
      case 'columns': {
        outLines.push(...formatColumns(block.columns, lineWidth));
        break;
      }
      case 'separator': {
        const ch = block.char ?? '-';
        outLines.push(ch.repeat(lineWidth));
        break;
      }
      case 'qr': {
        const label = block.label ? `[QR: ${toEscPosSafeText(block.label)}]` : '[QR]';
        outLines.push(alignTextLine(label, lineWidth, 'center'));
        for (const line of wrapText(toEscPosSafeText(block.payload), lineWidth)) {
          outLines.push(alignTextLine(line, lineWidth, 'center'));
        }
        break;
      }
    }
  }

  return outLines.join('\n');
}

/**
 * Renders a neutral ReceiptDocument to an ESC/POS byte Buffer.
 */
export function toEscPos(doc: ReceiptDocument, options: EscPosRenderOptions): Buffer {
  const lineWidth = getLineWidth(options.paperWidth, options.charsPerLine);
  const chunks: Uint8Array[] = [ESC_INIT];
  if (typeof options.codePage === 'number' && options.codePage >= 0 && options.codePage <= 255) {
    chunks.push(new Uint8Array([0x1b, 0x74, options.codePage]));
  }

  const normalizeText = (raw: string): string => {
    const withCurrency =
      options.useRsInsteadOfRupee === false ? raw : raw.replaceAll('₹', 'Rs.');
    if (options.nonLatinMode === 'SKIP') {
      return withCurrency.replace(/[^\x20-\x7E\r\n]/g, '').trim();
    }
    return toEscPosSafeText(withCurrency);
  };

  for (const block of doc.blocks) {
    switch (block.type) {
      case 'text': {
        chunks.push(
          block.align === 'center'
            ? ESC_ALIGN_CENTER
            : block.align === 'right'
              ? ESC_ALIGN_RIGHT
              : ESC_ALIGN_LEFT,
        );
        chunks.push(block.bold ? ESC_BOLD_ON : ESC_BOLD_OFF);
        chunks.push(block.size === 'large' ? GS_SIZE_LARGE : GS_SIZE_NORMAL);

        const safeText = normalizeText(block.escPosText ?? block.text);
        const effectiveWidth = block.size === 'large' ? Math.floor(lineWidth / 2) : lineWidth;
        const wrapped = wrapText(safeText, effectiveWidth);
        for (const line of wrapped) {
          chunks.push(encodeAscii(`${line}\n`));
        }

        chunks.push(GS_SIZE_NORMAL);
        chunks.push(ESC_BOLD_OFF);
        chunks.push(ESC_ALIGN_LEFT);
        break;
      }
      case 'columns': {
        const anyBold = block.columns.some((c) => c.bold);
        chunks.push(ESC_ALIGN_LEFT);
        chunks.push(anyBold ? ESC_BOLD_ON : ESC_BOLD_OFF);
        for (const line of formatColumns(block.columns, lineWidth)) {
          chunks.push(encodeAscii(`${line}\n`));
        }
        chunks.push(ESC_BOLD_OFF);
        break;
      }
      case 'separator': {
        chunks.push(ESC_ALIGN_LEFT);
        const ch = block.char ?? '-';
        chunks.push(encodeAscii(`${ch.repeat(lineWidth)}\n`));
        break;
      }
      case 'qr': {
        chunks.push(ESC_ALIGN_CENTER);
        const label = block.label ? `[QR: ${toEscPosSafeText(block.label)}]` : '[QR]';
        chunks.push(encodeAscii(`${label}\n`));
        for (const line of wrapText(toEscPosSafeText(block.payload), lineWidth)) {
          chunks.push(encodeAscii(`${line}\n`));
        }
        chunks.push(ESC_ALIGN_LEFT);
        break;
      }
    }
  }

  chunks.push(encodeAscii('\n\n\n'));
  if (options.beep) {
    chunks.push(ESC_BEEP);
  }
  if (options.cutType === 'FULL') {
    chunks.push(GS_CUT_FULL);
  } else if (options.cutType !== 'NONE') {
    chunks.push(GS_CUT_PARTIAL);
  }

  if (options.openCashDrawer && options.drawerPin !== 'NONE') {
    chunks.push(options.drawerPin === 1 ? ESC_CASH_DRAWER_KICK_PIN5 : ESC_CASH_DRAWER_KICK);
  }

  const out = concatUint8Arrays(chunks);
  return (typeof Buffer !== 'undefined' ? Buffer.from(out) : out) as Buffer;
}
