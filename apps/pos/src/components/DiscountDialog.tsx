import { rupeesToPaise } from '@restaurant-saas/pricing';
import type { OrderItemSummary } from '@restaurant-saas/shared-types';
import { useState, type FormEvent } from 'react';

interface DiscountDialogProps {
  activeItems: OrderItemSummary[];
  loading: boolean;
  error: string | null;
  onApply: (params: {
    scope: 'ORDER' | 'LINE';
    lineItemId?: string;
    type: 'PERCENT' | 'AMOUNT';
    value: number;
    reason: string;
  }) => void;
  onCancel: () => void;
}

export function DiscountDialog({
  activeItems,
  loading,
  error,
  onApply,
  onCancel,
}: DiscountDialogProps) {
  const [scope, setScope] = useState<'ORDER' | 'LINE'>('ORDER');
  const [lineItemId, setLineItemId] = useState<string>(activeItems[0]?.id ?? '');
  const [discountType, setDiscountType] = useState<'PERCENT' | 'AMOUNT'>('PERCENT');
  const [valueInput, setValueInput] = useState('10');
  const [reason, setReason] = useState('Customer discount');
  const [localError, setLocalError] = useState<string | null>(null);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setLocalError(null);

    let parsedValue: number;
    try {
      if (discountType === 'PERCENT') {
        const pctInt = Number(valueInput.trim());
        if (!Number.isSafeInteger(pctInt) || pctInt < 0 || pctInt > 100) {
          setLocalError('Enter a whole percentage between 0 and 100');
          return;
        }
        parsedValue = pctInt * 100; // basis points (10% = 1000)
      } else {
        parsedValue = rupeesToPaise(valueInput.trim());
      }
    } catch {
      setLocalError('Enter a valid amount');
      return;
    }

    if (!reason.trim()) {
      setLocalError('Reason is required');
      return;
    }

    onApply({
      scope,
      ...(scope === 'LINE' ? { lineItemId } : {}),
      type: discountType,
      value: parsedValue,
      reason: reason.trim(),
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Apply Discount"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md rounded-2xl bg-slate-900 border border-slate-800 p-6 space-y-4"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold text-white">Apply Discount</h2>
          <button
            type="button"
            onClick={onCancel}
            className="h-10 px-3 rounded-lg bg-slate-800 text-sm text-slate-300 cursor-pointer"
          >
            Cancel
          </button>
        </div>

        {/* Scope */}
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setScope('ORDER')}
            className={`h-11 rounded-xl text-sm font-semibold cursor-pointer ${
              scope === 'ORDER'
                ? 'bg-orange-500 text-slate-950'
                : 'bg-slate-800 text-slate-200'
            }`}
          >
            Whole Bill
          </button>
          <button
            type="button"
            disabled={activeItems.length === 0}
            onClick={() => setScope('LINE')}
            className={`h-11 rounded-xl text-sm font-semibold disabled:opacity-40 cursor-pointer ${
              scope === 'LINE'
                ? 'bg-orange-500 text-slate-950'
                : 'bg-slate-800 text-slate-200'
            }`}
          >
            Specific Item
          </button>
        </div>

        {scope === 'LINE' && (
          <select
            aria-label="Select Item for Discount"
            value={lineItemId}
            onChange={(e) => setLineItemId(e.target.value)}
            className="w-full h-12 px-3 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
          >
            {activeItems.map((item) => (
              <option key={item.id} value={item.id}>
                {item.itemName} ({item.variantName}) x{item.qty}
              </option>
            ))}
          </select>
        )}

        {/* Type */}
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setDiscountType('PERCENT')}
            className={`h-11 rounded-xl text-sm font-semibold cursor-pointer ${
              discountType === 'PERCENT'
                ? 'bg-slate-100 text-slate-950'
                : 'bg-slate-950 border border-slate-800 text-slate-300'
            }`}
          >
            Percent (%)
          </button>
          <button
            type="button"
            onClick={() => setDiscountType('AMOUNT')}
            className={`h-11 rounded-xl text-sm font-semibold cursor-pointer ${
              discountType === 'AMOUNT'
                ? 'bg-slate-100 text-slate-950'
                : 'bg-slate-950 border border-slate-800 text-slate-300'
            }`}
          >
            Fixed Amount (₹)
          </button>
        </div>

        <div className="space-y-1">
          <label htmlFor="discount-value-input" className="block text-sm text-slate-300">
            {discountType === 'PERCENT' ? 'Discount %' : 'Discount Amount (₹)'}
          </label>
          <input
            id="discount-value-input"
            type="text"
            inputMode="decimal"
            value={valueInput}
            onChange={(e) => setValueInput(e.target.value)}
            className="w-full h-12 px-3 rounded-xl bg-slate-950 border border-slate-700 text-white font-mono text-lg"
          />
        </div>

        <div className="space-y-1">
          <label htmlFor="discount-reason-input" className="block text-sm text-slate-300">
            Reason
          </label>
          <input
            id="discount-reason-input"
            type="text"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className="w-full h-12 px-3 rounded-xl bg-slate-950 border border-slate-700 text-white text-sm"
          />
        </div>

        {(localError || error) && (
          <div className="rounded-xl bg-rose-950/60 border border-rose-800 px-3 py-2 text-sm text-rose-200">
            {localError || error}
          </div>
        )}

        <button
          type="submit"
          disabled={loading}
          className="w-full h-12 rounded-xl bg-orange-500 hover:bg-orange-400 disabled:opacity-40 text-slate-950 font-bold cursor-pointer"
        >
          {loading ? 'Applying...' : 'Apply Discount'}
        </button>
      </form>
    </div>
  );
}
