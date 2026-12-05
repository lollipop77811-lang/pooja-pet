import { formatRupees } from '@restaurant-saas/pricing';
import type {
  OrderType,
  PosOrderSummary,
  TableStatusItem,
} from '@restaurant-saas/shared-types';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ApiError } from '../data-access/http.ts';
import {
  cancelOrder,
  fetchOrder,
  fetchOrders,
  fetchTablesStatus,
  holdOrder,
  resumeOrder,
  updateOrder,
} from '../data-access/pos-api.ts';
import { connectRealtimeSocket } from '../data-access/realtime-client.ts';

interface RunningOrdersViewProps {
  outletId: string;
  showTables: boolean;
  onOpenOrder: (order: PosOrderSummary) => void;
  onConflictToast: (message: string) => void;
}

const RUNNING_STATUSES = new Set(['OPEN', 'HELD', 'BILLED']);

export function RunningOrdersView({
  outletId,
  showTables,
  onOpenOrder,
  onConflictToast,
}: RunningOrdersViewProps) {
  const [orders, setOrders] = useState<PosOrderSummary[]>([]);
  const [tables, setTables] = useState<TableStatusItem[]>([]);
  const [typeFilter, setTypeFilter] = useState<'ALL' | OrderType>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [cancelTarget, setCancelTarget] = useState<PosOrderSummary | null>(null);
  const [cancelReason, setCancelReason] = useState('Customer cancelled');
  const [moveTargetOrder, setMoveTargetOrder] = useState<PosOrderSummary | null>(null);

  const loadData = useCallback(async () => {
    try {
      const [allOrders, tableList] = await Promise.all([
        fetchOrders(outletId),
        showTables ? fetchTablesStatus(outletId) : Promise.resolve([]),
      ]);
      setOrders(allOrders.filter((o) => RUNNING_STATUSES.has(o.status)));
      setTables(tableList);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load running orders');
    }
  }, [outletId, showTables]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    return connectRealtimeSocket({
      outletId,
      onResyncNeeded: () => {
        void loadData();
      },
      onOrderUpdated: () => {
        void loadData();
      },
      onOrderReady: () => {
        void loadData();
      },
    });
  }, [outletId, loadData]);

  const filteredOrders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return orders.filter((o) => {
      if (typeFilter !== 'ALL' && o.orderType !== typeFilter) return false;
      if (!q) return true;
      const numMatch = String(o.orderNumber).includes(q.replace(/^#/, ''));
      const custNameMatch = (o.customerName ?? '').toLowerCase().includes(q);
      const custPhoneMatch = (o.customerPhone ?? '').toLowerCase().includes(q);
      return numMatch || custNameMatch || custPhoneMatch;
    });
  }, [orders, typeFilter, searchQuery]);

  const readyForPickupOrders = useMemo(
    () =>
      orders.filter(
        (o) =>
          (o.orderType === 'TAKEAWAY' || o.orderType === 'DELIVERY') &&
          Boolean(o.readyAt),
      ),
    [orders],
  );

  const freeTables = useMemo(
    () => tables.filter((t) => !t.openOrderId),
    [tables],
  );

  const runOrderAction = async (orderId: string, fn: () => Promise<void>) => {
    setBusyOrderId(orderId);
    setError(null);
    try {
      await fn();
      await loadData();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        onConflictToast('This order was changed on another device.');
        await loadData();
      } else {
        setError(err instanceof Error ? err.message : 'Order action failed');
      }
    } finally {
      setBusyOrderId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          {(['ALL', 'DINE_IN', 'TAKEAWAY', 'DELIVERY'] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTypeFilter(t)}
              className={`h-11 px-4 rounded-xl text-sm font-semibold cursor-pointer ${
                typeFilter === t
                  ? 'bg-orange-500 text-slate-950'
                  : 'bg-slate-900 border border-slate-800 text-slate-200 hover:bg-slate-800'
              }`}
            >
              {t === 'ALL' ? 'All Types' : t.replace('_', ' ')}
            </button>
          ))}
        </div>

        <input
          type="search"
          aria-label="Search running orders"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Search order # or customer..."
          className="w-72 h-11 px-3 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white"
        />
      </div>

      {error && (
        <div className="rounded-xl bg-rose-950/70 border border-rose-800 p-3 text-sm text-rose-200">
          {error}
        </div>
      )}

      {readyForPickupOrders.length > 0 && (
        <section
          data-testid="ready-for-pickup-list"
          className="rounded-2xl bg-emerald-950/60 border border-emerald-700/70 p-4 space-y-2"
        >
          <h3 className="text-sm font-extrabold uppercase tracking-wider text-emerald-300">
            Ready for pick-up ({readyForPickupOrders.length})
          </h3>
          <div className="flex flex-wrap gap-2">
            {readyForPickupOrders.map((o) => (
              <button
                key={o.id}
                type="button"
                data-testid={`pickup-ready-order-${o.orderNumber}`}
                onClick={() =>
                  void runOrderAction(o.id, async () => {
                    const fresh = await fetchOrder(o.id);
                    onOpenOrder(fresh);
                  })
                }
                className="px-3 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-extrabold cursor-pointer"
              >
                Order #{o.orderNumber} · {o.orderType}
                {o.customerName ? ` (${o.customerName})` : ''}
              </button>
            ))}
          </div>
        </section>
      )}

      {filteredOrders.length === 0 ? (
        <div className="rounded-2xl bg-slate-900 border border-slate-800 p-8 text-center text-slate-400">
          No running orders match the current filter.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredOrders.map((order) => {
            const busy = busyOrderId === order.id;
            const statusColor =
              order.status === 'BILLED'
                ? 'bg-sky-500/20 text-sky-300'
                : order.status === 'HELD'
                  ? 'bg-amber-500/20 text-amber-300'
                  : 'bg-emerald-500/20 text-emerald-300';

            const activeItems = (order.items ?? []).filter((i) => i.status === 'ACTIVE');
            const kitchenBadge = order.readyAt
              ? { icon: '✓', label: 'Ready', cls: 'bg-emerald-500 text-slate-950' }
              : activeItems.some((i) => i.kitchenStatus === 'PREPARING')
                ? { icon: '🔥', label: 'Preparing', cls: 'bg-amber-500/20 text-amber-300' }
                : activeItems.some((i) => (i.sentQty ?? 0) > 0 || i.kitchenStatus === 'SENT')
                  ? { icon: '🍳', label: 'Sent', cls: 'bg-sky-500/20 text-sky-300' }
                  : { icon: '⏳', label: 'Unsent', cls: 'bg-slate-800 text-slate-300' };

            return (
              <div
                key={order.id}
                data-testid={`running-order-${order.orderNumber}`}
                className="rounded-2xl bg-slate-900 border border-slate-800 p-4 flex flex-col justify-between gap-4"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-lg font-bold text-white">
                      Order #{order.orderNumber}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <span
                        data-testid={`running-kitchen-status-${order.orderNumber}`}
                        className={`px-2 py-0.5 rounded-full text-xs font-bold ${kitchenBadge.cls}`}
                      >
                        {kitchenBadge.icon} {kitchenBadge.label}
                      </span>
                      {order.readyAt && (
                        <span
                          data-testid={`order-ready-badge-${order.orderNumber}`}
                          className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-500 text-slate-950"
                        >
                          READY
                        </span>
                      )}
                      <span className={`px-2.5 py-0.5 rounded-full text-xs font-semibold ${statusColor}`}>
                        {order.status}
                      </span>
                    </div>
                  </div>

                  <div className="text-xs text-slate-400 flex items-center justify-between">
                    <span>
                      {order.orderType.replace('_', ' ')}
                      {order.table ? ` · ${order.table.name}` : ''}
                    </span>
                    <span className="font-mono text-sm font-bold text-orange-300">
                      {formatRupees(order.totals?.grandTotalPaise ?? 0)}
                    </span>
                  </div>

                  {order.customerName && (
                    <p className="text-xs text-slate-300">Customer: {order.customerName}</p>
                  )}
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void runOrderAction(order.id, async () => {
                        const fresh = await fetchOrder(order.id);
                        onOpenOrder(fresh);
                      })
                    }
                    className="h-10 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-white cursor-pointer"
                  >
                    Open
                  </button>

                  {order.status === 'OPEN' && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void runOrderAction(order.id, async () => {
                          await holdOrder(order.id, order.version);
                        })
                      }
                      className="h-10 px-3 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-xs font-semibold text-amber-300 cursor-pointer"
                    >
                      Hold
                    </button>
                  )}

                  {order.status === 'HELD' && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void runOrderAction(order.id, async () => {
                          const resumed = await resumeOrder(order.id, order.version);
                          onOpenOrder(resumed);
                        })
                      }
                      className="h-10 px-3 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-xs font-semibold text-emerald-300 cursor-pointer"
                    >
                      Resume
                    </button>
                  )}

                  {showTables &&
                    order.orderType === 'DINE_IN' &&
                    order.status !== 'BILLED' && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setMoveTargetOrder(order)}
                        className="h-10 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 cursor-pointer"
                      >
                        Move Table
                      </button>
                    )}

                  {order.status !== 'BILLED' && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setCancelReason('Customer cancelled');
                        setCancelTarget(order);
                      }}
                      className="h-10 px-3 rounded-lg bg-rose-950/70 hover:bg-rose-900 text-xs font-semibold text-rose-300 cursor-pointer"
                    >
                      Cancel
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Cancel Reason Modal */}
      {cancelTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Cancel Order #${cancelTarget.orderNumber}`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
        >
          <div className="w-full max-w-md rounded-2xl bg-slate-900 border border-slate-800 p-6 space-y-4">
            <h2 className="text-lg font-bold text-white">
              Cancel Order #{cancelTarget.orderNumber}
            </h2>
            <div className="space-y-1">
              <label htmlFor="cancel-reason-input" className="block text-sm text-slate-300">
                Cancellation Reason
              </label>
              <input
                id="cancel-reason-input"
                type="text"
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                className="w-full h-12 px-3 rounded-xl bg-slate-950 border border-slate-700 text-white"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCancelTarget(null)}
                className="h-11 px-4 rounded-xl bg-slate-800 text-sm text-slate-300 cursor-pointer"
              >
                Keep Order
              </button>
              <button
                type="button"
                disabled={!cancelReason.trim() || busyOrderId === cancelTarget.id}
                onClick={() => {
                  const target = cancelTarget;
                  const reason = cancelReason.trim();
                  setCancelTarget(null);
                  void runOrderAction(target.id, async () => {
                    await cancelOrder(target.id, target.version, reason);
                  });
                }}
                className="h-11 px-4 rounded-xl bg-rose-600 hover:bg-rose-500 text-sm font-bold text-white cursor-pointer"
              >
                Confirm Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Move Table Modal */}
      {moveTargetOrder && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Move Order #${moveTargetOrder.orderNumber}`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
        >
          <div className="w-full max-w-md rounded-2xl bg-slate-900 border border-slate-800 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-white">
                Move Order #{moveTargetOrder.orderNumber} to Table
              </h2>
              <button
                type="button"
                onClick={() => setMoveTargetOrder(null)}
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
                    onClick={() => {
                      const target = moveTargetOrder;
                      setMoveTargetOrder(null);
                      void runOrderAction(target.id, async () => {
                        await updateOrder(target.id, {
                          version: target.version,
                          tableId: ft.id,
                        });
                      });
                    }}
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
