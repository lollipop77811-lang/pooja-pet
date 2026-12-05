import { startVirtualPrinter, type VirtualPrinterDefinition } from './server.js';

export interface ParsedCliOptions {
  webPort: number;
  paperWidth: 58 | 80;
  printers: VirtualPrinterDefinition[];
}

export function parseArgs(argv: string[]): ParsedCliOptions {
  const getNum = (flag: string, fallback: number): number => {
    const idx = argv.indexOf(flag);
    if (idx !== -1 && idx + 1 < argv.length) {
      const parsed = Number(argv[idx + 1]);
      if (Number.isFinite(parsed) && parsed >= 0) {
        return parsed;
      }
    }
    return fallback;
  };

  const webPort = getNum('--web-port', 9200);
  const widthArg = getNum('--width', 80);
  const paperWidth: 58 | 80 = widthArg === 58 ? 58 : 80;

  const printers: VirtualPrinterDefinition[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--printer' && i + 1 < argv.length) {
      const spec = argv[i + 1];
      const colonIdx = spec.lastIndexOf(':');
      if (colonIdx > 0) {
        const label = spec.slice(0, colonIdx).trim();
        const port = Number(spec.slice(colonIdx + 1));
        if (label && Number.isInteger(port) && port > 0) {
          printers.push({ label, tcpPort: port, paperWidth });
        }
      }
      i += 1;
    }
  }

  if (printers.length === 0) {
    printers.push({
      label: 'receipt',
      tcpPort: getNum('--port', 9100),
      paperWidth,
    });
  }

  const byLabel = new Map(printers.map((p) => [p.label.toLowerCase(), p]));

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--offline') {
      const next = argv[i + 1];
      if (next && !next.startsWith('--') && byLabel.has(next.toLowerCase())) {
        byLabel.get(next.toLowerCase())!.offline = true;
        i += 1;
      } else {
        for (const p of printers) p.offline = true;
      }
    } else if (token === '--paper-out') {
      const next = argv[i + 1];
      if (next && !next.startsWith('--') && byLabel.has(next.toLowerCase())) {
        byLabel.get(next.toLowerCase())!.paperOut = true;
        i += 1;
      } else {
        for (const p of printers) p.paperOut = true;
      }
    } else if (token === '--slow' && i + 1 < argv.length) {
      const next = argv[i + 1];
      const colonIdx = next.lastIndexOf(':');
      if (colonIdx > 0) {
        const label = next.slice(0, colonIdx).toLowerCase();
        const ms = Number(next.slice(colonIdx + 1));
        if (byLabel.has(label) && Number.isFinite(ms) && ms >= 0) {
          byLabel.get(label)!.slowMs = ms;
        }
      } else {
        const ms = Number(next);
        if (Number.isFinite(ms) && ms >= 0) {
          for (const p of printers) p.slowMs = ms;
        }
      }
      i += 1;
    }
  }

  return { webPort, paperWidth, printers };
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  const handle = await startVirtualPrinter(opts);

  for (const p of opts.printers) {
    console.log(
      `Virtual Printer [${p.label}] (${p.paperWidth ?? opts.paperWidth}mm) | TCP: ${
        p.offline ? 'OFFLINE' : `127.0.0.1:${p.tcpPort}`
      }`,
    );
  }
  console.log(`Preview UI: http://localhost:${handle.webPort}`);

  const shutdown = async () => {
    await handle.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

const isEntry =
  process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop() ?? '');

if (isEntry) {
  main().catch((err: unknown) => {
    console.error('Virtual printer failed:', err);
    process.exit(1);
  });
}
