import { Socket } from 'node:net';

export function sendToLanPrinter(
  host: string,
  port: number,
  rawBytes: Buffer,
  timeoutMs = 5_000,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = new Socket();
    let settled = false;

    const finish = (err?: Error) => {
      if (settled) {
        return;
      }
      settled = true;
      socket.destroy();
      if (err) {
        reject(err);
      } else {
        resolve();
      }
    };

    socket.setTimeout(timeoutMs);

    socket.once('timeout', () => {
      finish(new Error(`TCP printer timeout after ${timeoutMs}ms (${host}:${port})`));
    });

    socket.once('error', (err) => {
      finish(err);
    });

    socket.connect(port, host, () => {
      socket.write(rawBytes, (writeErr) => {
        if (writeErr) {
          finish(writeErr);
          return;
        }
        socket.end(() => {
          finish();
        });
      });
    });
  });
}
