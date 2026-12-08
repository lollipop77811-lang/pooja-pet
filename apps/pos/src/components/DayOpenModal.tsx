import { useState, type FormEvent } from 'react';
import { openDaySession } from '../data-access/pos-api.ts';

export function parseRupeesToPaise(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return 0;
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return null;
  const [wholePart, fracPart = ''] = trimmed.split('.');
  const whole = Number.parseInt(wholePart, 10);
  const frac = Number.parseInt(fracPart.padEnd(2, '0'), 10);
  if (!Number.isSafeInteger(whole) || !Number.isSafeInteger(frac)) return null;
  return whole * 100 + frac;
}

interface DayOpenModalProps {
  outletId: string;
  outletName: string;
  businessDate: string;
  blocking: boolean;
  onOpened: () => void;
  onDismiss?: () => void;
}

export function DayOpenModal({
  outletId,
  outletName,
  businessDate,
  blocking,
  onOpened,
  onDismiss,
}: DayOpenModalProps) {
  const [openingCashRupees, setOpeningCashRupees] = useState('0');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const paise = parseRupeesToPaise(openingCashRupees);
    if (paise === null || paise < 0) {
      setError('Enter a valid non-negative amount (e.g. 500 or 500.00)');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await openDaySession({ outletId, openingCashPaise: paise });
      onOpened();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to open day');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Open Business Day"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/90 p-4"
    >
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="w-full max-w-md rounded-2xl bg-slate-900 border border-slate-800 p-6 space-y-5 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-orange-400">
              {outletName} • {businessDate}
            </p>
            <h2 className="text-xl font-bold text-white mt-1">Open Business Day</h2>
            <p className="text-sm text-slate-400 mt-1">
              {blocking
                ? 'This outlet requires an open day before taking orders.'
                : 'Enter the cash currently in the drawer to start the day.'}
            </p>
          </div>
          {!blocking && onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              className="h-10 px-3 rounded-lg bg-slate-800 text-sm text-slate-300 hover:bg-slate-700 cursor-pointer"
            >
              Cancel
            </button>
          )}
        </div>

        <div className="space-y-1.5">
          <label htmlFor="opening-cash-input" className="block text-sm font-medium text-slate-300">
            Opening Cash (₹)
          </label>
          <input
            id="opening-cash-input"
            type="text"
            inputMode="decimal"
            value={openingCashRupees}
            onChange={(e) => setOpeningCashRupees(e.target.value)}
            placeholder="0.00"
            className="w-full h-12 px-4 rounded-xl bg-slate-950 border border-slate-700 text-lg font-semibold text-white"
          />
        </div>

        {error && (
          <p className="rounded-xl bg-rose-950/70 border border-rose-700 px-3 py-2 text-sm text-rose-200">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="w-full h-12 rounded-xl bg-orange-500 hover:bg-orange-400 disabled:opacity-50 text-slate-950 font-bold text-base cursor-pointer"
        >
          {submitting ? 'Opening Day...' : 'Open Day'}
        </button>
      </form>
    </div>
  );
}
