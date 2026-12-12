import { formatRupees } from '@restaurant-saas/pricing';
import type {
  AggregatorType,
  OrderItemSummary,
  OrderType,
  OutletSummary,
  PosMenuItem,
  PosMenuResponse,
  PosOrderSummary,
  TableStatusItem,
} from '@restaurant-saas/shared-types';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { ApiError, type ConnectionState } from '../data-access/http.ts';
import {
  addOrderItems,
  createOrder,
  fetchKots,
  fetchOrder,
  fetchTablesStatus,
  holdOrder,
  reprintKot,
  requestApproval,
  sendOrderKot,
  updateOrderItem,
  voidOrderItem,
} from '../data-access/pos-api.ts';
import { connectRealtimeSocket } from '../data-access/realtime-client.ts';
import { ManagerApprovalModal } from './ManagerApprovalModal.tsx';
import { VariantAddonModal } from './VariantAddonModal.tsx';

interface OrderScreenProps {
  outlet: OutletSummary;
  menu: PosMenuResponse | null;
  menuError: string | null;
  channelCode: string;
  onChannelChange: (channelCode: string) => void;
  connection: ConnectionState;
  activeOrder: PosOrderSummary | null;
  draftTable: { tableId: string; guests: number } | null;
  onOrderChange: (order: PosOrderSummary | null) => void;
  onConflictToast: (message: string) => void;
  onGoToBill?: () => void;
}

interface PendingRetryAction {
  label: string;
  run: () => Promise<void>;
}

function foodDotClass(foodType: PosMenuItem['foodType']): string {
  if (foodType === 'VEG') return 'bg-emerald-500';
  if (foodType === 'NON_VEG') return 'bg-rose-500';
  if (foodType === 'EGG') return 'bg-amber-400';
  return 'bg-slate-500';
}

