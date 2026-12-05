import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer, type Server as HttpServer } from 'node:http';
import { createServer as createTcpServer, type Server as TcpServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeEscPosToHtml, decodeEscPosToText } from './decoder.js';

export interface VirtualPrinterDefinition {
  label: string;
  tcpPort: number;
  paperWidth?: 58 | 80;
  offline?: boolean;
  slowMs?: number;
  paperOut?: boolean;
}

export interface VirtualPrinterOptions {
  tcpPort?: number;
  webPort?: number;
  paperWidth?: 58 | 80;
  outputDir?: string;
  offline?: boolean;
  slowMs?: number;
  paperOut?: boolean;
  printers?: VirtualPrinterDefinition[];
}

export interface VirtualPrinterHandle {
  tcpPort: number;
  tcpPorts: Record<string, number>;
  webPort: number;
  close: () => Promise<void>;
}

interface SlipSummary {
  base: string;
  htmlUrl: string;
  txtUrl: string;
  isKot: boolean;
  isCancelled: boolean;
}

interface PrinterRuntime {
  label: string;
  safeLabel: string;
  tcpPort: number;
  paperWidth: 58 | 80;
  offline: boolean;
  slowMs: number;
  paperOut: boolean;
  dir: string;
  tcpServer: TcpServer | null;
}

function defaultOutputDir(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  return resolve(here, '..', 'output');
}

