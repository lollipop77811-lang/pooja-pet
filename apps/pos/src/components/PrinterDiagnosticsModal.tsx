import { useState } from 'react';
import { buildDiagnosticsTestPage } from '@restaurant-saas/receipt';

interface PrinterDiagnosticsModalProps {
  printerId: string;
  printerName: string;
  paperWidth: 58 | 80;
  apiBaseUrl: string;
  accessToken: string | null;
  onClose: () => void;
}

interface DesktopBridgeWindow {
  posDesktop?: {
    printEscPos: (printerId: string, bytes: Uint8Array) => Promise<void>;
  };
}

export function PrinterDiagnosticsModal({
  printerId,
  printerName,
  paperWidth,
  apiBaseUrl,
  accessToken,
  onClose,
}: PrinterDiagnosticsModalProps) {
  const [model, setModel] = useState('');
  const [checks, setChecks] = useState({
    ruler: false,
    boldAndLarge: false,
    rupeeSign: false,
    hindiLine: false,
    qrCode: false,
    paperCut: false,
    cashDrawer: false,
  });
  const [charsPerLine, setCharsPerLine] = useState(paperWidth === 58 ? 32 : 48);
  const [useRsInsteadOfRupee, setUseRsInsteadOfRupee] = useState(true);
  const [status, setStatus] = useState<string | null>(null);

  async function handleRunTest() {
    setStatus(null);
    const bridge = (window as unknown as DesktopBridgeWindow).posDesktop;
    if (bridge) {
      const bytes = buildDiagnosticsTestPage({ printerName, paperWidth, charsPerLine });
      await bridge.printEscPos(printerId, bytes);
      setStatus('Sent diagnostic slip directly to local desktop printer.');
      return;
    }

    if (accessToken) {
      const res = await fetch(`${apiBaseUrl}/printers/${printerId}/diagnostics/test`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
      });
      setStatus(res.ok ? 'Diagnostic test queued via cloud print.' : 'Failed to queue test.');
    }
  }

  async function handleSave() {
    if (!model.trim() || !accessToken) return;
    const res = await fetch(`${apiBaseUrl}/printers/${printerId}/diagnostics`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        model: model.trim(),
        checks,
        recommendedSettings: { charsPerLine, useRsInsteadOfRupee },
      }),
    });
    setStatus(res.ok ? 'Saved diagnostic report.' : 'Could not save report.');
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div className="w-full max-w-lg rounded-xl bg-slate-900 p-6 text-slate-100 border border-slate-700 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">Printer Diagnostics — {printerName}</h2>
          <button type="button" onClick={onClose} className="text-sm text-slate-400 hover:text-white">
            Close
          </button>
        </div>

        <input
          type="text"
          value={model}
          onChange={(e) => setModel(e.target.value)}
          placeholder="Printer model (e.g. Epson TM-T82III)"
          className="w-full rounded border border-slate-700 bg-slate-800 px-3 py-2 text-sm"
        />

        <div className="flex gap-3">
          <button
            type="button"
            onClick={() => void handleRunTest()}
            className="rounded bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500"
          >
            Print Diagnostic Slip
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2 text-xs">
          {(
            [
              ['ruler', 'Ruler fits'],
              ['boldAndLarge', 'Bold & Large'],
              ['rupeeSign', '₹ Sign'],
              ['hindiLine', 'Hindi Line'],
              ['qrCode', 'QR Code'],
              ['paperCut', 'Paper Cut'],
              ['cashDrawer', 'Cash Drawer'],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={checks[key]}
                onChange={(e) => setChecks((p) => ({ ...p, [key]: e.target.checked }))}
              />
              <span>{label}</span>
            </label>
          ))}
        </div>

        <div className="flex items-center gap-4 text-xs">
          <label className="flex items-center gap-2">
            <span>Chars/line:</span>
            <input
              type="number"
              value={charsPerLine}
              onChange={(e) => setCharsPerLine(Number(e.target.value))}
              className="w-16 rounded border border-slate-700 bg-slate-800 px-2 py-1"
            />
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={useRsInsteadOfRupee}
              onChange={(e) => setUseRsInsteadOfRupee(e.target.checked)}
            />
            <span>Use Rs. instead of ₹</span>
          </label>
        </div>

        {status && <p className="text-xs text-emerald-400">{status}</p>}

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={() => void handleSave()}
            className="rounded bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-500"
          >
            Save Result
          </button>
        </div>
      </div>
    </div>
  );
}
