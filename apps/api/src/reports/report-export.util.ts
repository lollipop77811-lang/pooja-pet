import ExcelJS from 'exceljs';
import type { ReportColumn, ReportResult, ReportRow } from './reports.types.js';

export function sanitizeSpreadsheetCell(value: string): string {
  if (/^[=+\-@\t\r]/.test(value)) {
    return `'${value}`;
  }
  return value;
}

function formatPaiseAsRupees(paise: number): string {
  const neg = paise < 0;
  const abs = Math.abs(Math.trunc(paise));
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, '0');
  return `${neg ? '-' : ''}${whole}.${frac}`;
}

function formatCellDisplay(col: ReportColumn, raw: string | number | undefined): string {
  if (raw === undefined || raw === null) return '';
  if (col.type === 'paise' && typeof raw === 'number') {
    return formatPaiseAsRupees(raw);
  }
  if (col.type === 'bp' && typeof raw === 'number') {
    return `${(raw / 100).toFixed(2)}%`;
  }
  return String(raw);
}

function formatCsvCell(value: string): string {
  const sanitized = sanitizeSpreadsheetCell(value);
  if (/[",\n\r]/.test(sanitized)) {
    return `"${sanitized.replaceAll('"', '""')}"`;
  }
  return sanitized;
}

export function buildReportCsv(report: ReportResult): Buffer {
  const lines: string[] = [];
  lines.push(report.columns.map((c) => formatCsvCell(c.label)).join(','));

  for (const row of report.rows) {
    lines.push(
      report.columns
        .map((c) => formatCsvCell(formatCellDisplay(c, row[c.key])))
        .join(','),
    );
  }

  if (Object.keys(report.totals).length > 0) {
    lines.push(
      report.columns
        .map((c) => formatCsvCell(formatCellDisplay(c, report.totals[c.key])))
        .join(','),
    );
  }

  return Buffer.from(lines.join('\r\n'), 'utf8');
}

export async function buildReportXlsx(report: ReportResult): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(report.meta.title.slice(0, 31));

  sheet.addRow([sanitizeSpreadsheetCell(report.meta.title)]);
  sheet.addRow([
    'Period',
    `${report.meta.period.fromDate} to ${report.meta.period.toDate}`,
  ]);
  sheet.addRow([
    'Outlets',
    sanitizeSpreadsheetCell(report.meta.outlets.map((o) => `${o.name} (${o.code})`).join(', ')),
  ]);
  sheet.addRow(['Generated At', `${report.meta.generatedAt} (${report.meta.timezone})`]);
  sheet.addRow([]);

  const headerRow = sheet.addRow(report.columns.map((c) => sanitizeSpreadsheetCell(c.label)));
  headerRow.font = { bold: true };

  const writeDataRow = (row: ReportRow, isBold = false) => {
    const values = report.columns.map((c) => {
      const raw = row[c.key];
      if (raw === undefined || raw === null) return '';
      if (c.type === 'number' && typeof raw === 'number') return raw;
      if (c.type === 'paise' && typeof raw === 'number') return Number(formatPaiseAsRupees(raw));
      if (c.type === 'bp' && typeof raw === 'number') return `${(raw / 100).toFixed(2)}%`;
      return sanitizeSpreadsheetCell(String(raw));
    });
    const added = sheet.addRow(values);
    if (isBold) added.font = { bold: true };
  };

  for (const row of report.rows) {
    writeDataRow(row);
  }
  if (Object.keys(report.totals).length > 0) {
    writeDataRow(report.totals, true);
  }

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function buildReportHtml(report: ReportResult): string {
  const outletNames = report.meta.outlets.map((o) => `${o.name} (${o.code})`).join(', ');
  const ths = report.columns.map((c) => `<th>${escapeHtml(c.label)}</th>`).join('');
  const bodyRows = report.rows
    .map((row) => {
      const tds = report.columns
        .map((c) => `<td>${escapeHtml(formatCellDisplay(c, row[c.key]))}</td>`)
        .join('');
      return `<tr>${tds}</tr>`;
    })
    .join('\n');
  const totalTds = report.columns
    .map((c) => `<td><strong>${escapeHtml(formatCellDisplay(c, report.totals[c.key]))}</strong></td>`)
    .join('');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(report.meta.title)}</title>
  <style>
    body { font-family: Arial, sans-serif; font-size: 12px; color: #111; margin: 24px; }
    h1 { font-size: 18px; margin: 0 0 6px; }
    .meta { color: #444; margin: 0 0 16px; line-height: 1.5; }
    table { width: 100%; border-collapse: collapse; }
    th, td { border: 1px solid #ccc; padding: 6px 8px; text-align: left; }
    th { background: #f3f4f6; }
  </style>
</head>
<body>
  <h1>${escapeHtml(report.meta.title)}</h1>
  <div class="meta">
    <div>Period: ${escapeHtml(report.meta.period.fromDate)} to ${escapeHtml(report.meta.period.toDate)}</div>
    <div>Outlets: ${escapeHtml(outletNames)}</div>
    <div>Generated: ${escapeHtml(report.meta.generatedAt)} (${escapeHtml(report.meta.timezone)})</div>
  </div>
  <table>
    <thead><tr>${ths}</tr></thead>
    <tbody>${bodyRows}</tbody>
    <tfoot><tr>${totalTds}</tr></tfoot>
  </table>
</body>
</html>`;
}

function unescapeHtml(value: string): string {
  return value
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .trim();
}

function escapePdfText(text: string): string {
  return text
    .replace(/[^\x20-\x7E]/g, ' ')
    .replaceAll('\\', '\\\\')
    .replaceAll('(', '\\(')
    .replaceAll(')', '\\)');
}

/**
 * Renders the generated report HTML into a valid multi-page PDF (%PDF-1.4) document.
 */
export function renderReportHtmlToPdf(html: string): Buffer {
  const titleMatch = /<h1>([\s\S]*?)<\/h1>/i.exec(html);
  const title = titleMatch ? unescapeHtml(titleMatch[1]) : 'Report';

  const metaMatches = [...html.matchAll(/<div class="meta">[\s\S]*?<\/div>/gi)];
  const metaLines: string[] = [];
  if (metaMatches[0]) {
    for (const m of metaMatches[0][0].matchAll(/<div>([\s\S]*?)<\/div>/gi)) {
      metaLines.push(unescapeHtml(m[1]));
    }
  }

  const parsedRows: string[][] = [];
  for (const tr of html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells: string[] = [];
    for (const cell of tr[1].matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi)) {
      cells.push(unescapeHtml(cell[1].replace(/<[^>]+>/g, '')));
    }
    if (cells.length > 0) {
      parsedRows.push(cells);
    }
  }

  const lines: Array<{ text: string; bold: boolean }> = [
    { text: title, bold: true },
    ...metaLines.map((m) => ({ text: m, bold: false })),
    { text: '-'.repeat(90), bold: false },
  ];

  const colWidths = parsedRows[0]?.map((_, idx) => {
    const maxLen = Math.max(...parsedRows.map((r) => (r[idx] ?? '').length), 6);
    return Math.min(maxLen, 22);
  }) ?? [];

  for (let i = 0; i < parsedRows.length; i += 1) {
    const formatted = parsedRows[i]
      .map((cell, idx) => cell.slice(0, colWidths[idx]).padEnd(colWidths[idx] + 2, ' '))
      .join('');
    lines.push({
      text: formatted,
      bold: i === 0 || i === parsedRows.length - 1,
    });
  }

  const linesPerPage = 44;
  const pages: Array<Array<{ text: string; bold: boolean }>> = [];
  for (let i = 0; i < lines.length; i += linesPerPage) {
    pages.push(lines.slice(i, i + linesPerPage));
  }
  if (pages.length === 0) pages.push([{ text: title, bold: true }]);

  const objects: string[] = [];
  // 1: Catalog, 2: Pages, 3: Font F1 (Courier), 4: Font F2 (Courier-Bold)
  const pageObjIds: number[] = [];
  const nextIdStart = 5;

  for (let p = 0; p < pages.length; p += 1) {
    const pageObjId = nextIdStart + p * 2;
    const contentObjId = pageObjId + 1;
    pageObjIds.push(pageObjId);

    const streamOps: string[] = ['BT'];
    let y = 760;
    for (const line of pages[p]) {
      const font = line.bold ? '/F2' : '/F1';
      streamOps.push(`${font} 9 Tf 1 0 0 1 36 ${y} Tm (${escapePdfText(line.text)}) Tj`);
      y -= 15;
    }
    streamOps.push('ET');
    const streamStr = streamOps.join('\n');

    objects[pageObjId] =
      `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj\n`;
    objects[contentObjId] =
      `${contentObjId} 0 obj\n<< /Length ${Buffer.byteLength(streamStr, 'ascii')} >>\nstream\n${streamStr}\nendstream\nendobj\n`;
  }

  objects[1] = '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n';
  objects[2] = `2 0 obj\n<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageObjIds.length} >>\nendobj\n`;
  objects[3] = '3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>\nendobj\n';
  objects[4] = '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold >>\nendobj\n';

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (let id = 1; id < objects.length; id += 1) {
    offsets[id] = Buffer.byteLength(pdf, 'ascii');
    pdf += objects[id];
  }
  const xrefOffset = Buffer.byteLength(pdf, 'ascii');
  pdf += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let id = 1; id < objects.length; id += 1) {
    pdf += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  return Buffer.from(pdf, 'ascii');
}
