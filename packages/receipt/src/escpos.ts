import { toEscPosSafeText } from './format.js';
import type {
  ReceiptColumnCell,
  ReceiptDocument,
  ReceiptPaperWidthEscPos,
} from './types.js';

export interface EscPosRenderOptions {
  paperWidth: ReceiptPaperWidthEscPos;
  openCashDrawer?: boolean;
  beep?: boolean;
}

const ESC_INIT = Buffer.from([0x1b, 0x40]);
const ESC_ALIGN_LEFT = Buffer.from([0x1b, 0x61, 0x00]);
const ESC_ALIGN_CENTER = Buffer.from([0x1b, 0x61, 0x01]);
const ESC_ALIGN_RIGHT = Buffer.from([0x1b, 0x61, 0x02]);
const ESC_BOLD_ON = Buffer.from([0x1b, 0x45, 0x01]);
const ESC_BOLD_OFF = Buffer.from([0x1b, 0x45, 0x00]);
const GS_SIZE_NORMAL = Buffer.from([0x1d, 0x21, 0x00]);
const GS_SIZE_LARGE = Buffer.from([0x1d, 0x21, 0x11]);
const GS_CUT_PARTIAL = Buffer.from([0x1d, 0x56, 0x42, 0x00]);
const ESC_CASH_DRAWER_KICK = Buffer.from([0x1b, 0x70, 0x00, 0x19, 0xfa]);
const ESC_BEEP = Buffer.from([0x1b, 0x42, 0x03, 0x02]);

export function getLineWidth(paperWidth: ReceiptPaperWidthEscPos): number {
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
  const lineWidth = getLineWidth(options.paperWidth);
  const chunks: Buffer[] = [ESC_INIT];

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

        const safeText = toEscPosSafeText(block.escPosText ?? block.text);
        const effectiveWidth = block.size === 'large' ? Math.floor(lineWidth / 2) : lineWidth;
        const wrapped = wrapText(safeText, effectiveWidth);
        for (const line of wrapped) {
          chunks.push(Buffer.from(`${line}\n`, 'ascii'));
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
          chunks.push(Buffer.from(`${line}\n`, 'ascii'));
        }
        chunks.push(ESC_BOLD_OFF);
        break;
      }
      case 'separator': {
        chunks.push(ESC_ALIGN_LEFT);
        const ch = block.char ?? '-';
        chunks.push(Buffer.from(`${ch.repeat(lineWidth)}\n`, 'ascii'));
        break;
      }
      case 'qr': {
        chunks.push(ESC_ALIGN_CENTER);
        const label = block.label ? `[QR: ${toEscPosSafeText(block.label)}]` : '[QR]';
        chunks.push(Buffer.from(`${label}\n`, 'ascii'));
        for (const line of wrapText(toEscPosSafeText(block.payload), lineWidth)) {
          chunks.push(Buffer.from(`${line}\n`, 'ascii'));
        }
        chunks.push(ESC_ALIGN_LEFT);
        break;
      }
    }
  }

  chunks.push(Buffer.from('\n\n\n', 'ascii'));
  if (options.beep) {
    chunks.push(ESC_BEEP);
  }
  chunks.push(GS_CUT_PARTIAL);

  if (options.openCashDrawer) {
    chunks.push(ESC_CASH_DRAWER_KICK);
  }

  return Buffer.concat(chunks);
}
