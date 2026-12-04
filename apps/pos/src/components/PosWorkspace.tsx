import type {
  MeResponse,
  OutletSummary,
  PosMenuResponse,
  PosOrderSummary,
  TableStatusItem,
} from '@restaurant-saas/shared-types';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ConnectionState } from '../data-access/http.ts';
import {
  fetchMenuVersion,
  fetchPosMenu,
  loadPosMenuWithCache,
} from '../data-access/pos-api.ts';
import { BillingScreen } from './BillingScreen.tsx';
import { OrderScreen } from './OrderScreen.tsx';
import { RunningOrdersView } from './RunningOrdersView.tsx';
import { TableView } from './TableView.tsx';

type PosTab = 'orders' | 'tables' | 'running' | 'billing' | 'kitchen' | 'availability';

interface PosWorkspaceProps {
  me: MeResponse;
  outlet: OutletSummary;
  connection: ConnectionState;
  onLock: () => void;
  onSwitchUser: () => void;
}

export function PosWorkspace({
  me,
  outlet,
  connection,
  onLock,
  onSwitchUser,
}: PosWorkspaceProps) {
  const perms = useMemo(() => new Set(me.permissions), [me.permissions]);
  const showTables =
    perms.has('order.create') &&
    outlet.businessType !== 'CLOUD_KITCHEN' &&
    outlet.modules?.tables === true;

  const availableTabs = useMemo<Array<{ id: PosTab; label: string }>>(() => {
    const tabs: Array<{ id: PosTab; label: string }> = [];
    if (perms.has('order.create')) {
      tabs.push({ id: 'orders', label: 'Orders' });
    }
    if (showTables) {
      tabs.push({ id: 'tables', label: 'Tables' });
    }
    if (perms.has('order.create')) {
      tabs.push({ id: 'running', label: 'Running Orders' });
    }
    if (perms.has('payment.collect')) {
      tabs.push({ id: 'billing', label: 'Billing' });
    }
    if (perms.has('kitchen.update')) {
      tabs.push({ id: 'kitchen', label: 'Kitchen' });
    }
    if (perms.has('item.toggle')) {
      tabs.push({ id: 'availability', label: 'Item Stock' });
    }
    return tabs;
  }, [perms, showTables]);

  const [activeTab, setActiveTab] = useState<PosTab>(availableTabs[0]?.id ?? 'orders');
  const [channelCode, setChannelCode] = useState<string>(
    outlet.businessType === 'CLOUD_KITCHEN' ? 'ONLINE' : 'DINE_IN',
  );
  const [menu, setMenu] = useState<PosMenuResponse | null>(null);
  const [menuBanner, setMenuBanner] = useState<string | null>(null);
  const [menuError, setMenuError] = useState<string | null>(null);
  const [activeOrder, setActiveOrder] = useState<PosOrderSummary | null>(null);
  const [draftTable, setDraftTable] = useState<{ tableId: string; guests: number } | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const showToast = useCallback((message: string) => {
    setToastMessage(message);
  }, []);

  useEffect(() => {
    if (!toastMessage) return;
    const timer = window.setTimeout(() => setToastMessage(null), 5_000);
    return () => window.clearTimeout(timer);
  }, [toastMessage]);

  const loadMenu = useCallback(async () => {
    setMenuError(null);
    try {
      const result = await loadPosMenuWithCache(outlet.id, channelCode, (cached) => {
        setMenu(cached);
      });
      setMenu(result.menu);
    } catch (err) {
      setMenuError(err instanceof Error ? err.message : 'Failed to load menu');
    }
  }, [outlet.id, channelCode]);

  useEffect(() => {
    void loadMenu();
  }, [loadMenu]);

  // Poll menu version every 60 seconds
  useEffect(() => {
    const timer = window.setInterval(async () => {
      if (connection === 'offline') return;
      try {
        const { menuVersion } = await fetchMenuVersion(outlet.id);
        if (menu && menuVersion !== menu.menuVersion) {
          const fresh = await fetchPosMenu(outlet.id, channelCode);
          setMenu(fresh);
          setMenuBanner(`Menu updated to v${fresh.menuVersion}`);
        }
      } catch {
        // Connection monitor handles offline/slow state
      }
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [outlet.id, channelCode, connection, menu]);

  const connectionBadge =
    connection === 'online'
      ? { label: 'Online', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40' }
      : connection === 'slow'
        ? { label: 'Slow', cls: 'bg-amber-500/15 text-amber-300 border-amber-500/40' }
        : { label: 'Offline', cls: 'bg-rose-500/15 text-rose-300 border-rose-500/40' };

  return (
    <div className="min-h-screen flex flex-col bg-slate-950 text-slate-100">
      {/* Top Bar */}
      <header className="h-16 px-4 border-b border-slate-800 bg-slate-900 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <span className="font-bold text-lg text-white truncate">{outlet.name}</span>
          <span className="px-2.5 py-1 rounded-md bg-slate-800 text-xs font-mono text-slate-300">
            {outlet.code}
          </span>
          <span
            data-testid="connection-indicator"
            className={`px-3 py-1 rounded-full border text-xs font-semibold ${connectionBadge.cls}`}
          >
            {connectionBadge.label}
          </span>
        </div>

        <nav className="flex items-center gap-2">
          {availableTabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`h-11 px-4 rounded-xl text-sm font-semibold transition-colors cursor-pointer ${
                activeTab === tab.id
                  ? 'bg-orange-500 text-slate-950'
                  : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </nav>

        <div className="flex items-center gap-2">
          <span className="text-sm text-slate-300 hidden lg:inline">
            {me.user.name} ({me.role.name})
          </span>
          <button
            type="button"
            onClick={onLock}
            className="h-11 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-sm font-semibold text-white cursor-pointer"
          >
            Lock
          </button>
          <button
            type="button"
            onClick={onSwitchUser}
            className="h-11 px-4 rounded-xl border border-slate-700 hover:bg-slate-800 text-sm font-semibold text-orange-300 cursor-pointer"
          >
            Switch User
          </button>
        </div>
      </header>

      {/* Banners */}
      {connection === 'offline' && (
        <div
          role="status"
          className="bg-rose-950 border-b border-rose-800 px-4 py-3 text-sm font-medium text-rose-100"
        >
          You are offline — new orders are blocked until connection returns (offline ordering arrives in Stage 7).
        </div>
      )}

      {menuBanner && (
        <div className="bg-emerald-950 border-b border-emerald-800 px-4 py-2.5 flex items-center justify-between text-sm text-emerald-200">
          <span>{menuBanner}</span>
          <button
            type="button"
            onClick={() => setMenuBanner(null)}
            className="text-xs font-semibold underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {toastMessage && (
        <div
          role="status"
          data-testid="pos-toast"
          className="fixed bottom-5 right-5 z-50 rounded-xl bg-amber-950 border border-amber-600 px-4 py-3 text-sm font-semibold text-amber-100 shadow-2xl flex items-center gap-3"
        >
          <span>{toastMessage}</span>
          <button
            type="button"
            onClick={() => setToastMessage(null)}
            className="text-xs underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 p-4 overflow-auto">
        {activeTab === 'orders' && (
          <OrderScreen
            outlet={outlet}
            menu={menu}
            menuError={menuError}
            channelCode={channelCode}
            onChannelChange={setChannelCode}
            connection={connection}
            activeOrder={activeOrder}
            draftTable={draftTable}
            onOrderChange={(next) => {
              setActiveOrder(next);
              if (next) setDraftTable(null);
            }}
            onConflictToast={showToast}
            onGoToBill={
              perms.has('payment.collect') ? () => setActiveTab('billing') : undefined
            }
          />
        )}

        {activeTab === 'tables' && showTables && (
          <TableView
            outletId={outlet.id}
            onStartTableOrder={(table: TableStatusItem, guests: number) => {
              setActiveOrder(null);
              setDraftTable({ tableId: table.id, guests });
              setChannelCode('DINE_IN');
              setActiveTab('orders');
            }}
            onOpenOrder={(ord) => {
              setDraftTable(null);
              setActiveOrder(ord);
              setActiveTab('orders');
            }}
            onConflictToast={showToast}
          />
        )}

        {activeTab === 'running' && (
          <RunningOrdersView
            outletId={outlet.id}
            showTables={showTables}
            onOpenOrder={(ord) => {
              setDraftTable(null);
              setActiveOrder(ord);
              setActiveTab('orders');
            }}
            onConflictToast={showToast}
          />
        )}

        {activeTab === 'billing' && (
          <BillingScreen
            outlet={outlet}
            permissions={perms}
            order={activeOrder}
            onOrderChange={setActiveOrder}
            onNewOrder={() => {
              setActiveOrder(null);
              setDraftTable(null);
              setActiveTab('orders');
            }}
            onConflictToast={showToast}
          />
        )}

        {activeTab === 'kitchen' && (
          <div className="rounded-2xl bg-slate-900 border border-slate-800 p-6">
            <h2 className="text-lg font-bold text-white">Kitchen Display</h2>
            <p className="text-sm text-slate-400 mt-1">
              KDS status updates are enabled for {outlet.name}.
            </p>
          </div>
        )}

        {activeTab === 'availability' && (
          <div className="rounded-2xl bg-slate-900 border border-slate-800 p-6">
            <h2 className="text-lg font-bold text-white">Outlet Item Availability</h2>
            <p className="text-sm text-slate-400 mt-1">
              Toggle out-of-stock items for {outlet.name}.
            </p>
          </div>
        )}
      </main>
    </div>
  );
}
