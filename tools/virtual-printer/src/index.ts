import { startVirtualPrinter } from './server.js';

function parseArgs(argv: string[]) {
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

  const tcpPort = getNum('--port', 9100);
  const webPort = getNum('--web-port', 9200);
  const widthArg = getNum('--width', 80);
  const paperWidth: 58 | 80 = widthArg === 58 ? 58 : 80;
  const offline = argv.includes('--offline');
  const slowMs = getNum('--slow', 0);
  const paperOut = argv.includes('--paper-out');

  return { tcpPort, webPort, paperWidth, offline, slowMs, paperOut };
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  const handle = await startVirtualPrinter(opts);

  console.log(
    `Virtual Printer running (${opts.paperWidth}mm) | TCP: ${opts.offline ? 'OFFLINE' : `127.0.0.1:${handle.tcpPort}`} | Preview: http://localhost:${handle.webPort}`,
  );

  const shutdown = async () => {
    await handle.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

main().catch((err: unknown) => {
  console.error('Virtual printer failed:', err);
  process.exit(1);
});
