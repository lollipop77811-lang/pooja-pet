import { useEffect, useState } from 'react';

interface WhatsNewNotes {
  version: string;
  date: string;
  title: string;
  items: string[];
}

export function PilotToolsWidget({
  apiBaseUrl,
  accessToken,
  outletId,
}: {
  apiBaseUrl: string;
  accessToken: string | null;
  outletId?: string;
}) {
  const [open, setOpen] = useState(false);
  const [comment, setComment] = useState('');
  const [sent, setSent] = useState(false);
  const [whatsNew, setWhatsNew] = useState<WhatsNewNotes | null>(null);

  useEffect(() => {
    async function checkReleaseNotes() {
      try {
        const res = await fetch(`${apiBaseUrl}/pilot/whats-new`);
        if (!res.ok) return;
        const notes = (await res.json()) as WhatsNewNotes;
        const key = `pos_whats_new_seen_${notes.version}`;
        if (!window.localStorage.getItem(key)) {
          setWhatsNew(notes);
        }
      } catch {
        // Ignore when offline
      }
    }
    void checkReleaseNotes();
  }, [apiBaseUrl]);

  async function send() {
    if (!comment.trim() || !accessToken) return;
    const res = await fetch(`${apiBaseUrl}/pilot/feedback`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        app: 'POS',
        page: window.location.pathname,
        outletId,
        comment: comment.trim(),
      }),
    });
    if (res.ok) {
      setSent(true);
      setComment('');
      setTimeout(() => {
        setOpen(false);
        setSent(false);
      }, 1000);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-700"
      >
        Feedback
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-sm rounded-lg border border-slate-700 bg-slate-900 p-4 text-slate-100 space-y-3">
            <h3 className="text-sm font-semibold">Quick POS Feedback</h3>
            <input
              type="text"
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder="One-line comment..."
              className="w-full rounded border border-slate-700 bg-slate-800 px-3 py-2 text-xs"
            />
            {sent && <p className="text-xs text-emerald-400">Sent!</p>}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded border border-slate-700 px-3 py-1 text-xs"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => void send()}
                className="rounded bg-blue-600 px-3 py-1 text-xs font-medium text-white"
              >
                Send
              </button>
            </div>
          </div>
        </div>
      )}

      {whatsNew && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-md rounded-lg border border-slate-700 bg-slate-900 p-5 text-slate-100 space-y-3">
            <div className="text-xs text-slate-400">
              What&apos;s new in v{whatsNew.version} ({whatsNew.date})
            </div>
            <h3 className="text-base font-semibold">{whatsNew.title}</h3>
            <ul className="list-disc space-y-1 pl-4 text-xs text-slate-300">
              {whatsNew.items.map((i) => (
                <li key={i}>{i}</li>
              ))}
            </ul>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => {
                  window.localStorage.setItem(`pos_whats_new_seen_${whatsNew.version}`, '1');
                  setWhatsNew(null);
                }}
                className="rounded bg-blue-600 px-4 py-1.5 text-xs font-medium text-white"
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
