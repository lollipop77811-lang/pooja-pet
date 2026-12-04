import type { ReceiptDocument, ReceiptPaperWidthHtml } from './types.js';

export interface HtmlRenderOptions {
  paperWidth: ReceiptPaperWidthHtml;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getCssWidth(paperWidth: ReceiptPaperWidthHtml): string {
  if (paperWidth === 58) return '58mm';
  if (paperWidth === 80) return '80mm';
  return '190mm';
}

function getFontSize(paperWidth: ReceiptPaperWidthHtml): string {
  if (paperWidth === 58) return '11px';
  if (paperWidth === 80) return '12px';
  return '14px';
}

export function toHtml(doc: ReceiptDocument, options: HtmlRenderOptions): string {
  const cssWidth = getCssWidth(options.paperWidth);
  const fontSize = getFontSize(options.paperWidth);
  const pageSize = options.paperWidth === 'A4' ? 'A4' : `${cssWidth} auto`;

  const bodyParts: string[] = [];

  for (const block of doc.blocks) {
    switch (block.type) {
      case 'text': {
        const classes = [
          'line',
          `align-${block.align}`,
          block.bold ? 'bold' : '',
          block.size === 'large' ? 'large' : '',
        ]
          .filter(Boolean)
          .join(' ');
        bodyParts.push(`<div class="${classes}">${escapeHtml(block.text)}</div>`);
        break;
      }
      case 'columns': {
        const cells = block.columns
          .map((col) => {
            const pct = Math.round(col.widthRatio * 100);
            const cls = [
              'cell',
              col.align === 'right' ? 'align-right' : 'align-left',
              col.bold ? 'bold' : '',
            ]
              .filter(Boolean)
              .join(' ');
            return `<span class="${cls}" style="width:${pct}%">${escapeHtml(col.text)}</span>`;
          })
          .join('');
        bodyParts.push(`<div class="row">${cells}</div>`);
        break;
      }
      case 'separator': {
        const cls = block.char === '=' ? 'sep sep-double' : 'sep';
        bodyParts.push(`<hr class="${cls}" />`);
        break;
      }
      case 'qr': {
        const label = block.label ? `<div class="qr-label">${escapeHtml(block.label)}</div>` : '';
        bodyParts.push(
          `<div class="qr-box">${label}<div class="qr-payload">${escapeHtml(block.payload)}</div></div>`,
        );
        break;
      }
    }
  }

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(doc.title)}</title>
  <style>
    @page {
      size: ${pageSize};
      margin: ${options.paperWidth === 'A4' ? '10mm' : '2mm'};
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 0;
      font-family: system-ui, -apple-system, "Noto Sans Devanagari", "Noto Sans", "Segoe UI", sans-serif;
      font-size: ${fontSize};
      line-height: 1.35;
      color: #111;
      background: #fff;
    }
    .receipt {
      width: ${cssWidth};
      margin: 0 auto;
      padding: 6px 4px;
    }
    .line { word-break: break-word; }
    .align-left { text-align: left; }
    .align-center { text-align: center; }
    .align-right { text-align: right; }
    .bold { font-weight: 700; }
    .large { font-size: 1.2em; }
    .row {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 4px;
    }
    .cell { word-break: break-word; }
    .sep {
      border: none;
      border-top: 1px dashed #333;
      margin: 4px 0;
    }
    .sep-double {
      border-top: 2px solid #111;
    }
    .qr-box {
      margin: 8px auto;
      padding: 6px;
      border: 1px dashed #666;
      text-align: center;
      font-size: 0.85em;
    }
    .qr-payload {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      word-break: break-all;
    }
  </style>
</head>
<body>
  <main class="receipt">
    ${bodyParts.join('\n    ')}
  </main>
</body>
</html>`;
}
