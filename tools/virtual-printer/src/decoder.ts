export type EscPosAlign = 'left' | 'center' | 'right';

export interface DecodedLine {
  kind: 'line';
  text: string;
  align: EscPosAlign;
  bold: boolean;
  large: boolean;
}

export interface DecodedCut {
  kind: 'cut';
}

export interface DecodedDrawer {
  kind: 'drawer';
}

export type DecodedElement = DecodedLine | DecodedCut | DecodedDrawer;

export function decodeEscPosElements(buf: Buffer): DecodedElement[] {
  const elements: DecodedElement[] = [];
  let align: EscPosAlign = 'left';
  let bold = false;
  let large = false;
  let currentLine = '';

  const flushLine = () => {
    elements.push({ kind: 'line', text: currentLine, align, bold, large });
    currentLine = '';
  };

  let i = 0;
  while (i < buf.length) {
    const byte = buf[i];

    // ESC (0x1B)
    if (byte === 0x1b && i + 1 < buf.length) {
      const cmd = buf[i + 1];
      if (cmd === 0x40) {
        // ESC @ (initialize)
        align = 'left';
        bold = false;
        large = false;
        i += 2;
        continue;
      }
      if (cmd === 0x61 && i + 2 < buf.length) {
        // ESC a n (alignment)
        const n = buf[i + 2];
        align = n === 1 ? 'center' : n === 2 ? 'right' : 'left';
        i += 3;
        continue;
      }
      if (cmd === 0x45 && i + 2 < buf.length) {
        // ESC E n (bold)
        bold = buf[i + 2] !== 0;
        i += 3;
        continue;
      }
      if (cmd === 0x70 && i + 4 < buf.length) {
        // ESC p m t1 t2 (cash drawer kick)
        if (currentLine.length > 0) {
          flushLine();
        }
        elements.push({ kind: 'drawer' });
        i += 5;
        continue;
      }
      i += 2;
      continue;
    }

    // GS (0x1D)
    if (byte === 0x1d && i + 1 < buf.length) {
      const cmd = buf[i + 1];
      if (cmd === 0x21 && i + 2 < buf.length) {
        // GS ! n (character size)
        large = buf[i + 2] !== 0;
        i += 3;
        continue;
      }
      if (cmd === 0x56 && i + 2 < buf.length) {
        // GS V m [n] (cut paper)
        if (currentLine.length > 0) {
          flushLine();
        }
        elements.push({ kind: 'cut' });
        const m = buf[i + 2];
        i += m === 65 || m === 66 ? 4 : 3;
        continue;
      }
      i += 2;
      continue;
    }

    if (byte === 0x0a) {
      flushLine();
      i += 1;
      continue;
    }

    if (byte === 0x0d) {
      i += 1;
      continue;
    }

    if (byte >= 0x20 && byte <= 0x7e) {
      currentLine += String.fromCharCode(byte);
    }
    i += 1;
  }

  if (currentLine.length > 0) {
    flushLine();
  }

  return elements;
}

function alignLine(text: string, width: number, align: EscPosAlign): string {
  if (text.length >= width) {
    return text.slice(0, width);
  }
  if (align === 'right') {
    return text.padStart(width, ' ');
  }
  if (align === 'center') {
    const leftPad = Math.floor((width - text.length) / 2);
    return `${' '.repeat(leftPad)}${text}`;
  }
  return text;
}

function trimTrailingEmptyBeforeCut(elements: DecodedElement[]): DecodedLine[] {
  const linesBeforeCut: DecodedLine[] = [];
  for (const el of elements) {
    if (el.kind === 'cut') {
      break;
    }
    if (el.kind === 'line') {
      linesBeforeCut.push(el);
    }
  }
  while (
    linesBeforeCut.length > 0 &&
    linesBeforeCut[linesBeforeCut.length - 1].text === ''
  ) {
    linesBeforeCut.pop();
  }
  return linesBeforeCut;
}

export function decodeEscPosToText(buf: Buffer, paperWidth: 58 | 80): string {
  const cols = paperWidth === 58 ? 32 : 48;
  const elements = decodeEscPosElements(buf);
  const lines = trimTrailingEmptyBeforeCut(elements);

  return lines
    .map((line) => {
      const effectiveCols = line.large ? Math.floor(cols / 2) : cols;
      return alignLine(line.text, effectiveCols, line.align);
    })
    .join('\n');
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function decodeEscPosToHtml(buf: Buffer, paperWidth: 58 | 80): string {
  const cols = paperWidth === 58 ? 32 : 48;
  const elements = decodeEscPosElements(buf);
  const isKot = elements.some((e) => e.kind === 'line' && e.text.includes('KOT #'));
  const isCancelled = elements.some(
    (e) => e.kind === 'line' && e.text.includes('*** CANCELLED ***'),
  );

  const bodyParts: string[] = [];
  for (const el of elements) {
    if (el.kind === 'cut') {
      bodyParts.push('<div class="cut-line">--- PAPER CUT ---</div>');
      continue;
    }
    if (el.kind === 'drawer') {
      bodyParts.push('<div class="drawer-note">[Cash Drawer Kick]</div>');
      continue;
    }
    const classes = [
      'line',
      `align-${el.align}`,
      el.bold ? 'bold' : '',
      el.large ? 'large' : '',
    ]
      .filter(Boolean)
      .join(' ');
    bodyParts.push(
      `<div class="${classes}">${el.text.length > 0 ? escapeHtml(el.text) : '&nbsp;'}</div>`,
    );
  }

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>Virtual Receipt (${paperWidth}mm)</title>
  <style>
    body {
      background: #f3f4f6;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      padding: 24px;
    }
    .paper {
      width: ${cols}ch;
      background: #fffef9;
      margin: 0 auto;
      padding: 16px 14px;
      border: 1px solid #d1d5db;
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.08);
      font-size: 13px;
      line-height: 1.35;
      white-space: pre;
    }
    .paper.kot {
      font-size: 16px;
    }
    .paper.cancelled {
      background: #fef2f2;
      border: 2px solid #dc2626;
      color: #7f1d1d;
    }
    .line { min-height: 1.35em; }
    .align-left { text-align: left; }
    .align-center { text-align: center; }
    .align-right { text-align: right; }
    .bold { font-weight: 700; }
    .large { font-size: 1.25em; }
    .cut-line {
      border-top: 2px dashed #9ca3af;
      margin: 10px 0;
      padding-top: 4px;
      text-align: center;
      color: #6b7280;
      font-size: 11px;
    }
    .drawer-note {
      margin: 6px 0;
      padding: 4px;
      background: #fef3c7;
      border: 1px solid #f59e0b;
      color: #92400e;
      text-align: center;
      font-size: 11px;
    }
  </style>
</head>
<body>
  <div class="${['paper', isKot ? 'kot' : '', isCancelled ? 'cancelled' : ''].filter(Boolean).join(' ')}">
    ${bodyParts.join('\n    ')}
  </div>
</body>
</html>`;
}