export function OrderScreen({
  outlet,
  menu,
  menuError,
  channelCode,
  onChannelChange,
  connection,
  activeOrder,
  draftTable,
  onOrderChange,
  onConflictToast,
  onGoToBill,
}: OrderScreenProps) {
  const isCloudKitchen = outlet.businessType === 'CLOUD_KITCHEN';
  const canDineIn = !isCloudKitchen && outlet.modules?.dineIn === true;

  const allowedOrderTypes = useMemo<OrderType[]>(() => {
    const list: OrderType[] = [];
    if (canDineIn) list.push('DINE_IN');
    list.push('TAKEAWAY', 'DELIVERY');
    return list;
  }, [canDineIn]);

  const [orderType, setOrderType] = useState<OrderType>(
    isCloudKitchen ? 'DELIVERY' : canDineIn ? 'DINE_IN' : 'TAKEAWAY',
  );
  const [tableId, setTableId] = useState<string>('');
  const [tables, setTables] = useState<TableStatusItem[]>([]);
  const [aggregator, setAggregator] = useState<AggregatorType>('ZOMATO');
  const [aggregatorOrderRef, setAggregatorOrderRef] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');

  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);

  const [order, setOrderState] = useState<PosOrderSummary | null>(activeOrder);
  const setOrder = (next: PosOrderSummary | null) => {
    setOrderState(next);
    onOrderChange(next);
  };

  useEffect(() => {
    setOrderState(activeOrder);
    if (activeOrder) {
      setOrderType(activeOrder.orderType);
      if (activeOrder.table?.id) {
        setTableId(activeOrder.table.id);
      }
      setOptimisticItems([]);
      setActionError(null);
      setConflictNotice(null);
    } else if (draftTable) {
      setOrderType('DINE_IN');
      setTableId(draftTable.tableId);
      setOptimisticItems([]);
    }
  }, [activeOrder, draftTable]);
  const [optimisticItems, setOptimisticItems] = useState<OrderItemSummary[]>([]);
  const [inFlight, setInFlight] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [retryAction, setRetryAction] = useState<PendingRetryAction | null>(null);
  const [conflictNotice, setConflictNotice] = useState<string | null>(null);

  const [pickerItem, setPickerItem] = useState<PosMenuItem | null>(null);
  const [approvalTarget, setApprovalTarget] = useState<{
    itemId: string;
    version: number;
    mode: 'void' | 'reduce';
    nextQty?: number;
    isSent: boolean;
  } | null>(null);
  const [approvalLoading, setApprovalLoading] = useState(false);
  const [approvalError, setApprovalError] = useState<string | null>(null);
  const [editingNoteItemId, setEditingNoteItemId] = useState<string | null>(null);
  const [editingNoteValue, setEditingNoteValue] = useState('');
  const [voidAndReaddItemId, setVoidAndReaddItemId] = useState<string | null>(null);
  const [kotNotice, setKotNotice] = useState<string | null>(null);

  const kotMode =
    typeof outlet.settings?.kotMode === 'string'
      ? outlet.settings.kotMode
      : isCloudKitchen
        ? 'AUTO_ON_SAVE'
        : 'MANUAL';

  // Cloud kitchens can switch freely between TAKEAWAY, DELIVERY, and ONLINE channels.

  // Load tables for dine-in outlets
  useEffect(() => {
    if (!canDineIn) return;
    void fetchTablesStatus(outlet.id)
      .then((list) => {
        setTables(list);
        if (!tableId) {
          const free = list.find((t) => !t.openOrderId);
          if (free) setTableId(free.id);
        }
      })
      .catch(() => {});
  }, [canDineIn, outlet.id, tableId]);

  const filteredItems = useMemo(() => {
    if (!menu) return [];
    const q = searchQuery.trim().toLowerCase();
    return menu.items.filter((item) => {
      if (selectedCategoryId && item.categoryId !== selectedCategoryId) return false;
      if (q && !item.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [menu, selectedCategoryId, searchQuery]);

  const activeCartItems = useMemo(() => {
    if (optimisticItems.length > 0) return optimisticItems;
    return (order?.items ?? []).filter((i) => i.status === 'ACTIVE');
  }, [order, optimisticItems]);

  const unsentCount = useMemo(
    () =>
      activeCartItems.reduce(
        (sum, ci) => sum + Math.max(0, ci.qty - (ci.sentQty ?? 0)),
        0,
      ),
    [activeCartItems],
  );

  const hasSentItems = useMemo(
    () => activeCartItems.some((ci) => (ci.sentQty ?? 0) > 0),
    [activeCartItems],
  );

  // Live WebSocket updates for the active order
  useEffect(() => {
    const activeOrderId = order?.id;
    if (!activeOrderId) return;
    const refreshActiveOrder = () => {
      void fetchOrder(activeOrderId)
        .then((fresh) => setOrderState(fresh))
        .catch(() => {});
    };
    return connectRealtimeSocket({
      outletId: outlet.id,
      onResyncNeeded: refreshActiveOrder,
      onKotCreated: (ev) => {
        if (ev.orderId === activeOrderId) refreshActiveOrder();
      },
      onKotUpdated: (ev) => {
        if (ev.orderId === activeOrderId) refreshActiveOrder();
      },
      onKotRecalled: (ev) => {
        if (ev.orderId === activeOrderId) refreshActiveOrder();
      },
      onOrderUpdated: (ev) => {
        if (ev.orderId === activeOrderId) refreshActiveOrder();
      },
      onOrderReady: (ev) => {
        if (ev.orderId === activeOrderId) refreshActiveOrder();
      },
    });
  }, [outlet.id, order?.id]);

  const handleOrderConflict = async (orderId: string, err: ApiError) => {
    onConflictToast('This order was changed on another device.');
    const body = err.body as { currentOrder?: PosOrderSummary } | undefined;
    if (body?.currentOrder) {
      setOrder(body.currentOrder);
      setOptimisticItems([]);
      setConflictNotice(
        `This order was changed on another device — reloaded (v${body.currentOrder.version}).`,
      );
      return;
    }
    const latest = await fetchOrder(orderId);
    setOrder(latest);
    setOptimisticItems([]);
    setConflictNotice(
      `This order was changed on another device — reloaded (v${latest.version}).`,
    );
  };

  const executeAddItem = async (
    item: PosMenuItem,
    selection: { variantId: string; addonIds: string[]; notes?: string },
  ) => {
    const variant = item.variants.find((v) => v.id === selection.variantId) ?? item.variants[0];
    if (!variant) return;

    const addonLookup = new Map(
      (menu?.addonGroups ?? []).flatMap((g) => g.addons.map((a) => [a.id, a])),
    );
    const chosenAddons = selection.addonIds
      .map((id) => addonLookup.get(id))
      .filter((a): a is NonNullable<typeof a> => Boolean(a))
      .map((a) => ({ id: a.id, name: a.name, pricePaise: a.pricePaise }));

    const itemClientId = crypto.randomUUID();
    const orderClientId = order ? order.clientId : crypto.randomUUID();

    // Optimistic preview line
    const baseActive = (order?.items ?? []).filter((i) => i.status === 'ACTIVE');
    const previewItem: OrderItemSummary = {
      id: `optimistic-${itemClientId}`,
      clientId: itemClientId,
      menuItemId: item.id,
      variantId: variant.id,
      itemName: item.name,
      variantName: variant.name,
      unitPricePaise: variant.pricePaise,
      addons: chosenAddons,
      qty: 1,
      taxRateBp: item.taxRateBp,
      notes: selection.notes ?? null,
      status: 'ACTIVE',
    };

    const runRequest = async () => {
      setInFlight(true);
      setActionError(null);
      setConflictNotice(null);
      setRetryAction(null);
      setOptimisticItems([...baseActive, previewItem]);

      try {
        if (!order) {
          if (orderType === 'DINE_IN' && !tableId) {
            throw new Error('Select a dining table for Dine-In orders');
          }
          if (channelCode === 'ONLINE' && !aggregatorOrderRef.trim()) {
            throw new Error('Enter the platform order number for Online orders');
          }

          const created = await createOrder({
            clientId: orderClientId,
            outletId: outlet.id,
            orderType,
            channelCode,
            ...(orderType === 'DINE_IN'
              ? { tableId, ...(draftTable?.guests ? { guests: draftTable.guests } : {}) }
              : {}),
            ...(channelCode === 'ONLINE'
              ? { aggregator, aggregatorOrderRef: aggregatorOrderRef.trim() }
              : {}),
            ...(customerName.trim() ? { customerName: customerName.trim() } : {}),
            ...(customerPhone.trim() ? { customerPhone: customerPhone.trim() } : {}),
            items: [
              {
                clientId: itemClientId,
                variantId: variant.id,
                qty: 1,
                addonIds: selection.addonIds,
                notes: selection.notes,
              },
            ],
          });
          setOrder(created);
          setOptimisticItems([]);
        } else {
          const updated = await addOrderItems(order.id, {
            version: order.version,
            items: [
              {
                clientId: itemClientId,
                variantId: variant.id,
                qty: 1,
                addonIds: selection.addonIds,
                notes: selection.notes,
              },
            ],
          });
          setOrder(updated);
          setOptimisticItems([]);
        }
      } catch (err) {
        setOptimisticItems([]);
        if (err instanceof ApiError && err.status === 409 && order) {
          await handleOrderConflict(order.id, err);
        } else {
          setActionError(err instanceof Error ? err.message : 'Failed to update order');
          setRetryAction({ label: `Retry adding ${item.name}`, run: runRequest });
        }
      } finally {
        setInFlight(false);
      }
    };

    await runRequest();
  };

  const handleItemTap = (item: PosMenuItem) => {
    if (!item.isAvailable || inFlight) return;
    if (item.variants.length === 1 && item.addonGroupIds.length === 0) {
      void executeAddItem(item, { variantId: item.variants[0].id, addonIds: [] });
      return;
    }
    setPickerItem(item);
  };

  const handleSearchKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const firstMatch = filteredItems.find((i) => i.isAvailable);
    if (firstMatch) {
      handleItemTap(firstMatch);
      setSearchQuery('');
    }
  };

  const handleQtyChange = async (
    cartItem: OrderItemSummary,
    delta: number,
    approvalId?: string,
    reason?: string,
  ) => {
    if (!order || inFlight) return;
    const nextQty = cartItem.qty + delta;
    if (nextQty < 1) {
      await handleVoidItem(cartItem, approvalId, reason);
      return;
    }

    const sentQty = cartItem.sentQty ?? 0;
    if (sentQty > 0 && nextQty < sentQty && !approvalId) {
      setApprovalTarget({
        itemId: cartItem.id,
        version: order.version,
        mode: 'reduce',
        nextQty,
        isSent: true,
      });
      setApprovalError(null);
      return;
    }

    const runQty = async () => {
      setInFlight(true);
      setActionError(null);
      setConflictNotice(null);
      setRetryAction(null);
      setOptimisticItems(
        activeCartItems.map((i) => (i.id === cartItem.id ? { ...i, qty: nextQty } : i)),
      );
      try {
        const updated = await updateOrderItem(order.id, cartItem.id, {
          version: order.version,
          qty: nextQty,
          ...(approvalId ? { approvalId, reason } : {}),
        });
        setOrder(updated);
        setOptimisticItems([]);
      } catch (err) {
        setOptimisticItems([]);
        if (err instanceof ApiError && err.status === 403 && !approvalId) {
          setApprovalTarget({
            itemId: cartItem.id,
            version: order.version,
            mode: 'reduce',
            nextQty,
            isSent: sentQty > 0,
          });
          setApprovalError(null);
        } else if (err instanceof ApiError && err.status === 409) {
          await handleOrderConflict(order.id, err);
        } else {
          setActionError(err instanceof Error ? err.message : 'Failed to update quantity');
          setRetryAction({ label: 'Retry quantity change', run: runQty });
        }
      } finally {
        setInFlight(false);
      }
    };

    await runQty();
  };

  const handleVoidItem = async (
    cartItem: OrderItemSummary,
    approvalId?: string,
    reason = 'Removed from cart',
  ) => {
    if (!order || inFlight) return;
    const sentQty = cartItem.sentQty ?? 0;
    if (sentQty > 0 && connection === 'offline') {
      setActionError('Voiding sent items requires manager approval (Needs internet).');
      return;
    }
    if (sentQty > 0 && !approvalId) {
      setApprovalTarget({
        itemId: cartItem.id,
        version: order.version,
        mode: 'void',
        isSent: true,
      });
      setApprovalError(null);
      return;
    }

    setInFlight(true);
    setActionError(null);
    setConflictNotice(null);
    setRetryAction(null);
    try {
      const updated = await voidOrderItem(order.id, cartItem.id, {
        version: order.version,
        reason,
        ...(approvalId ? { approvalId } : {}),
      });
      setOrder(updated);
      setOptimisticItems([]);
      setVoidAndReaddItemId(null);
    } catch (err) {
      if (err instanceof ApiError && err.status === 403 && !approvalId) {
        setApprovalTarget({
          itemId: cartItem.id,
          version: order.version,
          mode: 'void',
          isSent: sentQty > 0,
        });
        setApprovalError(null);
      } else if (err instanceof ApiError && err.status === 409) {
        await handleOrderConflict(order.id, err);
      } else {
        setActionError(err instanceof Error ? err.message : 'Failed to remove item');
      }
    } finally {
      setInFlight(false);
    }
  };

  const handleSaveNotes = async (cartItem: OrderItemSummary) => {
    if (!order || inFlight) return;
    setInFlight(true);
    setActionError(null);
    try {
      const updated = await updateOrderItem(order.id, cartItem.id, {
        version: order.version,
        notes: editingNoteValue.trim() || null,
      });
      setOrder(updated);
      setEditingNoteItemId(null);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        await handleOrderConflict(order.id, err);
      } else {
        setActionError(err instanceof Error ? err.message : 'Failed to update notes');
      }
    } finally {
      setInFlight(false);
    }
  };

  const handleReprintKot = async () => {
    if (!order || inFlight || connection === 'offline') return;
    setInFlight(true);
    setActionError(null);
    setKotNotice(null);
    try {
      const kots = await fetchKots({ outletId: outlet.id });
      const orderKots = kots.filter((k) => k.orderId === order.id);
      if (orderKots.length === 0) {
        setKotNotice('No KOTs found to reprint for this order.');
        return;
      }
      const latest = orderKots[orderKots.length - 1];
      await reprintKot(latest.id);
      setKotNotice(`KOT #${latest.kotNumber} sent for reprint.`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to reprint KOT');
    } finally {
      setInFlight(false);
    }
  };

  const handleHoldCurrentOrder = async () => {
    if (!order || order.status !== 'OPEN' || inFlight || connection === 'offline') return;
    setInFlight(true);
    setActionError(null);
    setConflictNotice(null);
    try {
      const held = await holdOrder(order.id, order.version);
      setOrder(held);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        await handleOrderConflict(order.id, err);
      } else {
        setActionError(err instanceof Error ? err.message : 'Failed to hold order');
      }
    } finally {
      setInFlight(false);
    }
  };

  const handleResetOrder = () => {
    setOrder(null);
    setOptimisticItems([]);
    setActionError(null);
    setRetryAction(null);
    setConflictNotice(null);
    setAggregatorOrderRef('');
    setCustomerName('');
    setCustomerPhone('');
    searchRef.current?.focus();
  };

  const totals = order?.totals;
  const taxTotalPaise = (totals?.cgstPaise ?? 0) + (totals?.sgstPaise ?? 0);

  return (
    <div className="grid grid-cols-12 gap-4 h-full">
      {/* Left/Center: Order controls + Category + Menu Grid */}
      <div className="col-span-8 flex flex-col gap-4 min-h-0">
        {/* Order Type, Channel & Customer Metadata */}
        <div className="rounded-2xl bg-slate-900 border border-slate-800 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              {allowedOrderTypes.map((type) => (
                <button
                  key={type}
                  type="button"
                  disabled={order !== null}
                  onClick={() => {
                    setOrderType(type);
                    if (type === 'DINE_IN' && channelCode === 'ONLINE') {
                      onChannelChange('DINE_IN');
                    } else if (type === 'TAKEAWAY' && channelCode !== 'TAKEAWAY') {
                      onChannelChange('TAKEAWAY');
                    }
                  }}
                  className={`h-11 px-4 rounded-xl text-sm font-semibold disabled:opacity-60 cursor-pointer ${
                    orderType === type
                      ? 'bg-orange-500 text-slate-950'
                      : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
                  }`}
                >
                  {type.replace('_', ' ')}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              {(['DINE_IN', 'TAKEAWAY', 'DELIVERY', 'ONLINE'] as const).map((ch) => (
                <button
                  key={ch}
                  type="button"
                  disabled={order !== null}
                  onClick={() => onChannelChange(ch)}
                  className={`h-10 px-3 rounded-lg text-xs font-semibold disabled:opacity-60 cursor-pointer ${
                    channelCode === ch
                      ? 'bg-slate-100 text-slate-950'
                      : 'bg-slate-950 border border-slate-800 text-slate-300'
                  }`}
                >
                  {ch}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
            {orderType === 'DINE_IN' && canDineIn && (
              <select
                aria-label="Dining Table"
                disabled={order !== null}
                value={tableId}
                onChange={(e) => setTableId(e.target.value)}
                className="h-11 px-3 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
              >
                <option value="">Select Table</option>
                {tables.map((t) => (
                  <option key={t.id} value={t.id} disabled={Boolean(t.openOrderId)}>
                    {t.name} ({t.areaName}){t.openOrderId ? ' - Occupied' : ''}
                  </option>
                ))}
              </select>
            )}

            {channelCode === 'ONLINE' && (
              <>
                <select
                  aria-label="Online Aggregator"
                  disabled={order !== null}
                  value={aggregator}
                  onChange={(e) => setAggregator(e.target.value as AggregatorType)}
                  className="h-11 px-3 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
                >
                  <option value="ZOMATO">Zomato</option>
                  <option value="SWIGGY">Swiggy</option>
                  <option value="OTHER">Other</option>
                </select>
                <input
                  type="text"
                  aria-label="Platform Order Ref"
                  disabled={order !== null}
                  value={aggregatorOrderRef}
                  onChange={(e) => {
                    setAggregatorOrderRef(e.target.value);
                    if (actionError?.includes('platform order number')) {
                      setActionError(null);
                      setRetryAction(null);
                    }
                  }}
                  placeholder="Platform Order # (required for Online)"
                  className={`h-11 px-3 rounded-xl bg-slate-950 border text-sm text-white ${
                    !aggregatorOrderRef.trim() && actionError?.includes('platform order number')
                      ? 'border-rose-500 ring-2 ring-rose-500/40'
                      : 'border-slate-700'
                  }`}
                />
              </>
            )}

            <input
              type="text"
              aria-label="Customer Name"
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              placeholder="Customer name (optional)"
              className="h-11 px-3 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
            />
            <input
              type="tel"
              aria-label="Customer Phone"
              value={customerPhone}
              onChange={(e) => setCustomerPhone(e.target.value)}
              placeholder="Phone (optional)"
              className="h-11 px-3 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
            />
          </div>
        </div>

        {/* Search bar */}
        <div className="flex items-center gap-3">
          <input
            ref={searchRef}
            id="menu-search"
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={handleSearchKeyDown}
            placeholder="Search item or scan barcode (Enter adds first match)..."
            className="flex-1 h-12 px-4 rounded-xl bg-slate-900 border border-slate-700 text-base text-white focus:outline-none focus:border-orange-500"
          />
        </div>

        {menuError && (
          <div className="rounded-xl bg-rose-950/60 border border-rose-800 p-3 text-sm text-rose-200">
            {menuError}
          </div>
        )}

        {/* Category Sidebar + Item Grid */}
        {menu && (
          <div className="grid grid-cols-12 gap-3 flex-1 min-h-0">
            <aside className="col-span-3 space-y-2 overflow-y-auto pr-1">
              <button
                type="button"
                onClick={() => setSelectedCategoryId(null)}
                className={`w-full h-12 px-3 rounded-xl text-left text-sm font-semibold cursor-pointer ${
                  selectedCategoryId === null
                    ? 'bg-orange-500/20 border border-orange-500 text-orange-300'
                    : 'bg-slate-900 border border-slate-800 text-slate-200'
                }`}
              >
                All Categories
              </button>
              {menu.categories.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setSelectedCategoryId(cat.id)}
                  className={`w-full h-12 px-3 rounded-xl text-left text-sm font-semibold cursor-pointer ${
                    selectedCategoryId === cat.id
                      ? 'bg-orange-500/20 border border-orange-500 text-orange-300'
                      : 'bg-slate-900 border border-slate-800 text-slate-200'
                  }`}
                >
                  {cat.name}
                </button>
              ))}
            </aside>

            <section className="col-span-9 grid grid-cols-2 lg:grid-cols-3 gap-3 content-start overflow-y-auto">
              {filteredItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  disabled={!item.isAvailable || inFlight}
                  onClick={() => handleItemTap(item)}
                  className={`min-h-24 rounded-xl border p-4 text-left flex flex-col justify-between transition-colors ${
                    item.isAvailable
                      ? 'bg-slate-900 border-slate-800 hover:border-orange-500/70 active:bg-slate-800 cursor-pointer'
                      : 'bg-slate-900/40 border-slate-800/50 opacity-45 cursor-not-allowed'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2 w-full">
                    <span className="font-semibold text-white text-sm leading-snug">
                      {item.name}
                    </span>
                    <span
                      className={`w-3 h-3 rounded-full shrink-0 mt-1 ${foodDotClass(item.foodType)}`}
                      title={item.foodType}
                    />
                  </div>
                  <div className="flex items-center justify-between w-full mt-2">
                    <span className="text-sm font-mono text-orange-300">
                      {item.variants[0] ? formatRupees(item.variants[0].pricePaise) : '--'}
                    </span>
                    {!item.isAvailable && (
                      <span className="text-[11px] px-2 py-0.5 rounded bg-rose-900 text-rose-200">
                        Unavailable
                      </span>
                    )}
                  </div>
                </button>
              ))}
            </section>
          </div>
        )}
      </div>

      {/* Right: Cart */}
      <aside className="col-span-4 rounded-2xl bg-slate-900 border border-slate-800 p-4 flex flex-col justify-between gap-4">
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <div>
            <h2 className="text-lg font-bold text-white">
              {order ? `Order #${order.orderNumber}` : 'New Order'}
            </h2>
            <p className="text-xs text-slate-400">
              {order ? `${order.status} · v${order.version}` : `${orderType} · ${channelCode}`}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {order?.status === 'OPEN' && (
              <button
                type="button"
                disabled={inFlight || connection === 'offline'}
                onClick={() => void handleHoldCurrentOrder()}
                className="h-10 px-3 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-xs font-semibold text-amber-300 disabled:opacity-40 cursor-pointer"
              >
                Hold
              </button>
            )}
            <button
              type="button"
              disabled={inFlight}
              onClick={handleResetOrder}
              className="h-10 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 disabled:opacity-40 cursor-pointer"
            >
              New Order
            </button>
          </div>
        </div>

        {conflictNotice && (
          <div className="rounded-xl bg-amber-950/70 border border-amber-700 p-3 text-xs text-amber-200">
            {conflictNotice}
          </div>
        )}

        {actionError && (
          <div className="rounded-xl bg-rose-950/70 border border-rose-800 p-3 space-y-2 text-xs text-rose-200">
            <p>{actionError}</p>
            {retryAction && (
              <button
                type="button"
                onClick={() => void retryAction.run()}
                className="h-9 px-3 rounded-lg bg-rose-700 hover:bg-rose-600 text-white font-semibold cursor-pointer"
              >
                {retryAction.label}
              </button>
            )}
          </div>
        )}

        {/* Cart Lines */}
        <div className="flex-1 overflow-y-auto space-y-2.5">
          {activeCartItems.length === 0 ? (
            <p className="text-sm text-slate-500 text-center py-10">
              Tap items on the left to start an order.
            </p>
          ) : (
            activeCartItems.map((ci) => {
              const unitWithAddons =
                ci.unitPricePaise +
                (ci.addons ?? []).reduce((s, a) => s + a.pricePaise, 0);
              const sentQty = ci.sentQty ?? 0;
              const isSent = sentQty > 0;
              const kStatus = ci.kitchenStatus ?? (isSent ? 'SENT' : 'UNSENT');
              const lineStatusLabel =
                kStatus === 'READY' || kStatus === 'SERVED'
                  ? 'Ready'
                  : kStatus === 'PREPARING'
                    ? 'Preparing'
                    : kStatus === 'SENT' || isSent
                      ? 'Sent'
                      : 'Unsent';
              const lineStatusClass =
                lineStatusLabel === 'Ready'
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : lineStatusLabel === 'Preparing'
                    ? 'bg-amber-500/20 text-amber-300'
                    : lineStatusLabel === 'Sent'
                      ? 'bg-sky-500/20 text-sky-300'
                      : 'bg-slate-800 text-slate-300';

              return (
                <div
                  key={ci.id}
                  data-testid={`cart-line-${ci.itemName}`}
                  className="rounded-xl bg-slate-950 border border-slate-800 p-3 space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="font-semibold text-sm text-white">
                          {ci.itemName}{' '}
                          <span className="text-slate-400 font-normal">({ci.variantName})</span>
                        </p>
                        <span
                          data-testid={`cart-line-status-${ci.itemName}`}
                          className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${lineStatusClass}`}
                        >
                          {lineStatusLabel}
                        </span>
                      </div>
                      {ci.addons.length > 0 && (
                        <p className="text-xs text-slate-400">
                          + {ci.addons.map((a) => a.name).join(', ')}
                        </p>
                      )}
                      {ci.notes && (
                        <p className="text-xs text-amber-300 italic">Note: {ci.notes}</p>
                      )}
                    </div>
                    <span className="font-mono text-sm text-orange-300">
                      {formatRupees(unitWithAddons * ci.qty)}
                    </span>
                  </div>

                  {editingNoteItemId === ci.id && !isSent && (
                    <div className="flex gap-2 items-center">
                      <input
                        type="text"
                        value={editingNoteValue}
                        onChange={(e) => setEditingNoteValue(e.target.value)}
                        placeholder="Kitchen note..."
                        className="flex-1 h-9 px-2.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
                      />
                      <button
                        type="button"
                        disabled={inFlight}
                        onClick={() => void handleSaveNotes(ci)}
                        className="h-9 px-3 rounded-lg bg-orange-500 text-slate-950 text-xs font-bold cursor-pointer"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingNoteItemId(null)}
                        className="h-9 px-2.5 rounded-lg bg-slate-800 text-xs text-slate-300 cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  )}

                  {voidAndReaddItemId === ci.id && isSent && (
                    <div
                      data-testid={`void-readd-notice-${ci.itemName}`}
                      className="rounded-lg bg-amber-950/60 border border-amber-700/70 px-2.5 py-2 flex items-center justify-between gap-2 text-xs text-amber-200"
                    >
                      <span>Already sent to kitchen. Void and re-add to edit notes or add-ons.</span>
                      <button
                        type="button"
                        onClick={() => void handleVoidItem(ci)}
                        className="px-2.5 py-1 rounded-md bg-amber-500 text-slate-950 font-bold shrink-0 cursor-pointer"
                      >
                        Void and re-add
                      </button>
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        aria-label={`Decrease ${ci.itemName}`}
                        disabled={inFlight || !order}
                        onClick={() => void handleQtyChange(ci, -1)}
                        className="w-10 h-10 rounded-lg bg-slate-800 hover:bg-slate-700 text-white font-bold disabled:opacity-40 cursor-pointer"
                      >
                        -
                      </button>
                      <span
                        data-testid={`cart-qty-${ci.itemName}`}
                        className="w-7 text-center font-mono text-sm font-bold text-white"
                      >
                        {ci.qty}
                      </span>
                      <button
                        type="button"
                        aria-label={`Increase ${ci.itemName}`}
                        disabled={inFlight || !order}
                        onClick={() => void handleQtyChange(ci, 1)}
                        className="w-10 h-10 rounded-lg bg-slate-800 hover:bg-slate-700 text-white font-bold disabled:opacity-40 cursor-pointer"
                      >
                        +
                      </button>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        aria-label={`Edit notes ${ci.itemName}`}
                        disabled={inFlight || !order}
                        onClick={() => {
                          if (isSent) {
                            setVoidAndReaddItemId((prev) => (prev === ci.id ? null : ci.id));
                          } else {
                            setEditingNoteItemId(ci.id);
                            setEditingNoteValue(ci.notes ?? '');
                          }
                        }}
                        className="h-10 px-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 disabled:opacity-40 cursor-pointer"
                      >
                        Notes
                      </button>
                      <button
                        type="button"
                        disabled={inFlight || !order || (isSent && connection === 'offline')}
                        title={isSent && connection === 'offline' ? 'Needs internet' : undefined}
                        onClick={() => void handleVoidItem(ci)}
                        className="h-10 px-3 rounded-lg bg-rose-950/60 hover:bg-rose-900/70 text-xs font-semibold text-rose-300 disabled:opacity-40 cursor-pointer"
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Totals from API */}
        <div className="border-t border-slate-800 pt-3 space-y-1.5 text-sm">
          <div className="flex justify-between text-slate-300">
            <span>Subtotal</span>
            <span className="font-mono">{formatRupees(totals?.grossPaise ?? 0)}</span>
          </div>
          {(totals?.discountPaise ?? 0) > 0 && (
            <div className="flex justify-between text-emerald-400">
              <span>Discount</span>
              <span className="font-mono">-{formatRupees(totals?.discountPaise ?? 0)}</span>
            </div>
          )}
          <div className="flex justify-between text-slate-300">
            <span>GST (CGST + SGST)</span>
            <span className="font-mono">{formatRupees(taxTotalPaise)}</span>
          </div>
          {(totals?.serviceChargePaise ?? 0) > 0 && (
            <div className="flex justify-between text-slate-300">
              <span>Service Charge</span>
              <span className="font-mono">
                {formatRupees(totals?.serviceChargePaise ?? 0)}
              </span>
            </div>
          )}
          <div className="flex justify-between text-lg font-bold text-white pt-1 border-t border-slate-800">
            <span>Total</span>
            <span data-testid="cart-grand-total" className="font-mono text-orange-400">
              {formatRupees(totals?.grandTotalPaise ?? 0)}
            </span>
          </div>
          {order?.readyAt && (
            <div
              data-testid="order-ready-banner"
              className="rounded-xl bg-emerald-500/20 border border-emerald-500/50 px-3 py-2 text-center text-sm font-bold text-emerald-300"
            >
              Order Ready for Pickup / Serve
            </div>
          )}
          {kotNotice && (
            <div className="rounded-xl bg-sky-950/60 border border-sky-700/60 px-3 py-2 text-xs text-sky-200">
              {kotNotice}
            </div>
          )}
          {order && activeCartItems.length > 0 && (
            <div className="flex flex-wrap gap-2 mt-2">
              {kotMode !== 'AUTO_ON_SAVE' && (
                <button
                  type="button"
                  data-testid="send-kot-btn"
                  disabled={inFlight || unsentCount === 0}
                  onClick={() => {
                    void (async () => {
                      setInFlight(true);
                      setActionError(null);
                      setKotNotice(null);
                      try {
                        const res = await sendOrderKot(order.id, {
                          version: order.version,
                          clientId: crypto.randomUUID(),
                        });
                        const refreshed = await fetchOrder(order.id);
                        setOrder(refreshed);
                        if (res.kots.length > 0) {
                          setKotNotice(
                            `Sent ${res.kots.map((k) => `KOT #${k.kotNumber}`).join(', ')} to kitchen.`,
                          );
                        }
                      } catch (err) {
                        if (err instanceof ApiError && err.status === 409) {
                          await handleOrderConflict(order.id, err);
                        } else {
                          setActionError(
                            err instanceof Error ? err.message : 'Failed to send KOT',
                          );
                        }
                      } finally {
                        setInFlight(false);
                      }
                    })();
                  }}
                  className="flex-1 min-w-[140px] h-12 px-3 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 font-bold text-sm cursor-pointer flex items-center justify-center gap-2"
                >
                  <span>Send to kitchen</span>
                  <span
                    data-testid="unsent-kot-badge"
                    className="px-2 py-0.5 rounded-full bg-slate-950 text-sky-300 text-xs font-extrabold"
                  >
                    {unsentCount}
                  </span>
                </button>
              )}
              {hasSentItems && (
                <button
                  type="button"
                  data-testid="reprint-kot-btn"
                  disabled={inFlight || connection === 'offline'}
                  onClick={() => void handleReprintKot()}
                  className="h-12 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-200 font-semibold text-sm cursor-pointer"
                >
                  Reprint KOT
                </button>
              )}
              {onGoToBill && (
                <button
                  type="button"
                  disabled={inFlight}
                  onClick={onGoToBill}
                  className="flex-1 min-w-[100px] h-12 px-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-sm cursor-pointer"
                >
                  Bill / Pay
                </button>
              )}
            </div>
          )}
        </div>
      </aside>

      {pickerItem && menu && (
        <VariantAddonModal
          item={pickerItem}
          addonGroups={menu.addonGroups}
          onCancel={() => setPickerItem(null)}
          onConfirm={(selection) => {
            const target = pickerItem;
            setPickerItem(null);
            void executeAddItem(target, selection);
          }}
        />
      )}

      {approvalTarget && order && (
        <ManagerApprovalModal
          title={
            approvalTarget.mode === 'reduce'
              ? 'Manager Approval Required to Reduce Sent Item'
              : 'Manager Approval Required to Void Item'
          }
          description={
            approvalTarget.isSent
              ? 'A cancellation slip will print for the kitchen.'
              : undefined
          }
          loading={approvalLoading}
          error={approvalError}
          onCancel={() => setApprovalTarget(null)}
          onApprove={async ({ username, pin, reason }) => {
            setApprovalLoading(true);
            setApprovalError(null);
            try {
              const { approvalId } = await requestApproval({
                outletId: outlet.id,
                action: 'VOID_ITEM',
                orderId: order.id,
                username,
                pin,
              });
              const targetItem = activeCartItems.find((i) => i.id === approvalTarget.itemId);
              const mode = approvalTarget.mode;
              const nextQty = approvalTarget.nextQty;
              setApprovalTarget(null);
              if (targetItem) {
                if (mode === 'reduce' && typeof nextQty === 'number') {
                  await handleQtyChange(targetItem, nextQty - targetItem.qty, approvalId, reason);
                } else {
                  await handleVoidItem(targetItem, approvalId, reason);
                }
              }
            } catch (err) {
              setApprovalError(err instanceof Error ? err.message : 'Approval failed');
            } finally {
              setApprovalLoading(false);
            }
          }}
        />
      )}
    </div>
  );
}
