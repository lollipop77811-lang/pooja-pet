import { useState, type FormEvent } from 'react';

interface ManagerApprovalModalProps {
  title: string;
  description?: string;
  loading: boolean;
  error: string | null;
  onApprove: (params: { username: string; pin: string; reason: string }) => void;
  onCancel: () => void;
}

export function ManagerApprovalModal({
  title,
  description,
  loading,
  error,
  onApprove,
  onCancel,
}: ManagerApprovalModalProps) {
  const [username, setUsername] = useState('');
  const [pin, setPin] = useState('');
  const [reason, setReason] = useState('Customer requested change');

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!username.trim() || pin.length < 4 || !reason.trim() || loading) return;
    onApprove({
      username: username.trim(),
      pin,
      reason: reason.trim(),
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md rounded-2xl bg-slate-900 border border-slate-800 p-6 space-y-4"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold text-white">{title}</h2>
          <button
            type="button"
            onClick={onCancel}
            className="h-10 px-3 rounded-lg bg-slate-800 text-sm text-slate-300 cursor-pointer"
          >
            Cancel
          </button>
        </div>

        {description && (
          <p className="rounded-xl bg-amber-950/60 border border-amber-700/70 px-3 py-2 text-xs font-semibold text-amber-200">
            {description}
          </p>
        )}

        <div className="space-y-1">
          <label htmlFor="mgr-username" className="block text-sm text-slate-300">
            Manager Username
          </label>
          <input
            id="mgr-username"
            type="text"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            className="w-full h-12 px-3 rounded-xl bg-slate-950 border border-slate-700 text-white"
          />
        </div>

        <div className="space-y-1">
          <label htmlFor="mgr-pin" className="block text-sm text-slate-300">
            Manager PIN
          </label>
          <input
            id="mgr-pin"
            type="password"
            inputMode="numeric"
            value={pin}
            onChange={(e) => setPin(e.target.value)}
            className="w-full h-12 px-3 rounded-xl bg-slate-950 border border-slate-700 text-white"
          />
        </div>

        <div className="space-y-1">
          <label htmlFor="mgr-reason" className="block text-sm text-slate-300">
            Reason
          </label>
          <input
            id="mgr-reason"
            type="text"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className="w-full h-12 px-3 rounded-xl bg-slate-950 border border-slate-700 text-white"
          />
        </div>

        {error && (
          <div className="rounded-xl bg-rose-950/60 border border-rose-800 px-3 py-2 text-sm text-rose-200">
            {error}
          </div>
        )}

        <button
          type="submit"
          disabled={loading || !username.trim() || pin.length < 4 || !reason.trim()}
          className="w-full h-12 rounded-xl bg-orange-500 hover:bg-orange-400 disabled:opacity-40 text-slate-950 font-bold cursor-pointer"
        >
          {loading ? 'Authorizing...' : 'Approve & Continue'}
        </button>
      </form>
    </div>
  );
}
