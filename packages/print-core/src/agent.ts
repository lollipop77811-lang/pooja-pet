import { WebSocket } from 'ws';
import type { PrintAgentConfig } from './config.js';
import type { RotatingLogger } from './logger.js';
import { sendToLanPrinter, sendToWindowsRawPrinter } from './printer-transport.js';

export interface PrintJobMessage {
  type: 'PRINT_JOB';
  job: {
    id: string;
    kind: string;
    payloadBase64: string;
    printer: {
      id: string;
      name: string;
      connection: 'LAN' | 'AGENT_USB' | 'BROWSER';
      host: string | null;
      port: number;
      paperWidth: number;
    };
  };
}

export class PrintAgent {
  private ws: WebSocket | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private stopped = false;
  private backoffMs = 1_000;
  private readonly maxBackoffMs = 30_000;

  constructor(
    private readonly config: PrintAgentConfig,
    private readonly logger: Pick<RotatingLogger, 'info' | 'error'>,
    private readonly onStopped?: (reason: string) => void,
  ) {}

  start(): void {
    this.stopped = false;
    this.connect();
  }

  stop(reason = 'Stopped by caller'): void {
    this.stopped = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      this.ws.close(1000, reason);
      this.ws = null;
    }
    this.logger.info(`Agent stopped: ${reason}`);
    this.onStopped?.(reason);
  }

  isStopped(): boolean {
    return this.stopped;
  }

  private buildWsUrl(): string {
    const base = this.config.apiUrl.replace(/^http/i, 'ws').replace(/\/+$/, '');
    return `${base}/ws/print-agent?token=${encodeURIComponent(this.config.token)}`;
  }

  private connect(): void {
    if (this.stopped) {
      return;
    }

    const wsUrl = this.buildWsUrl();
    this.logger.info(`Connecting to ${this.config.apiUrl} as "${this.config.name}"...`);

    const ws = new WebSocket(wsUrl);
    this.ws = ws;

    ws.on('open', () => {
      this.backoffMs = 1_000;
      this.logger.info('Connected to print server.');
    });

    ws.on('message', (data) => {
      void this.handleMessage(data.toString());
    });

    ws.on('close', (code, reasonBuf) => {
      const reason = reasonBuf.toString() || `code ${code}`;
      if (code === 4001) {
        this.logger.error(`Device token rejected or revoked (${reason}). Stopping agent.`);
        this.stop('Device token revoked');
        return;
      }
      if (!this.stopped) {
        this.logger.info(`Disconnected (${reason}). Reconnecting in ${this.backoffMs}ms...`);
        this.scheduleReconnect();
      }
    });

    ws.on('error', (err) => {
      this.logger.error(`WebSocket error: ${err.message}`);
    });
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer) {
      return;
    }
    const delay = this.backoffMs;
    this.backoffMs = Math.min(this.maxBackoffMs, this.backoffMs * 2);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  private async handleMessage(raw: string): Promise<void> {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return;
    }

    const msg = parsed as Record<string, unknown>;
    if (msg.type === 'REVOKED') {
      this.stop('Device token revoked');
      return;
    }

    if (msg.type !== 'PRINT_JOB') {
      return;
    }

    const { job } = msg as unknown as PrintJobMessage;
    const rawBytes = Buffer.from(job.payloadBase64, 'base64');

    try {
      if (job.printer.connection === 'LAN') {
        if (!job.printer.host) {
          throw new Error(`LAN printer "${job.printer.name}" is missing host`);
        }
        await sendToLanPrinter(job.printer.host, job.printer.port, rawBytes, 5_000);
      } else if (job.printer.connection === 'AGENT_USB') {
        await sendToWindowsRawPrinter(job.printer.name, rawBytes);
      } else {
        throw new Error(
          `Printer connection "${job.printer.connection}" is not supported by print agent`,
        );
      }

      this.logger.info(`Printed job ${job.id} (${job.kind}) to ${job.printer.name}`);
      this.sendResult(job.id, 'PRINTED');
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      this.logger.error(`Failed job ${job.id}: ${errorMsg}`);
      this.sendResult(job.id, 'FAILED', errorMsg);
    }
  }

  private sendResult(
    jobId: string,
    status: 'PRINTED' | 'FAILED',
    error?: string,
  ): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return;
    }
    this.ws.send(
      JSON.stringify({
        type: 'JOB_RESULT',
        jobId,
        status,
        ...(error ? { error } : {}),
      }),
    );
  }
}