function sanitizeLabel(label: string): string {
  const cleaned = label.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_');
  return cleaned || 'printer';
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function listSlipsForPrinter(p: PrinterRuntime): SlipSummary[] {
  const files = readdirSync(p.dir)
    .filter((f) => f.endsWith('.html'))
    .sort()
    .reverse()
    .slice(0, 20);

  return files.map((f) => {
    const base = f.replace(/\.html$/, '');
    let isKot = false;
    let isCancelled = false;
    try {
      const txt = readFileSync(join(p.dir, `${base}.txt`), 'utf8');
      isKot = txt.includes('KOT #');
      isCancelled = txt.includes('*** CANCELLED ***');
    } catch {
      // ignore missing txt
    }
    return {
      base,
      htmlUrl: `/receipts/${encodeURIComponent(p.safeLabel)}/${encodeURIComponent(f)}`,
      txtUrl: `/receipts/${encodeURIComponent(p.safeLabel)}/${encodeURIComponent(`${base}.txt`)}`,
      isKot,
      isCancelled,
    };
  });
}

export async function startVirtualPrinter(
  options: VirtualPrinterOptions = {},
): Promise<VirtualPrinterHandle> {
  const webPort = options.webPort ?? 9200;
  const defaultWidth: 58 | 80 = options.paperWidth === 58 ? 58 : 80;
  const outputDir = options.outputDir ?? defaultOutputDir();

  const printerDefs: VirtualPrinterDefinition[] =
    options.printers && options.printers.length > 0
      ? options.printers
      : [
          {
            label: 'receipt',
            tcpPort: options.tcpPort ?? 9100,
            paperWidth: defaultWidth,
            offline: Boolean(options.offline),
            slowMs: options.slowMs ?? 0,
            paperOut: Boolean(options.paperOut),
          },
        ];

  const runtimes: PrinterRuntime[] = [];

  for (const def of printerDefs) {
    const safeLabel = sanitizeLabel(def.label);
    const printerDir = join(outputDir, safeLabel);
    mkdirSync(printerDir, { recursive: true });

    const paperWidth: 58 | 80 = (def.paperWidth ?? defaultWidth) === 58 ? 58 : 80;
    const offline = Boolean(def.offline);
    const slowMs = def.slowMs ?? 0;
    const paperOut = Boolean(def.paperOut);

    let jobCounter = 0;
    const saveJob = (raw: Buffer) => {
      if (raw.length === 0) {
        return;
      }
      jobCounter += 1;
      const stamp = `${new Date().toISOString().replace(/[:.]/g, '-')}-${String(jobCounter).padStart(3, '0')}`;
      const txt = decodeEscPosToText(raw, paperWidth);
      const html = decodeEscPosToHtml(raw, paperWidth);

      writeFileSync(join(printerDir, `${stamp}.bin`), raw);
      writeFileSync(join(printerDir, `${stamp}.txt`), txt, 'utf8');
      writeFileSync(join(printerDir, `${stamp}.html`), html, 'utf8');

      const lineCount = txt.split('\n').length;
      const kindTag = txt.includes('*** CANCELLED ***')
        ? 'CANCELLED '
        : txt.includes('KOT #')
          ? 'KOT '
          : '';
      console.log(
        `[${new Date().toLocaleTimeString('en-IN')}] [${def.label}] ${kindTag}#${jobCounter} (${raw.length} bytes, ${lineCount} lines) -> output/${safeLabel}/${stamp}.txt`,
      );
    };

    let tcpServer: TcpServer | null = null;
    if (!offline) {
      tcpServer = createTcpServer({ pauseOnConnect: slowMs > 0 }, (socket) => {
        const chunks: Buffer[] = [];

        const attachListeners = () => {
          socket.on('data', (chunk) => {
            chunks.push(Buffer.from(chunk));
          });

          if (paperOut) {
            return;
          }

          socket.on('end', () => {
            saveJob(Buffer.concat(chunks));
            socket.end();
          });
        };

        if (slowMs > 0) {
          setTimeout(() => {
            if (!socket.destroyed) {
              attachListeners();
              socket.resume();
            }
          }, slowMs);
        } else {
          attachListeners();
        }
      });

      await new Promise<void>((resolveListen, rejectListen) => {
        tcpServer?.once('error', rejectListen);
        tcpServer?.listen(def.tcpPort, '127.0.0.1', () => resolveListen());
      });
    }

    runtimes.push({
      label: def.label,
      safeLabel,
      tcpPort: def.tcpPort,
      paperWidth,
      offline,
      slowMs,
      paperOut,
      dir: printerDir,
      tcpServer,
    });
  }

  const runtimeBySafeLabel = new Map(runtimes.map((r) => [r.safeLabel, r]));

  const httpServer: HttpServer = createHttpServer((req, res) => {
    const reqUrl = new URL(req.url ?? '/', `http://localhost:${webPort}`);

    if (reqUrl.pathname === '/api/slips') {
      const payload = runtimes.map((p) => ({
        label: p.label,
        safeLabel: p.safeLabel,
        tcpPort: p.tcpPort,
        paperWidth: p.paperWidth,
        offline: p.offline,
        slowMs: p.slowMs,
        paperOut: p.paperOut,
        slips: listSlipsForPrinter(p),
      }));
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(payload));
      return;
    }

    if (reqUrl.pathname.startsWith('/receipts/')) {
      const rest = reqUrl.pathname.slice('/receipts/'.length);
      const parts = rest.split('/');
      if (parts.length !== 2) {
        res.writeHead(400);
        res.end('Invalid receipt path');
        return;
      }
      const [labelSeg, fileName] = parts.map((s) => decodeURIComponent(s));
      const printer = runtimeBySafeLabel.get(labelSeg);
      if (!printer || !/^[a-zA-Z0-9._-]+\.(html|txt|bin)$/.test(fileName)) {
        res.writeHead(400);
        res.end('Invalid filename');
        return;
      }
      const filePath = join(printer.dir, fileName);
      try {
        const content = readFileSync(filePath);
        const contentType = fileName.endsWith('.html')
          ? 'text/html; charset=utf-8'
          : fileName.endsWith('.txt')
            ? 'text/plain; charset=utf-8'
            : 'application/octet-stream';
        res.writeHead(200, { 'Content-Type': contentType });
        res.end(content);
      } catch {
        res.writeHead(404);
        res.end('Not found');
      }
      return;
    }

    const columnsHtml = runtimes
      .map((p) => {
        const slips = listSlipsForPrinter(p);
        const statusBadges = [
          p.offline ? 'OFFLINE' : `:${p.tcpPort}`,
          p.slowMs > 0 ? `SLOW ${p.slowMs}ms` : null,
          p.paperOut ? 'PAPER-OUT' : null,
          `${p.paperWidth}mm`,
        ]
          .filter(Boolean)
          .join(' · ');

        const cardsHtml =
          slips.length === 0
            ? '<p class="empty">No slips printed yet.</p>'
            : slips
                .map((s) => {
                  const cardClasses = [
                    'slip-card',
                    s.isKot ? 'slip-kot' : '',
                    s.isCancelled ? 'slip-cancelled' : '',
                  ]
                    .filter(Boolean)
                    .join(' ');
                  return `<div class="${cardClasses}">
                    <div class="slip-head">
                      <span>${escapeHtml(s.base)}</span>
                      <span class="slip-tags">
                        ${s.isKot ? '<span class="tag tag-kot">KOT</span>' : ''}
                        ${s.isCancelled ? '<span class="tag tag-cancel">CANCELLED</span>' : ''}
                        <a href="${s.txtUrl}" target="_blank">txt</a>
                      </span>
                    </div>
                    <iframe class="${s.isKot ? 'frame-kot' : 'frame-receipt'}" src="${s.htmlUrl}"></iframe>
                  </div>`;
                })
                .join('\n');

        return `<section class="printer-col" data-printer="${escapeHtml(p.safeLabel)}">
          <header class="printer-head">
            <h2>${escapeHtml(p.label)}</h2>
            <span class="meta">${escapeHtml(statusBadges)}</span>
          </header>
          <div class="slips">${cardsHtml}</div>
        </section>`;
      })
      .join('\n');

    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>Virtual Printers Preview</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: system-ui, sans-serif; margin: 0; background: #f3f4f6; color: #111827; }
    .topbar { background: #111827; color: #fff; padding: 12px 20px; display: flex; justify-content: space-between; align-items: center; }
    .topbar h1 { margin: 0; font-size: 16px; }
    .topbar span { font-size: 12px; color: #9ca3af; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(360px, 1fr)); gap: 16px; padding: 16px; align-items: start; }
    .printer-col { background: #fff; border: 1px solid #e5e7eb; border-radius: 8px; overflow: hidden; }
    .printer-head { padding: 12px 14px; border-bottom: 1px solid #e5e7eb; display: flex; justify-content: space-between; align-items: center; background: #f9fafb; }
    .printer-head h2 { margin: 0; font-size: 15px; text-transform: uppercase; letter-spacing: 0.04em; }
    .meta { font-size: 12px; color: #4b5563; }
    .slips { padding: 12px; display: flex; flex-direction: column; gap: 12px; max-height: calc(100vh - 120px); overflow-y: auto; }
    .empty { color: #6b7280; font-size: 13px; margin: 8px 0; }
    .slip-card { border: 1px solid #d1d5db; border-radius: 6px; overflow: hidden; background: #fff; }
    .slip-card.slip-cancelled { border: 2px solid #dc2626; background: #fef2f2; }
    .slip-head { padding: 6px 10px; font-size: 12px; background: #f3f4f6; border-bottom: 1px solid #e5e7eb; display: flex; justify-content: space-between; align-items: center; }
    .slip-cancelled .slip-head { background: #fee2e2; color: #991b1b; }
    .slip-tags { display: flex; gap: 6px; align-items: center; }
    .tag { font-size: 10px; font-weight: 700; padding: 2px 6px; border-radius: 4px; }
    .tag-kot { background: #dbeafe; color: #1e40af; }
    .tag-cancel { background: #dc2626; color: #fff; }
    iframe { width: 100%; border: none; display: block; background: transparent; }
    .frame-receipt { height: 320px; }
    .frame-kot { height: 420px; }
  </style>
</head>
<body>
  <div class="topbar">
    <h1>Virtual Printers</h1>
    <span>Auto-refreshing every 2s · Newest first</span>
  </div>
  <div class="grid" id="printer-grid">${columnsHtml}</div>
  <script>
    let lastSignature = '';
    setInterval(async () => {
      try {
        const res = await fetch('/api/slips');
        if (!res.ok) return;
        const data = await res.json();
        const sig = JSON.stringify(data.map((p) => [p.safeLabel, p.slips.map((s) => s.base)]));
        if (lastSignature && sig !== lastSignature) {
          window.location.reload();
        }
        lastSignature = sig;
      } catch {}
    }, 2000);
  </script>
</body>
</html>`;

    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    httpServer.once('error', rejectListen);
    httpServer.listen(webPort, '127.0.0.1', () => resolveListen());
  });

  const tcpPorts: Record<string, number> = {};
  for (const r of runtimes) {
    tcpPorts[r.label] = r.tcpPort;
  }

  return {
    tcpPort: runtimes[0].tcpPort,
    tcpPorts,
    webPort,
    close: async () => {
      await new Promise<void>((r) => httpServer.close(() => r()));
      for (const r of runtimes) {
        if (r.tcpServer) {
          await new Promise<void>((done) => r.tcpServer?.close(() => done()));
        }
      }
    },
  };
}
