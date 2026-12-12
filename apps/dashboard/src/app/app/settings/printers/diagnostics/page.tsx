'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';

interface PrinterRecord {
  id: string;
  outletId: string;
  name: string;
  connection: string;
  paperWidth: number;
  model?: string | null;
  settings?: {
    charsPerLine?: number;
    codePage?: number;
    useRsInsteadOfRupee?: boolean;
    cutType?: 'PARTIAL' | 'FULL' | 'NONE';
    drawerPin?: 0 | 1 | 'NONE';
    nonLatinMode?: 'IMAGE' | 'SKIP' | 'ASCII_FALLBACK';
  };
}

const API_BASE = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3000').replace(/\/$/, '');

function authHeaders(): HeadersInit {
  const token = typeof window !== 'undefined' ? window.localStorage.getItem('accessToken') : null;
  return {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

export default function PrinterDiagnosticsPage() {
  const [outletId, setOutletId] = useState('');
  const [printers, setPrinters] = useState<PrinterRecord[]>([]);
  const [selectedPrinterId, setSelectedPrinterId] = useState('');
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
  const [charsPerLine, setCharsPerLine] = useState(48);
  const [codePage, setCodePage] = useState(0);
  const [useRsInsteadOfRupee, setUseRsInsteadOfRupee] = useState(true);
  const [cutType, setCutType] = useState<'PARTIAL' | 'FULL' | 'NONE'>('PARTIAL');
  const [drawerPin, setDrawerPin] = useState<0 | 1 | 'NONE'>(0);
  const [nonLatinMode, setNonLatinMode] = useState<'IMAGE' | 'SKIP' | 'ASCII_FALLBACK'>(
    'ASCII_FALLBACK',
  );
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    async function init() {
      const meRes = await fetch(`${API_BASE}/me`, { headers: authHeaders() });
      if (!meRes.ok) return;
      const me = (await meRes.json()) as { outlets?: Array<{ id: string }> };
      const firstOutlet = me.outlets?.[0]?.id;
      if (!firstOutlet) return;
      setOutletId(firstOutlet);
      const pRes = await fetch(`${API_BASE}/outlets/${firstOutlet}/printers`, {
        headers: authHeaders(),
      });
      if (pRes.ok) {
        const list = (await pRes.json()) as PrinterRecord[];
        setPrinters(list);
        if (list[0]) {
          selectPrinter(list[0]);
        }
      }
    }
    void init();
  }, []);

  function selectPrinter(p: PrinterRecord) {
    setSelectedPrinterId(p.id);
    setModel(p.model ?? '');
    setCharsPerLine(p.settings?.charsPerLine ?? (p.paperWidth === 58 ? 32 : 48));
    setCodePage(p.settings?.codePage ?? 0);
    setUseRsInsteadOfRupee(p.settings?.useRsInsteadOfRupee ?? true);
    setCutType(p.settings?.cutType ?? 'PARTIAL');
    setDrawerPin(p.settings?.drawerPin ?? 0);
    setNonLatinMode(p.settings?.nonLatinMode ?? 'ASCII_FALLBACK');
  }

  async function sendDiagnosticTest() {
    if (!selectedPrinterId) return;
    setStatusMsg(null);
    const res = await fetch(`${API_BASE}/printers/${selectedPrinterId}/diagnostics/test`, {
      method: 'POST',
      headers: authHeaders(),
    });
    setStatusMsg(
      res.ok
        ? 'Diagnostic test page queued. Inspect the printed slip and tick the checkboxes below.'
        : 'Failed to queue diagnostic test page.',
    );
  }

  async function saveDiagnostics() {
    if (!selectedPrinterId || !model.trim()) return;
    setStatusMsg(null);
    const res = await fetch(`${API_BASE}/printers/${selectedPrinterId}/diagnostics`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({
        model: model.trim(),
        checks,
        recommendedSettings: {
          charsPerLine: Number(charsPerLine),
          codePage: Number(codePage),
          useRsInsteadOfRupee,
          cutType,
          drawerPin,
          nonLatinMode,
        },
      }),
    });
    setStatusMsg(
      res.ok
        ? `Saved diagnostics & profile settings for ${model.trim()}.`
        : 'Failed to save printer diagnostics.',
    );
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6 p-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Printer Diagnostics</h1>
          <p className="text-sm text-slate-600">
            Print a hardware test slip, record what worked, and save per-printer settings.
          </p>
        </div>
        <Link
          href="/app/settings/printers"
          className="text-sm font-medium text-blue-600 hover:underline"
        >
          Back to Printers
        </Link>
      </div>

      {statusMsg && (
        <div className="rounded-md border border-slate-200 bg-slate-50 p-3 text-sm text-slate-800">
          {statusMsg}
        </div>
      )}

      <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="block text-sm font-medium text-slate-700">Printer</label>
            <select
              value={selectedPrinterId}
              onChange={(e) => {
                const found = printers.find((p) => p.id === e.target.value);
                if (found) selectPrinter(found);
              }}
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            >
              {printers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.connection}, {p.paperWidth}mm)
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700">Printer Model</label>
            <input
              type="text"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              placeholder="e.g. Epson TM-T82III / TVSE RP-3200"
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
        </div>

        <button
          type="button"
          onClick={() => void sendDiagnosticTest()}
          disabled={!selectedPrinterId || !outletId}
          className="rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
        >
          Send Diagnostic Test Page
        </button>
      </section>

      <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-3">
        <h2 className="text-lg font-medium text-slate-900">1. Observed Print Results</h2>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 text-sm">
          {(
            [
              ['ruler', 'Characters-per-line ruler fits cleanly'],
              ['boldAndLarge', 'Bold and double-size headings printed'],
              ['rupeeSign', '₹ symbol printed cleanly in at least one code page'],
              ['hindiLine', 'Hindi sample line printed legibly'],
              ['qrCode', 'QR code scanned properly'],
              ['paperCut', 'Auto paper cut worked'],
              ['cashDrawer', 'Cash drawer kicked open'],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={checks[key]}
                onChange={(e) => setChecks((prev) => ({ ...prev, [key]: e.target.checked }))}
              />
              <span>{label}</span>
            </label>
          ))}
        </div>
      </section>

      <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
        <h2 className="text-lg font-medium text-slate-900">2. Per-Printer Settings</h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3 text-sm">
          <div>
            <label className="block font-medium text-slate-700">Characters per line</label>
            <input
              type="number"
              min={20}
              max={64}
              value={charsPerLine}
              onChange={(e) => setCharsPerLine(Number(e.target.value))}
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700">ESC/POS Code Page</label>
            <select
              value={codePage}
              onChange={(e) => setCodePage(Number(e.target.value))}
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2"
            >
              <option value={0}>0 — CP437 (Default)</option>
              <option value={16}>16 — WPC1252</option>
              <option value={19}>19 — PC858</option>
              <option value={255}>255 — UTF-8</option>
            </select>
          </div>
          <div>
            <label className="block font-medium text-slate-700">Cut Command</label>
            <select
              value={cutType}
              onChange={(e) => setCutType(e.target.value as 'PARTIAL' | 'FULL' | 'NONE')}
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2"
            >
              <option value="PARTIAL">Partial Cut</option>
              <option value="FULL">Full Cut</option>
              <option value="NONE">No Cut (Manual Tear)</option>
            </select>
          </div>
          <div>
            <label className="block font-medium text-slate-700">Cash Drawer Pin</label>
            <select
              value={String(drawerPin)}
              onChange={(e) =>
                setDrawerPin(e.target.value === 'NONE' ? 'NONE' : (Number(e.target.value) as 0 | 1))
              }
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2"
            >
              <option value="0">Pin 2 (0x00)</option>
              <option value="1">Pin 5 (0x01)</option>
              <option value="NONE">No Drawer</option>
            </select>
          </div>
          <div>
            <label className="block font-medium text-slate-700">Non-Latin Item Names</label>
            <select
              value={nonLatinMode}
              onChange={(e) =>
                setNonLatinMode(e.target.value as 'IMAGE' | 'SKIP' | 'ASCII_FALLBACK')
              }
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2"
            >
              <option value="ASCII_FALLBACK">English / ASCII Fallback</option>
              <option value="IMAGE">Print as Image</option>
              <option value="SKIP">Skip Non-Latin Text</option>
            </select>
          </div>
          <div className="flex items-end pb-2">
            <label className="flex items-center gap-2 font-medium text-slate-700">
              <input
                type="checkbox"
                checked={useRsInsteadOfRupee}
                onChange={(e) => setUseRsInsteadOfRupee(e.target.checked)}
              />
              <span>Print Rs. instead of ₹</span>
            </label>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void saveDiagnostics()}
          disabled={!selectedPrinterId || !model.trim()}
          className="rounded-md bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
        >
          Save Diagnostics &amp; Settings
        </button>
      </section>
    </div>
  );
}
