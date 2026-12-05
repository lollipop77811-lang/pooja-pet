import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { decodeEscPosToHtml } from './decoder.js';
import { parseArgs } from './index.js';
import { startVirtualPrinter } from './server.js';

function sendTcp(port: number, payload: Buffer): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = createConnection({ host: '127.0.0.1', port }, () => {
      socket.end(payload);
    });
    socket.on('error', reject);
    socket.on('close', () => resolve());
  });
}

describe('virtual-printer multi-printer & KOT preview', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs) {
      rmSync(dir, { recursive: true, force: true });
    }
    tempDirs.length = 0;
  });

  it('parses multiple --printer flags and per-printer fault flags', () => {
    const parsed = parseArgs([
      '--printer',
      'receipt:9100',
      '--printer',
      'tandoor:9101',
      '--printer',
      'bar:9102',
      '--offline',
      'tandoor',
      '--slow',
      'bar:500',
      '--paper-out',
      'bar',
    ]);

    expect(parsed.printers).toHaveLength(3);
    expect(parsed.printers[0]).toMatchObject({ label: 'receipt', tcpPort: 9100 });
    expect(parsed.printers[1]).toMatchObject({
      label: 'tandoor',
      tcpPort: 9101,
      offline: true,
    });
    expect(parsed.printers[2]).toMatchObject({
      label: 'bar',
      tcpPort: 9102,
      slowMs: 500,
      paperOut: true,
    });
  });

  it('receives on multiple ports, saves per-printer folders, and highlights KOT / CANCELLED in preview', async () => {
    const outDir = mkdtempSync(join(tmpdir(), 'vp-multi-'));
    tempDirs.push(outDir);

    const handle = await startVirtualPrinter({
      webPort: 19200,
      outputDir: outDir,
      printers: [
        { label: 'receipt', tcpPort: 19100 },
        { label: 'tandoor', tcpPort: 19101 },
      ],
    });

    try {
      const kotPayload = Buffer.from(
        '\x1b@TANDOOR\nKOT #1\n*** CANCELLED ***\n2 x Paneer Tikka\n\n\x1dVB\x00',
        'ascii',
      );
      const receiptPayload = Buffer.from('\x1b@Tax Invoice\nGRAND TOTAL Rs.210.00\n\n\x1dVB\x00', 'ascii');

      await sendTcp(19100, receiptPayload);
      await sendTcp(19101, kotPayload);

      // Give filesystem writes a moment to flush after socket close
      await new Promise((r) => setTimeout(r, 80));

      expect(readdirSync(join(outDir, 'receipt')).some((f) => f.endsWith('.bin'))).toBe(true);
      expect(readdirSync(join(outDir, 'tandoor')).some((f) => f.endsWith('.bin'))).toBe(true);

      const res = await fetch('http://127.0.0.1:19200/');
      const html = await res.text();
      expect(html).toContain('data-printer="receipt"');
      expect(html).toContain('data-printer="tandoor"');
      expect(html).toContain('slip-kot');
      expect(html).toContain('slip-cancelled');

      const kotHtml = decodeEscPosToHtml(kotPayload, 80);
      expect(kotHtml).toContain('paper kot cancelled');
    } finally {
      await handle.close();
    }
  });
});
