import { formatRupees } from '@restaurant-saas/pricing';
import type { PosMenuAddonGroup, PosMenuItem } from '@restaurant-saas/shared-types';
import { useMemo, useState } from 'react';

interface VariantAddonModalProps {
  item: PosMenuItem;
  addonGroups: PosMenuAddonGroup[];
  onConfirm: (selection: {
    variantId: string;
    addonIds: string[];
    notes?: string;
  }) => void;
  onCancel: () => void;
}

export function VariantAddonModal({
  item,
  addonGroups,
  onConfirm,
  onCancel,
}: VariantAddonModalProps) {
  const [selectedVariantId, setSelectedVariantId] = useState<string>(
    item.variants[0]?.id ?? '',
  );
  const [selectedAddonIds, setSelectedAddonIds] = useState<Set<string>>(() => new Set());
  const [notes, setNotes] = useState('');

  const itemGroups = useMemo(() => {
    const map = new Map(addonGroups.map((g) => [g.id, g]));
    return item.addonGroupIds
      .map((id) => map.get(id))
      .filter((g): g is PosMenuAddonGroup => g !== undefined);
  }, [addonGroups, item.addonGroupIds]);

  const groupValidation = useMemo(() => {
    return itemGroups.map((group) => {
      const count = group.addons.filter((a) => selectedAddonIds.has(a.id)).length;
      const valid = count >= group.minSelect && count <= group.maxSelect;
      return { group, count, valid };
    });
  }, [itemGroups, selectedAddonIds]);

  const allValid =
    selectedVariantId.length > 0 && groupValidation.every((g) => g.valid);

  const toggleAddon = (group: PosMenuAddonGroup, addonId: string) => {
    setSelectedAddonIds((prev) => {
      const next = new Set(prev);
      if (next.has(addonId)) {
        next.delete(addonId);
        return next;
      }
      if (group.maxSelect === 1) {
        for (const a of group.addons) {
          next.delete(a.id);
        }
        next.add(addonId);
        return next;
      }
      const currentInGroup = group.addons.filter((a) => next.has(a.id)).length;
      if (currentInGroup < group.maxSelect) {
        next.add(addonId);
      }
      return next;
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Customize ${item.name}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
    >
      <div className="w-full max-w-lg rounded-2xl bg-slate-900 border border-slate-800 p-6 space-y-5 max-h-[90vh] overflow-y-auto">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold text-white">{item.name}</h2>
            <p className="text-xs text-slate-400 mt-0.5">Choose variant and add-ons</p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="h-10 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-sm text-slate-300 cursor-pointer"
          >
            Cancel
          </button>
        </div>

        {/* Variants */}
        <div className="space-y-2">
          <h3 className="text-sm font-semibold text-slate-300">Variant</h3>
          <div className="grid grid-cols-2 gap-2">
            {item.variants.map((v) => (
              <button
                key={v.id}
                type="button"
                onClick={() => setSelectedVariantId(v.id)}
                className={`h-13 px-4 rounded-xl border flex items-center justify-between text-sm font-semibold cursor-pointer ${
                  selectedVariantId === v.id
                    ? 'bg-orange-500/20 border-orange-500 text-orange-200'
                    : 'bg-slate-950 border-slate-800 text-slate-200 hover:border-slate-700'
                }`}
              >
                <span>{v.name}</span>
                <span className="font-mono">{formatRupees(v.pricePaise)}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Add-on Groups */}
        {groupValidation.map(({ group, count, valid }) => (
          <div key={group.id} className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-300">{group.name}</h3>
              <span
                className={`text-xs font-medium ${
                  valid ? 'text-emerald-400' : 'text-amber-400'
                }`}
              >
                {count} selected (min {group.minSelect}, max {group.maxSelect})
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {group.addons.map((addon) => {
                const checked = selectedAddonIds.has(addon.id);
                return (
                  <button
                    key={addon.id}
                    type="button"
                    onClick={() => toggleAddon(group, addon.id)}
                    className={`h-12 px-3 rounded-xl border flex items-center justify-between text-sm cursor-pointer ${
                      checked
                        ? 'bg-orange-500/20 border-orange-500 text-orange-200 font-semibold'
                        : 'bg-slate-950 border-slate-800 text-slate-200 hover:border-slate-700'
                    }`}
                  >
                    <span className="truncate">{addon.name}</span>
                    <span className="font-mono text-xs">
                      +{formatRupees(addon.pricePaise)}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}

        {/* Item Notes */}
        <div className="space-y-1.5">
          <label htmlFor="picker-item-notes" className="block text-sm font-medium text-slate-300">
            Special Instructions (optional)
          </label>
          <input
            id="picker-item-notes"
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="e.g. Less spicy, no onion"
            className="w-full h-12 px-3 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white focus:outline-none focus:border-orange-500"
          />
        </div>

        <button
          type="button"
          disabled={!allValid}
          onClick={() =>
            onConfirm({
              variantId: selectedVariantId,
              addonIds: Array.from(selectedAddonIds),
              notes: notes.trim() || undefined,
            })
          }
          className="w-full h-13 rounded-xl bg-orange-500 hover:bg-orange-400 disabled:opacity-40 disabled:cursor-not-allowed text-slate-950 font-bold text-base cursor-pointer"
        >
          Add to Order
        </button>
      </div>
    </div>
  );
}
