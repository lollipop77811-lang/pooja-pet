import { appendFileSync, existsSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { dirname } from 'node:path';

export class RotatingLogger {
  constructor(
    private readonly logPath: string,
    private readonly maxBytes = 5 * 1024 * 1024,
    private readonly maxFiles = 3,
  ) {
    mkdirSync(dirname(logPath), { recursive: true });
  }

  info(message: string): void {
    this.write('INFO', message);
  }

  error(message: string): void {
    this.write('ERROR', message);
  }

  private write(level: 'INFO' | 'ERROR', message: string): void {
    const line = `[${new Date().toISOString()}] [${level}] ${message}`;
    if (level === 'ERROR') {
      console.error(line);
    } else {
      console.log(line);
    }

    try {
      this.rotateIfNeeded();
      appendFileSync(this.logPath, `${line}\n`, 'utf8');
    } catch {
      // Ignore file logging failure so printing is never blocked by disk issues
    }
  }

  private rotateIfNeeded(): void {
    if (!existsSync(this.logPath)) {
      return;
    }
    const size = statSync(this.logPath).size;
    if (size < this.maxBytes) {
      return;
    }
    for (let i = this.maxFiles - 1; i >= 1; i--) {
      const src = i === 1 ? this.logPath : `${this.logPath}.${i - 1}`;
      const dst = `${this.logPath}.${i}`;
      if (existsSync(src)) {
        renameSync(src, dst);
      }
    }
  }
}
