'use client';

import { useEffect, useState } from 'react';

interface ExportJobRow {
  id: string;
  status: 'PENDING' | 'PROCESSING' | 'READY' | 'FAILED';
  expiresAt: string | null;
  error: string | null;
  createdAt: string;
}

interface ClosureStatusResponse {
  tenant: {
    taxRetentionYears: number;
    closureRequestedAt: string | null;
    closureConfirmedAt: string | null;
    closureScheduledPurgeAt: string | null;
  } | null;
  latestRequest: {
    id: string;
    status: 'REQUESTED' | 'CONFIRMED' | 'CANCELLED' | 'PURGED';
    graceEndsAt: string;
    taxRetentionUntil: string;
    reason: string | null;
  } | null;
}

const API_BASE = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3000').replace(/\/$/, '');

function authHeaders(): HeadersInit {
  const token = typeof window !== 'undefined' ? window.localStorage.getItem('accessToken') : null;
  return {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

export default function PrivacySettingsPage() {
  const [exportsList, setExportsList] = useState<ExportJobRow[]>([]);
  const [closure, setClosure] = useState<ClosureStatusResponse | null>(null);
  const [retentionYears, setRetentionYears] = useState<number>(8);
  const [dinerPhone, setDinerPhone] = useState('');
  const [closureReason, setClosureReason] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function loadAll() {
    try {
      const [expRes, cloRes] = await Promise.all([
        fetch(`${API_BASE}/privacy/exports`, { headers: authHeaders() }),
        fetch(`${API_BASE}/privacy/closure-request`, { headers: authHeaders() }),
      ]);
      if (expRes.ok) {
        setExportsList((await expRes.json()) as ExportJobRow[]);
      }
      if (cloRes.ok) {
        const data = (await cloRes.json()) as ClosureStatusResponse;
        setClosure(data);
        if (data.tenant?.taxRetentionYears) {
          setRetentionYears(data.tenant.taxRetentionYears);
        }
      }
    } catch {
      setError('Failed to load privacy settings');
    }
  }

  useEffect(() => {
    let cancelled = false;
    async function init() {
      try {
        const [expRes, cloRes] = await Promise.all([
          fetch(`${API_BASE}/privacy/exports`, { headers: authHeaders() }),
          fetch(`${API_BASE}/privacy/closure-request`, { headers: authHeaders() }),
        ]);
        if (cancelled) return;
        if (expRes.ok) {
          setExportsList((await expRes.json()) as ExportJobRow[]);
        }
        if (cloRes.ok) {
          const data = (await cloRes.json()) as ClosureStatusResponse;
          setClosure(data);
          if (data.tenant?.taxRetentionYears) {
            setRetentionYears(data.tenant.taxRetentionYears);
          }
        }
      } catch {
        if (!cancelled) setError('Failed to load privacy settings');
      }
    }
    void init();
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleRequestExport() {
    setMessage(null);
    setError(null);
    const res = await fetch(`${API_BASE}/privacy/exports`, {
      method: 'POST',
      headers: authHeaders(),
    });
    if (!res.ok) {
      setError('Only the business Owner can request a full data export.');
      return;
    }
    setMessage('Export queued. You will receive an email with a time-limited download link.');
    await loadAll();
  }

  async function handleSaveRetention() {
    setMessage(null);
    setError(null);
    const res = await fetch(`${API_BASE}/privacy/retention-settings`, {
      method: 'PATCH',
      headers: authHeaders(),
      body: JSON.stringify({ taxRetentionYears: Number(retentionYears) }),
    });
    if (!res.ok) {
      setError('Could not update tax retention years.');
      return;
    }
    setMessage('Tax retention setting updated.');
    await loadAll();
  }

  async function handleAnonymiseDiner() {
    if (!dinerPhone.trim()) return;
    setMessage(null);
    setError(null);
    const res = await fetch(`${API_BASE}/privacy/diners/anonymise`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ phone: dinerPhone.trim() }),
    });
    if (!res.ok) {
      setError('Could not anonymise diner records.');
      return;
    }
    const result = (await res.json()) as { ordersAnonymised: number; invoicesAnonymised: number };
    setDinerPhone('');
    setMessage(
      `Anonymised ${result.ordersAnonymised} order(s) and ${result.invoicesAnonymised} invoice snapshot(s).`,
    );
  }

  async function handleRequestClosure() {
    setMessage(null);
    setError(null);
    const res = await fetch(`${API_BASE}/privacy/closure-request`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ reason: closureReason }),
    });
    if (!res.ok) {
      setError('Could not submit account closure request.');
      return;
    }
    setMessage('Account closure requested. Super Admin will review and confirm.');
    await loadAll();
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6 p-6">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">Privacy &amp; Data (DPDP)</h1>
        <p className="mt-1 text-sm text-slate-600">
          Owner-only controls for full data export, diner anonymisation, tax retention, and account closure.
        </p>
      </div>

      {message && (
        <div className="rounded-md border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
          {message}
        </div>
      )}
      {error && (
        <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          {error}
        </div>
      )}

      <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-lg font-medium text-slate-900">Download all my data</h2>
            <p className="text-sm text-slate-600">
              Builds a ZIP (CSV + JSON) with menu, orders, invoices, customers, staff, attendance, salary, inventory, and audit log. Available even in read-only mode.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleRequestExport()}
            className="rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
          >
            Download all my data
          </button>
        </div>

        {exportsList.length > 0 && (
          <div className="divide-y divide-slate-100 border-t border-slate-100 pt-3 text-sm">
            {exportsList.map((job) => (
              <div key={job.id} className="flex items-center justify-between py-2">
                <span>
                  {new Date(job.createdAt).toLocaleString()} — <strong>{job.status}</strong>
                </span>
                {job.status === 'READY' && (
                  <a
                    href={`${API_BASE}/privacy/exports/${job.id}/download`}
                    className="font-medium text-blue-600 hover:underline"
                  >
                    Download ZIP
                  </a>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-3">
        <h2 className="text-lg font-medium text-slate-900">Anonymise Diner Data</h2>
        <p className="text-sm text-slate-600">
          Remove a diner&apos;s personal name and phone number on request while keeping tax invoice totals intact.
        </p>
        <div className="flex gap-3">
          <input
            type="text"
            value={dinerPhone}
            onChange={(e) => setDinerPhone(e.target.value)}
            placeholder="Diner phone (e.g. +919876543210)"
            className="flex-1 rounded-md border border-slate-300 px-3 py-2 text-sm"
          />
          <button
            type="button"
            onClick={() => void handleAnonymiseDiner()}
            className="rounded-md border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Anonymise Diner
          </button>
        </div>
      </section>

      <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-3">
        <h2 className="text-lg font-medium text-slate-900">Tax Retention &amp; Account Closure</h2>
        <p className="text-sm text-slate-600">
          Invoices are retained for the statutory tax retention period (default 8 years; confirm with your CA). Other personal data is anonymised after the 30-day grace period once confirmed by Super Admin.
        </p>
        <div className="flex items-center gap-3">
          <label className="text-sm font-medium text-slate-700">Tax retention (years):</label>
          <input
            type="number"
            min={1}
            max={15}
            value={retentionYears}
            onChange={(e) => setRetentionYears(Number(e.target.value))}
            className="w-24 rounded-md border border-slate-300 px-3 py-1.5 text-sm"
          />
          <button
            type="button"
            onClick={() => void handleSaveRetention()}
            className="rounded-md border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Save
          </button>
        </div>

        {closure?.latestRequest && closure.latestRequest.status !== 'CANCELLED' ? (
          <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            Closure status: <strong>{closure.latestRequest.status}</strong> (grace ends{' '}
            {new Date(closure.latestRequest.graceEndsAt).toLocaleDateString()})
          </div>
        ) : (
          <div className="flex gap-3 pt-2">
            <input
              type="text"
              value={closureReason}
              onChange={(e) => setClosureReason(e.target.value)}
              placeholder="Reason for closing account (optional)"
              className="flex-1 rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
            <button
              type="button"
              onClick={() => void handleRequestClosure()}
              className="rounded-md bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700"
            >
              Request Account Closure
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
