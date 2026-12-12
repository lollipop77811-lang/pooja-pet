'use client';

import { useEffect, useState } from 'react';

interface PilotOutletHealth {
  tenantId: string;
  tenantName: string;
  outletId: string;
  outletName: string;
  outletCode: string;
  billsPerDayAvg7d: number;
  activeDevices: number;
  offlineDevicesStale2h: number;
  syncedCommands7d: number;
  reviewItemsCount: number;
  printFailures7d: number;
  sentryErrorsCount: number | null;
  openSupportTickets: number;
  dayCloseCashDifferences: Array<{ businessDate: string; differencePaise: number }>;
  activationChecklist: string[];
  weeklyComparison: Array<{ week: number; bills: number; failures: number }>;
}

interface PilotFeedbackRow {
  id: string;
  app: string;
  page: string;
  comment: string;
  screenshot: string | null;
  createdAt: string;
  tenant: { id: string; name: string; isPilot: boolean };
}

const API_BASE = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3000').replace(/\/$/, '');

function adminHeaders(): HeadersInit {
  const token =
    typeof window !== 'undefined' ? window.localStorage.getItem('superAdminToken') : null;
  return {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

export default function AdminPilotPage() {
  const [outlets, setOutlets] = useState<PilotOutletHealth[]>([]);
  const [feedback, setFeedback] = useState<PilotFeedbackRow[]>([]);
  const [reportStatus, setReportStatus] = useState<string | null>(null);

  useEffect(() => {
    async function load() {
      const [hRes, fRes] = await Promise.all([
        fetch(`${API_BASE}/admin/pilot/health`, { headers: adminHeaders() }),
        fetch(`${API_BASE}/admin/pilot/feedback`, { headers: adminHeaders() }),
      ]);
      if (hRes.ok) {
        const data = (await hRes.json()) as { outlets: PilotOutletHealth[] };
        setOutlets(data.outlets ?? []);
      }
      if (fRes.ok) {
        setFeedback((await fRes.json()) as PilotFeedbackRow[]);
      }
    }
    void load();
  }, []);

  async function handleSendWeeklyReport() {
    setReportStatus(null);
    const res = await fetch(`${API_BASE}/admin/pilot/send-weekly-report`, {
      method: 'POST',
      headers: adminHeaders(),
    });
    if (res.ok) {
      const data = (await res.json()) as { sentTo: string[]; outletCount: number };
      setReportStatus(
        `Sent weekly report (${data.outletCount} outlets) to: ${data.sentTo.join(', ') || 'none configured'}`,
      );
    }
  }

  return (
    <div className="mx-auto max-w-7xl space-y-8 p-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Pilot Cohort Health (4-Week Tracker)</h1>
          <p className="text-sm text-slate-600">
            Per-outlet health metrics, week-by-week comparison, and in-app pilot feedback.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void handleSendWeeklyReport()}
          className="rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
        >
          Send Weekly Report Now
        </button>
      </div>

      {reportStatus && (
        <div className="rounded-md border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
          {reportStatus}
        </div>
      )}

      <div className="space-y-4">
        {outlets.map((o) => (
          <div key={o.outletId} className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">
                  {o.tenantName} — {o.outletName} ({o.outletCode})
                </h2>
                <p className="text-xs text-slate-500">
                  Activation: {o.activationChecklist.join(', ') || 'None yet'}
                </p>
              </div>
              <div className="flex flex-wrap gap-3 text-xs">
                <span className="rounded bg-slate-100 px-2.5 py-1 font-medium">
                  Bills/day: {o.billsPerDayAvg7d}
                </span>
                <span className="rounded bg-slate-100 px-2.5 py-1 font-medium">
                  Devices: {o.activeDevices} ({o.offlineDevicesStale2h} stale &gt;2h)
                </span>
                <span className="rounded bg-slate-100 px-2.5 py-1 font-medium">
                  Synced cmds (7d): {o.syncedCommands7d}
                </span>
                <span className="rounded bg-amber-100 px-2.5 py-1 font-medium text-amber-900">
                  Review items: {o.reviewItemsCount}
                </span>
                <span className="rounded bg-red-100 px-2.5 py-1 font-medium text-red-900">
                  Print fails (7d): {o.printFailures7d}
                </span>
                <span className="rounded bg-slate-100 px-2.5 py-1 font-medium">
                  Sentry errors: {o.sentryErrorsCount ?? 'N/A'}
                </span>
                <span className="rounded bg-slate-100 px-2.5 py-1 font-medium">
                  Open tickets: {o.openSupportTickets}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-4 gap-3 border-t border-slate-100 pt-3 text-xs">
              {o.weeklyComparison.map((w) => (
                <div key={w.week} className="rounded border border-slate-100 bg-slate-50 p-2.5">
                  <div className="font-semibold text-slate-700">Week {w.week}</div>
                  <div>Bills: {w.bills}</div>
                  <div>Print fails: {w.failures}</div>
                </div>
              ))}
            </div>

            {o.dayCloseCashDifferences.length > 0 && (
              <div className="text-xs text-amber-800">
                Recent day-close cash differences:{' '}
                {o.dayCloseCashDifferences
                  .map((d) => `${d.businessDate}: ₹${(d.differencePaise / 100).toFixed(2)}`)
                  .join(', ')}
              </div>
            )}
          </div>
        ))}
      </div>

      <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-3">
        <h2 className="text-lg font-semibold text-slate-900">Pilot Feedback</h2>
        <div className="divide-y divide-slate-100 text-sm">
          {feedback.map((f) => (
            <div key={f.id} className="py-3">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>
                  <strong>{f.tenant.name}</strong> · {f.app} · <code>{f.page}</code>
                </span>
                <span>{new Date(f.createdAt).toLocaleString()}</span>
              </div>
              <p className="mt-1 text-slate-800">{f.comment}</p>
              {f.screenshot && (
                <a
                  href={f.screenshot}
                  target="_blank"
                  rel="noreferrer"
                  className="text-xs text-blue-600 hover:underline"
                >
                  View screenshot
                </a>
              )}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
