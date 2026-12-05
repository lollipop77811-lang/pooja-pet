import { formatRupees } from '@restaurant-saas/pricing';
import type { PosOrderSummary, TableStatusItem } from '@restaurant-saas/shared-types';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ApiError } from '../data-access/http.ts';
import {
  fetchOrder,
  fetchTablesStatus,
  updateOrder,
} from '../data-access/pos-api.ts';
import { connectRealtimeSocket } from '../data-access/realtime-client.ts';

interface TableViewProps {
  outletId: string;
  onStartTableOrder: (table: TableStatusItem, guests: number) => void;
  onOpenOrder: (order: PosOrderSummary) => void;
  onConflictToast: (message: string) => void;
}

const GUEST_QUICK_OPTIONS = [1, 2, 3, 4, 6, 8] as const;

export function TableView({
  outletId,
  onStartTableOrder,
  onOpenOrder,
  onConflictToast,
}: TableViewProps) {
  const [tables, setTables] = useState<TableStatusItem[]>([]);
  const [selectedArea, setSelectedArea] = useState<string>('ALL');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [guestPromptTable, setGuestPromptTable] = useState<TableStatusItem | null>(null);
  const [guestCount, setGuestCount] = useState<number>(2);

  const [moveSourceTable, setMoveSourceTable] = useState<TableStatusItem | null>(null);
  const [moveBusy, setMoveBusy] = useState(false);

  const loadTables = useCallback(async () => {
    try {
      const data = await fetchTablesStatus(outletId);
      setTables(data);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load tables');
    }
  }, [outletId]);

  useEffect(() => {
    void loadTables();
    const timer = window.setInterval(() => {
      void loadTables();
    }, 15_000);
    const disconnect = connectRealtimeSocket({
      outletId,
      onResyncNeeded: () => void loadTables(),
      onKotCreated: () => void loadTables(),
      onKotUpdated: () => void loadTables(),
      onKotRecalled: () => void loadTables(),
      onOrderUpdated: () => void loadTables(),
      onOrderReady: () => void loadTables(),
    });
    return () => {
      window.clearInterval(timer);
      disconnect();
    };
  }, [outletId, loadTables]);

  const areas = useMemo(() => {
    const names = Array.from(new Set(tables.map((t) => t.areaName)));
    return names;
  }, [tables]);

  const visibleTables = useMemo(() => {
    if (selectedArea === 'ALL') return tables;
    return tables.filter((t) => t.areaName === selectedArea);
  }, [tables, selectedArea]);

  const freeTables = useMemo(
    () => tables.filter((t) => !t.openOrderId),
    [tables],
  );

  const handleTileClick = async (table: TableStatusItem) => {
    if (!table.openOrderId) {
      setGuestCount(Math.min(2, table.seats) || 2);
      setGuestPromptTable(table);
      return;
    }

    setLoading(true);
    try {
      const order = await fetchOrder(table.openOrderId);
      onOpenOrder(order);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to open table order');
    } finally {
      setLoading(false);
    }
  };

  const handleMoveTable = async (targetTable: TableStatusItem) => {
    if (!moveSourceTable?.openOrderId || moveBusy) return;
    setMoveBusy(true);
    setError(null);
    try {
      const current = await fetchOrder(moveSourceTable.openOrderId);
      await updateOrder(current.id, {
        version: current.version,
        tableId: targetTable.id,
      });
      setMoveSourceTable(null);
      await loadTables();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        onConflictToast('This order was changed on another device.');
        setMoveSourceTable(null);
        await loadTables();
      } else {
        setError(err instanceof Error ? err.message : 'Failed to move table');
      }
    } finally {
      setMoveBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Area Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSelectedArea('ALL')}
            className={`h-11 px-4 rounded-xl text-sm font-semibold cursor-pointer ${
              selectedArea === 'ALL'
                ? 'bg-orange-500 text-slate-950'
                : 'bg-slate-900 border border-slate-800 text-slate-200 hover:bg-slate-800'
            }`}
          >
            All Areas
          </button>
          {areas.map((area) => (
            <button
              key={area}
              type="button"
              onClick={() => setSelectedArea(area)}
              className={`h-11 px-4 rounded-xl text-sm font-semibold cursor-pointer ${
                selectedArea === area
                  ? 'bg-orange-500 text-slate-950'
                  : 'bg-slate-900 border border-slate-800 text-slate-200 hover:bg-slate-800'
              }`}
            >
              {area}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-3 text-xs">
          <span className="flex items-center gap-1.5 text-emerald-300">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-400" /> Free
          </span>
          <span className="flex items-center gap-1.5 text-orange-300">
            <span className="w-2.5 h-2.5 rounded-full bg-orange-400" /> Occupied
          </span>
          <span className="flex items-center gap-1.5 text-sky-300">
            <span className="w-2.5 h-2.5 rounded-full bg-sky-400" /> Billed
          </span>
        </div>
      </div>

      {error && (
        <div className="rounded-xl bg-rose-950/70 border border-rose-800 p-3 text-sm text-rose-200">
          {error}
        </div>
      )}

      {/* Tables Grid */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
        {visibleTables.map((t) => {
          const isBilled = t.orderStatus === 'BILLED';
          const isOccupied = Boolean(t.openOrderId) && !isBilled;

          const cardStyle = isBilled
            ? 'bg-sky-950/35 border-sky-500/60 hover:border-sky-400'
            : isOccupied
              ? 'bg-orange-950/35 border-orange-500/60 hover:border-orange-400'
              : 'bg-emerald-950/20 border-emerald-600/40 hover:border-emerald-400';

          const statusLabel = isBilled
            ? 'Billed · Awaiting Payment'
            : isOccupied
              ? t.orderStatus === 'HELD'
                ? 'Held'
                : 'Occupied'
              : `Free · ${t.seats} seats`;

          return (
            <div
              key={t.id}
              data-testid={`table-tile-${t.name}`}
              className={`rounded-2xl border p-4 flex flex-col justify-between gap-3 transition-colors ${cardStyle}`}
            >
              <button
                type="button"
                disabled={loading}
                onClick={() => void handleTileClick(t)}
                className="text-left space-y-2 w-full cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-2xl font-bold text-white">{t.name}</span>
                  <span className="text-xs px-2 py-0.5 rounded bg-slate-900/80 text-slate-300">
                    {t.areaName}
                  </span>
                </div>

                <p
                  className={`text-xs font-semibold ${
                    isBilled
                      ? 'text-sky-300'
                      : isOccupied
                        ? 'text-orange-300'
                        : 'text-emerald-300'
                  }`}
                >
                  {statusLabel}
                </p>

                {t.openOrderId && (
                  <div className="space-y-1 pt-1 text-sm">
                    <div className="flex items-center justify-between text-slate-200">
                      <span>Order #{t.orderNumber}</span>
                      <span className="font-mono font-bold text-white">
                        {formatRupees(t.runningTotalPaise ?? 0)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-xs text-slate-400">
                      <span>{t.guests ?? 1} guests</span>
                      <span>{t.minutesOpen ?? 0} min open</span>
                    </div>
                    {(t.readyAt || t.kitchenStatus) && (
                      <div className="pt-1">
                        <span
                          data-testid={`table-kitchen-status-${t.name}`}
                          className={`inline-block px-2 py-0.5 rounded-full text-[11px] font-bold ${
                            t.readyAt || t.kitchenStatus === 'READY' || t.kitchenStatus === 'SERVED'
                              ? 'bg-emerald-500 text-slate-950'
                              : t.kitchenStatus === 'PREPARING'
                                ? 'bg-amber-500/20 text-amber-300'
                                : t.kitchenStatus === 'SENT'
                                  ? 'bg-sky-500/20 text-sky-300'
                                  : 'bg-slate-800 text-slate-300'
                          }`}
                        >
                          {t.readyAt || t.kitchenStatus === 'READY' || t.kitchenStatus === 'SERVED'
                            ? '✓ Ready'
                            : t.kitchenStatus === 'PREPARING'
                              ? '🔥 Preparing'
                              : t.kitchenStatus === 'SENT'
                                ? '🍳 Sent'
                                : '⏳ Unsent'}
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </button>

              {t.openOrderId && !isBilled && (
                <button
                  type="button"
                  onClick={() => setMoveSourceTable(t)}
                  className="h-10 w-full rounded-xl bg-slate-900/90 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-slate-200 cursor-pointer"
                >
                  Move Table
                </button>
              )}
            </div>
          );
        })}
      </div>

      {/* Guest Count Modal */}
      {guestPromptTable && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Start order on ${guestPromptTable.name}`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
        >
          <div className="w-full max-w-sm rounded-2xl bg-slate-900 border border-slate-800 p-6 space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="text-xl font-bold text-white">
                Table {guestPromptTable.name} · Guests
              </h2>
              <button
                type="button"
                onClick={() => setGuestPromptTable(null)}
                className="h-10 px-3 rounded-lg bg-slate-800 text-sm text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2">
              {GUEST_QUICK_OPTIONS.map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setGuestCount(n)}
                  className={`h-13 rounded-xl font-bold text-lg cursor-pointer ${
                    guestCount === n
                      ? 'bg-orange-500 text-slate-950'
                      : 'bg-slate-800 text-white hover:bg-slate-700'
                  }`}
                >
                  {n}
                </button>
              ))}
            </div>

            <div className="space-y-1">
              <label htmlFor="guest-count-input" className="block text-xs text-slate-400">
                Or enter guest count
              </label>
              <input
                id="guest-count-input"
                type="number"
                min={1}
                max={200}
                value={guestCount}
                onChange={(e) => setGuestCount(Math.max(1, Number(e.target.value) || 1))}
                className="w-full h-12 px-3 rounded-xl bg-slate-950 border border-slate-700 text-white font-mono text-lg"
              />
            </div>

            <button
              type="button"
              onClick={() => {
                const target = guestPromptTable;
                setGuestPromptTable(null);
                onStartTableOrder(target, guestCount);
              }}
              className="w-full h-13 rounded-xl bg-orange-500 hover:bg-orange-400 text-slate-950 font-bold text-base cursor-pointer"
            >
              Start Order
            </button>
          </div>
        </div>
      )}

      {/* Move Table Modal */}
      {moveSourceTable && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Move order from ${moveSourceTable.name}`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
        >
          <div className="w-full max-w-md rounded-2xl bg-slate-900 border border-slate-800 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-white">
                Move Order #{moveSourceTable.orderNumber} from {moveSourceTable.name}
              </h2>
              <button
                type="button"
                onClick={() => setMoveSourceTable(null)}
                className="h-10 px-3 rounded-lg bg-slate-800 text-sm text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
            </div>

            {freeTables.length === 0 ? (
              <p className="text-sm text-slate-400">No free tables available.</p>
            ) : (
              <div className="grid grid-cols-2 gap-2 max-h-72 overflow-y-auto">
                {freeTables.map((ft) => (
                  <button
                    key={ft.id}
                    type="button"
                    disabled={moveBusy}
                    onClick={() => void handleMoveTable(ft)}
                    className="h-14 px-4 rounded-xl bg-slate-950 border border-slate-800 hover:border-orange-500 text-left cursor-pointer"
                  >
                    <p className="font-bold text-white">{ft.name}</p>
                    <p className="text-xs text-slate-400">{ft.areaName}</p>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
