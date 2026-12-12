'use client';

import { useEffect, useState } from 'react';

interface WhatsNewNotes {
  version: string;
  date: string;
  title: string;
  items: string[];
}

const API_BASE = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3000').replace(/\/$/, '');

export function PilotToolsWidget({ outletId }: { outletId?: string }) {
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [comment, setComment] = useState('');
  const [screenshot, setScreenshot] = useState('');
  const [sent, setSent] = useState(false);
  const [whatsNew, setWhatsNew] = useState<WhatsNewNotes | null>(null);

  useEffect(() => {
    async function loadWhatsNew() {
      try {
        const res = await fetch(`${API_BASE}/pilot/whats-new`);
        if (!res.ok) return;
        const notes = (await res.json()) as WhatsNewNotes;
        const key = `whats_new_seen_${notes.version}`;
        if (!window.localStorage.getItem(key)) {
          setWhatsNew(notes);
        }
      } catch {
        // Ignore network failure
      }
    }
    void loadWhatsNew();
  }, []);

  function dismissWhatsNew() {
    if (whatsNew) {
      window.localStorage.setItem(`whats_new_seen_${whatsNew.version}`, '1');
      setWhatsNew(null);
    }
  }

  async function submitFeedback() {
    if (!comment.trim()) return;
    const token = window.localStorage.getItem('accessToken');
    const res = await fetch(`${API_BASE}/pilot/feedback`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({
        app: 'DASHBOARD',
        page: window.location.pathname,
        outletId,
        comment: comment.trim(),
        screenshot: screenshot.trim() || undefined,
      }),
    });
    if (res.ok) {
      setSent(true);
      setComment('');
      setScreenshot('');
      setTimeout(() => {
        setFeedbackOpen(false);
        setSent(false);
      }, 1000);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setFeedbackOpen(true)}
        className="fixed bottom-4 right-4 z-40 rounded-full bg-slate-900 px-3.5 py-2 text-xs font-medium text-white shadow-lg hover:bg-slate-800"
      >
        Feedback
      </button>

      {feedbackOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-lg bg-white p-5 shadow-xl space-y-3">
            <h3 className="text-base font-semibold text-slate-900">Send Pilot Feedback</h3>
            <input
              type="text"
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder="One-line comment on this page..."
              className="w-full rounded border border-slate-300 px-3 py-2 text-sm"
            />
            <input
              type="text"
              value={screenshot}
              onChange={(e) => setScreenshot(e.target.value)}
              placeholder="Optional screenshot URL"
              className="w-full rounded border border-slate-300 px-3 py-2 text-sm"
            />
            {sent && <p className="text-xs text-emerald-600">Thank you! Feedback sent.</p>}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setFeedbackOpen(false)}
                className="rounded border border-slate-300 px-3 py-1.5 text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void submitFeedback()}
                className="rounded bg-slate-900 px-3 py-1.5 text-xs font-medium text-white"
              >
                Send
              </button>
            </div>
          </div>
        </div>
      )}

      {whatsNew && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-lg bg-white p-6 shadow-xl space-y-3">
            <div className="text-xs font-medium text-slate-500">
              What&apos;s new in v{whatsNew.version} ({whatsNew.date})
            </div>
            <h3 className="text-lg font-semibold text-slate-900">{whatsNew.title}</h3>
            <ul className="list-disc space-y-1.5 pl-5 text-sm text-slate-700">
              {whatsNew.items.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={dismissWhatsNew}
                className="rounded bg-slate-900 px-4 py-2 text-sm font-medium text-white"
              >
                Got it
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
