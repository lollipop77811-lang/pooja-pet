import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer, type Server as HttpServer } from 'node:http';
import { createServer as createTcpServer, type Server as TcpServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeEscPosToHtml, decodeEscPosToText } from './decoder.js';

export interface VirtualPrinterOptions {
  tcpPort?: number;
  webPort?: number;
  paperWidth?: 58 | 80;
  outputDir?: string;
  offline?: boolean;
  slowMs?: number;
  paperOut?: boolean;
}

export interface VirtualPrinterHandle {
  tcpPort: number;
  webPort: number;
  close: () => Promise<void>;
}

function defaultOutputDir(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  return resolve(here, '..', 'output');
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export async function startVirtualPrinter(
  options: VirtualPrinterOptions = {},
): Promise<VirtualPrinterHandle> {
  const tcpPort = options.tcpPort ?? 9100;
  const webPort = options.webPort ?? 9200;
  const paperWidth: 58 | 80 = options.paperWidth === 58 ? 58 : 80;
  const outputDir = options.outputDir ?? defaultOutputDir();
  const offline = Boolean(options.offline);
  const slowMs = options.slowMs ?? 0;
  const paperOut = Boolean(options.paperOut);

  mkdirSync(outputDir, { recursive: true });

  let jobCounter = 0;

  const saveJob = (raw: Buffer) => {
    if (raw.length === 0) {
      return;
    }
    jobCounter += 1;
    const stamp = `${new Date().toISOString().replace(/[:.]/g, '-')}-${String(jobCounter).padStart(3, '0')}`;
    const txt = decodeEscPosToText(raw, paperWidth);
    const html = decodeEscPosToHtml(raw, paperWidth);

    writeFileSync(join(outputDir, `${stamp}.bin`), raw);
    writeFileSync(join(outputDir, `${stamp}.txt`), txt, 'utf8');
    writeFileSync(join(outputDir, `${stamp}.html`), html, 'utf8');

    const lineCount = txt.split('\n').length;
    console.log(
      `[${new Date().toLocaleTimeString('en-IN')}] Receipt #${jobCounter} (${raw.length} bytes, ${lineCount} lines) -> output/${stamp}.txt`,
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
          // Simulate paper-out stall: accept connection and hold without finishing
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
      tcpServer?.listen(tcpPort, '127.0.0.1', () => resolveListen());
    });
  }

  const httpServer: HttpServer = createHttpServer((req, res) => {
    const reqUrl = new URL(req.url ?? '/', `http://localhost:${webPort}`);

    if (reqUrl.pathname.startsWith('/receipts/')) {
      const fileName = reqUrl.pathname.slice('/receipts/'.length);
      if (!/^[a-zA-Z0-9._-]+\.(html|txt|bin)$/.test(fileName)) {
        res.writeHead(400);
        res.end('Invalid filename');
        return;
      }
      const filePath = join(outputDir, fileName);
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

    const files = readdirSync(outputDir)
      .filter((f) => f.endsWith('.html'))
      .sort()
      .reverse()
      .slice(0, 30);

    const listItems =
      files.length === 0
        ? '<li>No receipts printed yet.</li>'
        : files
            .map((f) => {
              const base = f.replace(/\.html$/, '');
              return `<li><a href="/receipts/${escapeHtml(f)}" target="preview">${escapeHtml(base)}</a> (<a href="/receipts/${escapeHtml(base)}.txt" target="preview">txt</a>)</li>`;
            })
            .join('\n');

    const statusBadges = [
      offline ? 'OFFLINE (refusing connections)' : `TCP 127.0.0.1:${tcpPort}`,
      slowMs > 0 ? `SLOW (${slowMs}ms)` : null,
      paperOut ? 'PAPER-OUT (stalling)' : null,
      `${paperWidth}mm`,
    ]
      .filter(Boolean)
      .join(' | ');

    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>Virtual Receipt Printer</title>
  <style>
    body { font-family: system-ui, sans-serif; margin: 0; display: grid; grid-template-columns: 320px 1fr; height: 100vh; }
    aside { border-right: 1px solid #e5e7eb; padding: 16px; overflow-y: auto; }
    main { padding: 16px; background: #f3f4f6; }
    iframe { width: 100%; height: 100%; border: none; background: transparent; }
    .meta { font-size: 12px; color: #4b5563; margin-bottom: 12px; }
    ul { padding-left: 18px; font-size: 13px; }
    li { margin-bottom: 6px; }
  </style>
</head>
<body>
  <aside>
    <h2>Virtual Printer</h2>
    <div class="meta">${escapeHtml(statusBadges)}</div>
    <ul>${listItems}</ul>
  </aside>
  <main>
    <iframe name="preview" src="${files[0] ? `/receipts/${escapeHtml(files[0])}` : 'about:blank'}"></iframe>
  </main>
</body>
</html>`;

    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    httpServer.once('error', rejectListen);
    httpServer.listen(webPort, '127.0.0.1', () => resolveListen());
  });

  return {
    tcpPort,
    webPort,
    close: async () => {
      await new Promise<void>((r) => httpServer.close(() => r()));
      if (tcpServer) {
        await new Promise<void>((r) => tcpServer?.close(() => r()));
      }
    },
  };
}
