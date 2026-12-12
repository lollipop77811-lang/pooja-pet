import { execFile } from 'node:child_process';
import { unlinkSync, writeFileSync } from 'node:fs';
import { Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface WindowsPrinterInfo {
  name: string;
  driverName: string;
  portName: string;
  isDefault: boolean;
}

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

const RAW_PRINTER_CS = `
using System;
using System.IO;
using System.Runtime.InteropServices;

public class RawPrinterHelper {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public class DOCINFOA {
    [MarshalAs(UnmanagedType.LPWStr)] public string pDocName;
    [MarshalAs(UnmanagedType.LPWStr)] public string pOutputFile;
    [MarshalAs(UnmanagedType.LPWStr)] public string pDataType;
  }
  [DllImport("winspool.Drv", EntryPoint = "OpenPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
  public static extern bool OpenPrinter(string szPrinter, out IntPtr hPrinter, IntPtr pd);
  [DllImport("winspool.Drv", EntryPoint = "ClosePrinter", SetLastError = true)]
  public static extern bool ClosePrinter(IntPtr hPrinter);
  [DllImport("winspool.Drv", EntryPoint = "StartDocPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
  public static extern bool StartDocPrinter(IntPtr hPrinter, Int32 level, [In] DOCINFOA di);
  [DllImport("winspool.Drv", EntryPoint = "EndDocPrinter", SetLastError = true)]
  public static extern bool EndDocPrinter(IntPtr hPrinter);
  [DllImport("winspool.Drv", EntryPoint = "StartPagePrinter", SetLastError = true)]
  public static extern bool StartPagePrinter(IntPtr hPrinter);
  [DllImport("winspool.Drv", EntryPoint = "EndPagePrinter", SetLastError = true)]
  public static extern bool EndPagePrinter(IntPtr hPrinter);
  [DllImport("winspool.Drv", EntryPoint = "WritePrinter", SetLastError = true)]
  public static extern bool WritePrinter(IntPtr hPrinter, IntPtr pBytes, Int32 dwCount, out Int32 dwWritten);

  public static void SendFile(string printerName, string filePath) {
    byte[] bytes = File.ReadAllBytes(filePath);
    IntPtr hPrinter;
    if (!OpenPrinter(printerName, out hPrinter, IntPtr.Zero)) {
      throw new Exception("OpenPrinter failed with Win32 error " + Marshal.GetLastWin32Error());
    }
    try {
      DOCINFOA di = new DOCINFOA();
      di.pDocName = "Pooja POS Receipt";
      di.pDataType = "RAW";
      if (!StartDocPrinter(hPrinter, 1, di)) {
        throw new Exception("StartDocPrinter failed with Win32 error " + Marshal.GetLastWin32Error());
      }
      try {
        if (!StartPagePrinter(hPrinter)) {
          throw new Exception("StartPagePrinter failed");
        }
        try {
          IntPtr pUnmanagedBytes = Marshal.AllocCoTaskMem(bytes.Length);
          try {
            Marshal.Copy(bytes, 0, pUnmanagedBytes, bytes.Length);
            int written;
            if (!WritePrinter(hPrinter, pUnmanagedBytes, bytes.Length, out written)) {
              throw new Exception("WritePrinter failed with Win32 error " + Marshal.GetLastWin32Error());
            }
          } finally {
            Marshal.FreeCoTaskMem(pUnmanagedBytes);
          }
        } finally {
          EndPagePrinter(hPrinter);
        }
      } finally {
        EndDocPrinter(hPrinter);
      }
    } finally {
      ClosePrinter(hPrinter);
    }
  }
}
`;

export async function sendToWindowsRawPrinter(
  printerName: string,
  rawBytes: Buffer,
): Promise<void> {
  if (process.platform !== 'win32') {
    throw new Error('Windows RAW spooler printing is only supported on Windows');
  }
  const cleanName = printerName.trim();
  if (!cleanName) {
    throw new Error('Windows printer name is required for RAW USB printing');
  }

  const tmpFile = join(
    tmpdir(),
    `pooja-pos-raw-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.bin`,
  );
  writeFileSync(tmpFile, rawBytes);
  try {
    const escapedName = cleanName.replace(/'/g, "''");
    const escapedPath = tmpFile.replace(/'/g, "''");
    const psScript = `
Add-Type -TypeDefinition @'
${RAW_PRINTER_CS}
'@
[RawPrinterHelper]::SendFile('${escapedName}', '${escapedPath}')
`;
    await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psScript],
      { windowsHide: true, timeout: 15_000 },
    );
  } finally {
    try {
      unlinkSync(tmpFile);
    } catch {
      // Ignore cleanup failure
    }
  }
}

export async function listWindowsPrinters(): Promise<WindowsPrinterInfo[]> {
  if (process.platform !== 'win32') {
    return [];
  }
  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        'Get-Printer | Select-Object Name,DriverName,PortName,Default | ConvertTo-Json -Compress',
      ],
      { windowsHide: true, timeout: 10_000 },
    );
    const trimmed = stdout.trim();
    if (!trimmed) return [];
    const parsed = JSON.parse(trimmed) as
      | { Name?: string; DriverName?: string; PortName?: string; Default?: boolean }
      | Array<{ Name?: string; DriverName?: string; PortName?: string; Default?: boolean }>;
    const list = Array.isArray(parsed) ? parsed : [parsed];
    return list
      .filter((p) => typeof p.Name === 'string' && p.Name.length > 0)
      .map((p) => ({
        name: p.Name!,
        driverName: p.DriverName ?? '',
        portName: p.PortName ?? '',
        isDefault: Boolean(p.Default),
      }));
  } catch {
    return [];
  }
}
