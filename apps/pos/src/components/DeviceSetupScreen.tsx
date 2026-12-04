import { useState, type FormEvent } from 'react';

interface DeviceSetupScreenProps {
  initialCode?: string | null;
  onSave: (outletCode: string) => void;
}

export function DeviceSetupScreen({ initialCode, onSave }: DeviceSetupScreenProps) {
  const [code, setCode] = useState(initialCode ?? '');
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = code.trim().toUpperCase();
    if (cleaned.length < 4) {
      setError('Enter a valid outlet code (e.g. REST01)');
      return;
    }
    setError(null);
    onSave(cleaned);
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-950 p-6">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md rounded-2xl bg-slate-900 border border-slate-800 p-8 shadow-2xl space-y-6"
      >
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-orange-400">
            Terminal Setup
          </p>
          <h1 className="text-2xl font-bold text-white mt-1">Connect POS to Outlet</h1>
          <p className="text-sm text-slate-400 mt-1">
            Enter your outlet code once. It will be remembered on this device.
          </p>
        </div>

        <div className="space-y-2">
          <label htmlFor="outlet-code-input" className="block text-sm font-medium text-slate-300">
            Outlet Code
          </label>
          <input
            id="outlet-code-input"
            type="text"
            autoFocus
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            placeholder="e.g. A1B2C3"
            className="w-full h-14 px-4 rounded-xl bg-slate-950 border border-slate-700 text-xl font-mono tracking-widest text-white focus:outline-none focus:border-orange-500"
          />
          {error && <p className="text-sm text-rose-400">{error}</p>}
        </div>

        <button
          type="submit"
          className="w-full h-14 rounded-xl bg-orange-500 hover:bg-orange-400 active:bg-orange-600 text-slate-950 font-bold text-lg transition-colors cursor-pointer"
        >
          Save Outlet Code
        </button>
      </form>
    </div>
  );
}
