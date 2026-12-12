import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

interface SupportedPrinterEntry {
  model: string;
  manufacturer: string;
  connections: string[];
  paperSizesMm: number[];
  testedFeatures: string[];
  notes: string;
}

function loadSupportedPrinters(): SupportedPrinterEntry[] {
  const filePath = resolve(process.cwd(), '../../docs/printers/supported.json');
  const raw = readFileSync(filePath, 'utf-8');
  return JSON.parse(raw) as SupportedPrinterEntry[];
}

export default function SupportedPrintersPage() {
  const printers = loadSupportedPrinters();

  return (
    <main className="mx-auto max-w-5xl px-6 py-12">
      <h1 className="text-3xl font-bold text-slate-900">Supported Thermal Printers</h1>
      <p className="mt-2 text-slate-600">
        Hardware models tested with our ESC/POS receipt, KOT, QR, and cash drawer diagnostics.
      </p>

      <div className="mt-8 overflow-x-auto rounded-lg border border-slate-200">
        <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
          <thead className="bg-slate-50 font-semibold text-slate-700">
            <tr>
              <th className="px-4 py-3">Model</th>
              <th className="px-4 py-3">Connection</th>
              <th className="px-4 py-3">Paper Sizes</th>
              <th className="px-4 py-3">Tested Features</th>
              <th className="px-4 py-3">Notes</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 bg-white">
            {printers.map((p) => (
              <tr key={p.model}>
                <td className="px-4 py-3 font-medium text-slate-900">
                  {p.model}
                  <div className="text-xs font-normal text-slate-500">{p.manufacturer}</div>
                </td>
                <td className="px-4 py-3">{p.connections.join(', ')}</td>
                <td className="px-4 py-3">{p.paperSizesMm.map((w) => `${w}mm`).join(', ')}</td>
                <td className="px-4 py-3">{p.testedFeatures.join(', ')}</td>
                <td className="px-4 py-3 text-slate-600">{p.notes}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </main>
  );
}
