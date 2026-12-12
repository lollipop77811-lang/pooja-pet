import { useState, type FormEvent } from 'react';

interface PinKeypadLoginProps {
  outletCode: string;
  mode: 'login' | 'lock';
  lockedUsername?: string | null;
  loading: boolean;
  error: string | null;
  isOffline?: boolean;
  onSubmit: (username: string, pin: string) => void;
  onClockAction?: (username: string, pin: string) => Promise<{
    staffName: string;
    roleName: string;
    isOpen: boolean;
    clockInAtIst: string | null;
    currentTimeIst: string;
    confirm: () => Promise<string>;
    cancel: () => void;
  }>;
  onChangeOutlet: () => void;
  onSwitchUser?: () => void;
}

const KEYPAD_DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;

export function PinKeypadLogin({
  outletCode,
  mode,
  lockedUsername,
  loading,
  error,
  isOffline = false,
  onSubmit,
  onClockAction,
  onChangeOutlet,
  onSwitchUser,
}: PinKeypadLoginProps) {
  const [username, setUsername] = useState(lockedUsername ?? '');
  const [pin, setPin] = useState('');
  const [clockBusy, setClockBusy] = useState(false);
  const [clockNotice, setClockNotice] = useState<string | null>(null);
  const [clockError, setClockError] = useState<string | null>(null);
  const [clockConfirm, setClockConfirm] = useState<{
    staffName: string;
    roleName: string;
    isOpen: boolean;
    clockInAtIst: string | null;
    currentTimeIst: string;
    confirm: () => Promise<string>;
    cancel: () => void;
  } | null>(null);

  const effectiveUsername = mode === 'lock' && lockedUsername ? lockedUsername : username;

  const appendDigit = (digit: string) => {
    if (pin.length < 8) {
      setPin((prev) => prev + digit);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!effectiveUsername.trim() || pin.length < 4 || loading) {
      return;
    }
    onSubmit(effectiveUsername.trim(), pin);
  };

  const handleClockLookup = async () => {
    if (!onClockAction || !effectiveUsername.trim() || pin.length < 4 || clockBusy) {
      return;
    }
    setClockBusy(true);
    setClockError(null);
    setClockNotice(null);
    try {
      const pending = await onClockAction(effectiveUsername.trim(), pin);
      setClockConfirm(pending);
    } catch (err) {
      setClockError(err instanceof Error ? err.message : 'Unable to verify staff PIN');
    } finally {
      setClockBusy(false);
    }
  };

  if (clockConfirm) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-950 p-6">
        <div className="w-full max-w-md rounded-2xl bg-slate-900 border border-slate-800 p-7 shadow-2xl space-y-6 text-white">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-orange-400">
              {clockConfirm.isOpen ? 'Clock Out' : 'Clock In'}
            </p>
            <h1 className="text-2xl font-bold mt-1">{clockConfirm.staffName}</h1>
            <p className="text-sm text-slate-400">{clockConfirm.roleName}</p>
          </div>
          <div className="rounded-xl bg-slate-950 border border-slate-800 p-4 space-y-1.5 text-sm">
            <div className="flex justify-between">
              <span className="text-slate-400">Current Time (IST)</span>
              <span className="font-mono font-semibold">{clockConfirm.currentTimeIst}</span>
            </div>
            {clockConfirm.isOpen && clockConfirm.clockInAtIst && (
              <div className="flex justify-between">
                <span className="text-slate-400">Clocked In At</span>
                <span className="font-mono text-emerald-400">{clockConfirm.clockInAtIst}</span>
              </div>
            )}
          </div>
          {clockError && (
            <div role="alert" className="rounded-xl bg-rose-950/60 border border-rose-800 px-4 py-2.5 text-sm text-rose-200">
              {clockError}
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => {
                clockConfirm.cancel();
                setClockConfirm(null);
              }}
              className="h-14 rounded-xl border border-slate-700 hover:bg-slate-800 text-slate-200 font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={clockBusy}
              onClick={async () => {
                setClockBusy(true);
                setClockError(null);
                try {
                  const msg = await clockConfirm.confirm();
                  setClockNotice(msg);
                  setClockConfirm(null);
                  setPin('');
                } catch (err) {
                  setClockError(err instanceof Error ? err.message : 'Clock action failed');
                } finally {
                  setClockBusy(false);
                }
              }}
              className="h-14 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-bold text-base cursor-pointer"
            >
              {clockBusy
                ? 'Saving...'
                : clockConfirm.isOpen
                  ? 'Confirm Clock Out'
                  : 'Confirm Clock In'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-950 p-6">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md rounded-2xl bg-slate-900 border border-slate-800 p-7 shadow-2xl space-y-5"
      >
        <div className="flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-orange-400">
              {mode === 'lock' ? 'Screen Locked' : `Outlet ${outletCode}`}
            </p>
            <h1 className="text-2xl font-bold text-white">
              {mode === 'lock' ? `Unlock (${effectiveUsername})` : 'Staff PIN Sign In'}
            </h1>
          </div>

          {mode === 'login' ? (
            <button
              type="button"
              onClick={onChangeOutlet}
              className="h-11 px-3 rounded-lg border border-slate-700 text-xs font-medium text-slate-300 hover:bg-slate-800 cursor-pointer"
            >
              Change Outlet
            </button>
          ) : (
            onSwitchUser && (
              <button
                type="button"
                onClick={onSwitchUser}
                className="h-11 px-4 rounded-lg border border-slate-700 text-sm font-semibold text-orange-300 hover:bg-slate-800 cursor-pointer"
              >
                Switch User
              </button>
            )
          )}
        </div>

        {mode === 'login' && (
          <div className="space-y-1.5">
            <label htmlFor="pos-username" className="block text-sm font-medium text-slate-300">
              Username
            </label>
            <input
              id="pos-username"
              type="text"
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="e.g. rest_cashier"
              className="w-full h-13 px-4 rounded-xl bg-slate-950 border border-slate-700 text-lg text-white focus:outline-none focus:border-orange-500"
            />
          </div>
        )}

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-sm text-slate-300">
            <span>PIN</span>
            <span className="font-mono text-xs text-slate-400">
              {pin.length > 0 ? `${pin.length} digits` : 'Enter 4-8 digit PIN'}
            </span>
          </div>
          <div
            data-testid="pin-display"
            className="w-full h-14 rounded-xl bg-slate-950 border border-slate-700 flex items-center justify-center gap-3 text-2xl tracking-widest text-white"
          >
            {pin.length === 0 ? (
              <span className="text-slate-600 text-base tracking-normal">Tap keypad below</span>
            ) : (
              Array.from({ length: pin.length }).map((_, idx) => (
                <span key={idx} className="w-3.5 h-3.5 rounded-full bg-orange-400 inline-block" />
              ))
            )}
          </div>
        </div>

        {(error || clockError) && (
          <div role="alert" className="rounded-xl bg-rose-950/60 border border-rose-800 px-4 py-2.5 text-sm text-rose-200">
            {error ?? clockError}
          </div>
        )}

        {clockNotice && (
          <div role="status" className="rounded-xl bg-emerald-950/70 border border-emerald-700 px-4 py-2.5 text-sm text-emerald-200">
            {clockNotice}
          </div>
        )}

        <div className="grid grid-cols-3 gap-3">
          {KEYPAD_DIGITS.map((digit) => (
            <button
              key={digit}
              type="button"
              onClick={() => appendDigit(digit)}
              className="h-14 rounded-xl bg-slate-800 hover:bg-slate-700 active:bg-slate-600 text-white text-xl font-bold transition-colors cursor-pointer"
            >
              {digit}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setPin('')}
            className="h-14 rounded-xl bg-slate-800/70 hover:bg-slate-700 text-slate-300 text-sm font-semibold cursor-pointer"
          >
            Clear
          </button>
          <button
            type="button"
            onClick={() => appendDigit('0')}
            className="h-14 rounded-xl bg-slate-800 hover:bg-slate-700 active:bg-slate-600 text-white text-xl font-bold cursor-pointer"
          >
            0
          </button>
          <button
            type="button"
            onClick={() => setPin((prev) => prev.slice(0, -1))}
            className="h-14 rounded-xl bg-slate-800/70 hover:bg-slate-700 text-slate-300 text-lg font-semibold cursor-pointer"
          >
            ⌫
          </button>
        </div>

        <div className="grid grid-cols-1 gap-2.5">
          <button
            type="submit"
            disabled={loading || !effectiveUsername.trim() || pin.length < 4}
            className="w-full h-14 rounded-xl bg-orange-500 hover:bg-orange-400 disabled:opacity-40 disabled:cursor-not-allowed text-slate-950 font-bold text-lg transition-colors cursor-pointer"
          >
            {loading ? 'Verifying...' : mode === 'lock' ? 'Unlock POS' : 'Sign In'}
          </button>
          {mode === 'login' && onClockAction && (
            <button
              type="button"
              disabled={isOffline || clockBusy || loading || !effectiveUsername.trim() || pin.length < 4}
              onClick={() => void handleClockLookup()}
              className="w-full h-12 rounded-xl border border-emerald-600/60 bg-emerald-950/40 hover:bg-emerald-900/50 disabled:opacity-40 disabled:cursor-not-allowed text-emerald-300 font-semibold text-base transition-colors cursor-pointer"
            >
              {isOffline
                ? 'Clock in / Clock out (Needs internet)'
                : clockBusy
                  ? 'Checking...'
                  : 'Clock in / Clock out'}
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
