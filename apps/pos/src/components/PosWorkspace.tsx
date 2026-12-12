import type {
  CurrentDaySessionResponse,
  MeResponse,
  OutletSummary,
  PosMenuResponse,
  PosOrderSummary,
  TableStatusItem,
} from '@restaurant-saas/shared-types';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ConnectionState } from '../data-access/http.ts';
import {
  createSupportTicket,
  fetchCurrentDaySession,
  fetchMenuVersion,
  fetchMyAttendance,
  fetchOrders,
  fetchPosMenu,
  fetchTablesStatus,
  listSupportTickets,
  loadPosMenuWithCache,
  type MyAttendanceResponse,
  type PosSupportTicket,
  refreshPrintingMetadata,
  reprintKot,
  setOfflineRuntimeContext,
  syncBatch,
} from '../data-access/pos-api.ts';
import {
  canPrintOffline,
  getBrowserPaperWidth,
  getDesktopBridge,
  getPrintingMode,
  type PrintingMode,
  setBrowserPaperWidth,
  setPrintingMode,
} from '../offline/desktop-print.ts';
import {
  dismissNeedsAttentionCommand,
  getDeviceConfig,
  getQueuedCommands,
  retryNeedsAttentionCommand,
} from '../offline/command-queue.ts';
import {
  getSetting,
  idbGetAll,
  OFFLINE_STORES,
  type QueuedCommandRecord,
  requestPersistentStorage,
  setSetting,
  deleteSetting,
  type SyncLogRecord,
} from '../offline/offline-db.ts';
import { runSyncCycle } from '../offline/sync-worker.ts';
import {
  connectRealtimeSocket,
  type PrintFailedRealtimePayload,
} from '../data-access/realtime-client.ts';
import { BillingScreen } from './BillingScreen.tsx';
import { DayCloseScreen } from './DayCloseScreen.tsx';
import { DayOpenModal } from './DayOpenModal.tsx';
import { KitchenScreen } from './KitchenScreen.tsx';
import { OrderScreen } from './OrderScreen.tsx';
import { RunningOrdersView } from './RunningOrdersView.tsx';
import { TableView } from './TableView.tsx';

type PosTab =
  | 'orders'
  | 'tables'
  | 'running'
  | 'billing'
  | 'kitchen'
  | 'day-close'
  | 'availability';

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
    if (perms.has('payment.collect') || perms.has('report.view')) {
      tabs.push({ id: 'day-close', label: 'Day / Cash' });
    }
    if (perms.has('item.toggle')) {
      tabs.push({ id: 'availability', label: 'Item Stock' });
    }
    return tabs;
  }, [perms, showTables]);

  const [activeTab, setActiveTab] = useState<PosTab>(availableTabs[0]?.id ?? 'orders');

  useEffect(() => {
    if (availableTabs.length > 0 && !availableTabs.some((t) => t.id === activeTab)) {
      setActiveTab(availableTabs[0].id);
    }
  }, [availableTabs, activeTab]);
  const [channelCode, setChannelCode] = useState<string>(
    outlet.businessType === 'CLOUD_KITCHEN' ? 'TAKEAWAY' : 'DINE_IN',
  );
  const [menu, setMenu] = useState<PosMenuResponse | null>(null);
  const [menuBanner, setMenuBanner] = useState<string | null>(null);
  const [menuError, setMenuError] = useState<string | null>(null);
  const [activeOrder, setActiveOrder] = useState<PosOrderSummary | null>(null);
  const [draftTable, setDraftTable] = useState<{ tableId: string; guests: number } | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [printFailures, setPrintFailures] = useState<PrintFailedRealtimePayload[]>([]);
  const [daySession, setDaySession] = useState<CurrentDaySessionResponse | null>(null);
  const [openDayModalRequested, setOpenDayModalRequested] = useState(false);
  const [myAttendance, setMyAttendance] = useState<MyAttendanceResponse | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [showFirstVisitTips, setShowFirstVisitTips] = useState(() => {
    if (typeof window === 'undefined') return false;
    try {
      return window.localStorage.getItem('pos_first_visit_tips_dismissed') !== '1';
    } catch {
      return false;
    }
  });
  const [tickets, setTickets] = useState<PosSupportTicket[]>([]);
  const [ticketSubject, setTicketSubject] = useState('');
  const [ticketCategory, setTicketCategory] = useState<'BILLING' | 'PRINTING' | 'MENU' | 'ACCOUNT' | 'OTHER'>('OTHER');
  const [ticketMessage, setTicketMessage] = useState('');
  const [ticketBusy, setTicketBusy] = useState(false);
  const [storageWarning, setStorageWarning] = useState(false);
  const [queuedCommands, setQueuedCommands] = useState<QueuedCommandRecord[]>([]);
  const [syncLogs, setSyncLogs] = useState<SyncLogRecord[]>([]);
  const [syncModalOpen, setSyncModalOpen] = useState(false);
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncProgress, setSyncProgress] = useState<{ current: number; total: number } | null>(null);
  const [offlineSinceAt, setOfflineSinceAt] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [printingMode, setPrintingModeState] = useState<PrintingMode>(() => getPrintingMode());
  const [paperWidth, setPaperWidthState] = useState<58 | 80>(() => getBrowserPaperWidth());
  const [printSettingsOpen, setPrintSettingsOpen] = useState(false);
  const hasDesktopBridge = useMemo(() => Boolean(getDesktopBridge()), []);

  const showToast = useCallback((message: string) => {
    setToastMessage(message);
  }, []);

  const refreshQueueState = useCallback(async () => {
    try {
      const [q, logs, storedLastSync, storedOfflineSince] = await Promise.all([
        getQueuedCommands(),
        idbGetAll<SyncLogRecord>(OFFLINE_STORES.SYNC_LOG),
        getSetting<string>('last_successful_sync_at'),
        getSetting<string>('offline_since_at'),
      ]);
      setQueuedCommands(q);
      setSyncLogs(logs.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 30));
      setLastSyncedAt(storedLastSync);
      if (storedOfflineSince) {
        setOfflineSinceAt(storedOfflineSince);
      }
    } catch {
      // Ignore IDB errors in restricted environments
    }
  }, []);

  useEffect(() => {
    if (connection === 'offline') {
      void getSetting<string>('offline_since_at').then((existing) => {
        if (existing) {
          setOfflineSinceAt(existing);
        } else {
          const nowIso = new Date().toISOString();
          setOfflineSinceAt(nowIso);
          void setSetting('offline_since_at', nowIso);
        }
      });
    } else {
      setOfflineSinceAt(null);
      void deleteSetting('offline_since_at');
    }
  }, [connection]);

  useEffect(() => {
    void requestPersistentStorage().then((res) => {
      if (res.supported && !res.persisted) {
        setStorageWarning(true);
      }
    });
    void refreshQueueState();
  }, [refreshQueueState]);

  useEffect(() => {
    setOfflineRuntimeContext({
      outletId: outlet.id,
      outletCode: outlet.code,
      menu,
      settings: outlet.settings,
    });
    return () => setOfflineRuntimeContext(null);
  }, [outlet.id, outlet.code, outlet.settings, menu]);

  const triggerSync = useCallback(async () => {
    if (connection === 'offline' || syncBusy) return;
    const device = await getDeviceConfig();
    if (!device || !device.deviceId || device.deviceId.startsWith('local-')) {
      await refreshQueueState();
      return;
    }
    setSyncBusy(true);
    const pendingCount = queuedCommands.filter((c) => c.status === 'PENDING').length;
    if (pendingCount > 0) {
      setSyncProgress({ current: 0, total: pendingCount });
    }
    try {
      const outcome = await runSyncCycle({
        deviceId: device.deviceId,
        outletId: outlet.id,
        sendBatch: syncBatch,
        refreshFromServer: async (oid) => {
          const [orders, tables] = await Promise.all([
            fetchOrders(oid),
            fetchTablesStatus(oid),
          ]);
          return { orders, tables };
        },
        onProgress: (current, total) => {
          setSyncProgress({ current, total });
        },
      });
      if (outcome.rejectedCommand) {
        showToast(`Sync paused: ${outcome.rejectedCommand.type} needs attention`);
      } else if (outcome.syncedCount > 0 || outcome.flaggedCount > 0) {
        showToast(
          `Synced ${outcome.syncedCount} command(s)${outcome.flaggedCount > 0 ? `, ${outcome.flaggedCount} flagged for review` : ''}`,
        );
      }
    } finally {
      setSyncBusy(false);
      setSyncProgress(null);
      await refreshQueueState();
    }
  }, [connection, outlet.id, refreshQueueState, showToast, syncBusy]);

  useEffect(() => {
    if (connection === 'offline') return;
    void triggerSync();
    const id = window.setInterval(() => {
      void triggerSync();
    }, 15_000);
    return () => window.clearInterval(id);
  }, [connection, triggerSync]);

  const refreshDaySession = useCallback(async () => {
    if (!perms.has('payment.collect') && !perms.has('report.view')) return;
    try {
      const res = await fetchCurrentDaySession(outlet.id);
      setDaySession(res);
    } catch {
      // Ignore transient errors
    }
  }, [outlet.id, perms]);

  useEffect(() => {
    void refreshDaySession();
    if (connection !== 'offline') {
      void refreshPrintingMetadata(outlet.id);
    }
  }, [refreshDaySession, connection, outlet.id]);

  useEffect(() => {
    let active = true;
    const loadAtt = () => {
      fetchMyAttendance()
        .then((res) => {
          if (active) setMyAttendance(res);
        })
        .catch(() => undefined);
    };
    loadAtt();
    const timer = window.setInterval(loadAtt, 60_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    const playReadySound = () => {
      try {
        const Ctx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Ctx) return;
        const ctx = new Ctx();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.frequency.setValueAtTime(987.77, ctx.currentTime);
        gain.gain.setValueAtTime(0.15, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.26);
      } catch {
        // Ignore audio restrictions.
      }
    };

    return connectRealtimeSocket({
      outletId: outlet.id,
      onPrintFailed: (payload) => {
        setPrintFailures((prev) => [
          payload,
          ...prev.filter((p) => p.jobId !== payload.jobId),
        ]);
      },
      onOrderReady: (payload) => {
        playReadySound();
        showToast(`Order is ready for pick-up (${payload.orderId.slice(0, 8)})`);
      },
    });
  }, [outlet.id, showToast]);

  useEffect(() => {
    if (!toastMessage) return;
    const timer = window.setTimeout(() => setToastMessage(null), 5_000);
    return () => window.clearTimeout(timer);
  }, [toastMessage]);

  const canLoadMenu =
    perms.has('order.create') || perms.has('menu.edit') || perms.has('item.toggle');

  const loadMenu = useCallback(async () => {
    if (!canLoadMenu) return;
    setMenuError(null);
    try {
      const result = await loadPosMenuWithCache(outlet.id, channelCode, (cached) => {
        setMenu(cached);
      });
      setMenu(result.menu);
    } catch (err) {
      setMenuError(err instanceof Error ? err.message : 'Failed to load menu');
    }
  }, [canLoadMenu, outlet.id, channelCode]);

  useEffect(() => {
    void loadMenu();
  }, [loadMenu]);

  // Poll menu version every 60 seconds
  useEffect(() => {
    if (!canLoadMenu) return;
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
  }, [canLoadMenu, outlet.id, channelCode, connection, menu]);

  const needsAttentionCount = queuedCommands.filter(
    (c) => c.status === 'NEEDS_ATTENTION',
  ).length;

  const formatShortTime = (iso: string | null) => {
    if (!iso) return '';
    try {
      return new Intl.DateTimeFormat('en-IN', {
        timeZone: 'Asia/Kolkata',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).format(new Date(iso));
    } catch {
      return '';
    }
  };

  const oldestQueuedMs = queuedCommands.reduce<number | null>((min, c) => {
    const ms = new Date(c.createdAt).getTime();
    if (!Number.isFinite(ms)) return min;
    return min === null || ms < min ? ms : min;
  }, null);
  const offlineStartMs =
    offlineSinceAt && Number.isFinite(new Date(offlineSinceAt).getTime())
      ? Math.min(
          new Date(offlineSinceAt).getTime(),
          oldestQueuedMs ?? Number.POSITIVE_INFINITY,
        )
      : oldestQueuedMs;
  const offlineHours =
    connection === 'offline' && offlineStartMs
      ? (Date.now() - offlineStartMs) / 3_600_000
      : 0;

  const statusBarBadge =
    needsAttentionCount > 0
      ? {
          label: `Needs attention (${needsAttentionCount})`,
          cls: 'bg-rose-500/20 text-rose-200 border-rose-500/60',
        }
      : syncProgress
        ? {
            label: `Syncing ${syncProgress.current} of ${syncProgress.total}`,
            cls: 'bg-sky-500/20 text-sky-200 border-sky-500/50',
          }
        : connection === 'offline'
          ? {
              label: `Offline since ${formatShortTime(offlineSinceAt) || 'now'}`,
              cls: 'bg-amber-500/20 text-amber-200 border-amber-500/50',
            }
          : connection === 'slow'
            ? {
                label: 'Slow connection',
                cls: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
              }
            : {
                label:
                  queuedCommands.length > 0
                    ? `Online · Queue (${queuedCommands.length})`
                    : 'Online',
                cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40',
              };

  return (
    <div className="min-h-screen flex flex-col bg-slate-950 text-slate-100">
      {/* Top Bar */}
      <header className="h-16 px-4 border-b border-slate-800 bg-slate-900 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 shrink-0">
          <span className="font-bold text-lg text-white shrink-0">{outlet.name}</span>
          <span className="px-2.5 py-1 rounded-md bg-slate-800 text-xs font-mono text-slate-300">
            {outlet.code}
          </span>
          <button
            type="button"
            data-testid="connection-indicator"
            onClick={() => {
              void refreshQueueState();
              setSyncModalOpen(true);
            }}
            className={`px-3 py-1 rounded-full border text-xs font-semibold cursor-pointer ${statusBarBadge.cls}`}
          >
            {statusBarBadge.label}
          </button>
        </div>

        <nav className="flex items-center gap-2">
          {availableTabs.map((tab) => {
            const onlineOnlyTab = tab.id === 'day-close' || tab.id === 'availability';
            const disabledOffline = connection === 'offline' && onlineOnlyTab;
            return (
              <button
                key={tab.id}
                type="button"
                disabled={disabledOffline}
                onClick={() => setActiveTab(tab.id)}
                title={disabledOffline ? 'Needs internet' : undefined}
                className={`h-11 px-4 rounded-xl text-sm font-semibold transition-colors ${
                  disabledOffline
                    ? 'bg-slate-900 text-slate-500 border border-slate-800 cursor-not-allowed'
                    : activeTab === tab.id
                      ? 'bg-orange-500 text-slate-950 cursor-pointer'
                      : 'bg-slate-800 text-slate-200 hover:bg-slate-700 cursor-pointer'
                }`}
              >
                {tab.label}
                {disabledOffline && (
                  <span className="ml-1.5 text-[10px] text-amber-400">Needs internet</span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center gap-2">
          <div className="hidden lg:flex flex-col items-end text-right leading-tight mr-1">
            <span className="text-sm text-slate-200 font-medium">
              {me.user.name} ({me.role.name})
            </span>
            {myAttendance && (
              <span
                data-testid="pos-user-attendance"
                className="text-[11px] text-slate-400"
              >
                {myAttendance.shift
                  ? `${myAttendance.shift.name} (${myAttendance.shift.startTime}–${myAttendance.shift.endTime})`
                  : 'No shift'}{' '}
                · Worked {Math.floor(myAttendance.todayWorkedMinutes / 60)}h{' '}
                {myAttendance.todayWorkedMinutes % 60}m
              </span>
            )}
          </div>
          <button
            type="button"
            data-testid="printing-mode-btn"
            onClick={() => setPrintSettingsOpen(true)}
            className={`hidden md:inline-flex h-11 px-3 rounded-xl border text-xs font-semibold items-center cursor-pointer ${
              connection === 'offline' && !canPrintOffline(printingMode)
                ? 'border-amber-600 bg-amber-950/60 text-amber-200'
                : 'border-slate-700 hover:bg-slate-800 text-slate-300'
            }`}
          >
            Print:{' '}
            {printingMode === 'DESKTOP_APP'
              ? 'Desktop'
              : printingMode === 'CLOUD'
                ? 'Cloud'
                : `Browser ${paperWidth}mm`}
          </button>
          <button
            type="button"
            onClick={() => {
              setHelpOpen(true);
              void listSupportTickets().then(setTickets).catch(() => undefined);
            }}
            className="h-11 px-4 rounded-xl border border-slate-700 hover:bg-slate-800 text-sm font-semibold text-slate-200 cursor-pointer"
          >
            Help
          </button>
          <button
            type="button"
            onClick={onLock}
            className="h-11 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-sm font-semibold text-white cursor-pointer"
          >
            Lock
          </button>
          <button
            type="button"
            onClick={() => {
              if (queuedCommands.length > 0) {
                showToast(
                  `Cannot switch user or log out while ${queuedCommands.length} unsynced command(s) remain`,
                );
                return;
              }
              onSwitchUser();
            }}
            className={`h-11 px-4 rounded-xl border text-sm font-semibold ${
              queuedCommands.length > 0
                ? 'border-slate-800 text-slate-500 cursor-not-allowed'
                : 'border-slate-700 hover:bg-slate-800 text-orange-300 cursor-pointer'
            }`}
          >
            Switch User
          </button>
        </div>
      </header>

      {/* Banners */}
      {showFirstVisitTips && (
        <div
          data-testid="pos-first-visit-tips"
          className="bg-sky-950 border-b border-sky-800 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-sm text-sky-100"
        >
          <div className="space-y-0.5">
            <p className="font-semibold text-sky-200">
              Quick tips for your first order
            </p>
            <p className="text-xs text-sky-200/90">
              1. Tap menu items to add them to the cart · 2. Click Send to Kitchen (KOT) · 3. Open Billing to settle &amp; print the receipt.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setShowFirstVisitTips(false);
              try {
                window.localStorage.setItem('pos_first_visit_tips_dismissed', '1');
              } catch {
                // Ignore storage errors
              }
            }}
            className="h-9 px-3 rounded-lg bg-sky-800 hover:bg-sky-700 text-xs font-semibold text-white cursor-pointer"
          >
            Got it
          </button>
        </div>
      )}

      {storageWarning && (
        <div
          role="alert"
          data-testid="persistent-storage-warning"
          className="bg-amber-950 border-b border-amber-700 px-4 py-2.5 flex items-center justify-between text-xs text-amber-100"
        >
          <span>
            Warning: Browser refused persistent storage. Clearing browser data may delete unsynced offline bills — notify a manager.
          </span>
          <button
            type="button"
            onClick={() => setStorageWarning(false)}
            className="underline font-semibold cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {connection === 'offline' && (
        <div
          role="status"
          data-testid="offline-calm-banner"
          className="bg-slate-900 border-b border-amber-700/60 px-4 py-2.5 text-sm font-medium text-amber-100"
        >
          Offline: you can keep taking orders and printing bills. Kitchen screen and reports will update when the internet is back.
        </div>
      )}

      {connection === 'offline' && !canPrintOffline(printingMode) && (
        <div
          role="alert"
          data-testid="offline-cloud-print-warning"
          className="bg-amber-950 border-b border-amber-700 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-100"
        >
          <span>
            Printing mode is set to Cloud (print agent) and cannot print while offline. Switch to Browser printing or use the Windows Desktop App.
          </span>
          <button
            type="button"
            onClick={() => {
              setPrintingMode('BROWSER');
              setPrintingModeState('BROWSER');
              showToast('Switched printing mode to Browser fallback');
            }}
            className="rounded-lg bg-amber-500 hover:bg-amber-400 px-3 py-1.5 font-bold text-slate-950 cursor-pointer"
          >
            Switch to Browser Print
          </button>
        </div>
      )}

      {offlineHours >= 20 ? (
        <div
          role="alert"
          data-testid="offline-20h-warning"
          className="bg-rose-950 border-b border-rose-700 px-4 py-2.5 text-sm font-semibold text-rose-100"
        >
          Urgent: This device has been offline for over 20 hours. Offline commands older than 48 hours will be rejected by the server — reconnect immediately to sync.
        </div>
      ) : offlineHours >= 8 ? (
        <div
          role="alert"
          data-testid="offline-8h-warning"
          className="bg-amber-950 border-b border-amber-700 px-4 py-2.5 text-sm font-medium text-amber-100"
        >
          Warning: This device has been offline for more than 8 hours. Connect to the internet soon so queued orders and bills can sync.
        </div>
      ) : null}

      {daySession &&
        daySession.status === 'NOT_OPENED' &&
        !daySession.requireDayOpen &&
        perms.has('payment.collect') && (
          <div
            data-testid="open-day-banner"
            className="bg-amber-950/90 border-b border-amber-700 px-4 py-2.5 flex items-center justify-between gap-3 text-sm text-amber-100"
          >
            <span>
              Business day <span className="font-mono font-bold">{daySession.businessDate}</span> is
              not opened yet.
            </span>
            <button
              type="button"
              onClick={() => setOpenDayModalRequested(true)}
              className="h-9 px-4 rounded-lg bg-orange-500 hover:bg-orange-400 text-slate-950 font-bold text-xs cursor-pointer"
            >
              Open day
            </button>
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

      {printFailures.length > 0 && (
        <div
          role="alert"
          data-testid="print-failed-banner"
          className="bg-amber-950 border-b border-amber-700 px-4 py-2.5 space-y-1.5 text-sm text-amber-100"
        >
          {printFailures.map((pf) => (
            <div key={pf.jobId} className="flex flex-wrap items-center justify-between gap-2">
              <span>
                KOT print failed{pf.error ? `: ${pf.error}` : ''}
              </span>
              <div className="flex items-center gap-2">
                {pf.kotId && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        void reprintKot(pf.kotId!)
                          .then(() => {
                            setPrintFailures((prev) =>
                              prev.filter((item) => item.jobId !== pf.jobId),
                            );
                            showToast('KOT print retried.');
                          })
                          .catch((err: unknown) => {
                            showToast(
                              err instanceof Error ? err.message : 'Retry print failed',
                            );
                          });
                      }}
                      className="px-3 py-1 rounded-lg bg-amber-500 text-slate-950 text-xs font-bold cursor-pointer"
                    >
                      Retry
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        void reprintKot(pf.kotId!)
                          .then(() => {
                            setPrintFailures((prev) =>
                              prev.filter((item) => item.jobId !== pf.jobId),
                            );
                            showToast('KOT reprinted.');
                          })
                          .catch((err: unknown) => {
                            showToast(
                              err instanceof Error ? err.message : 'Reprint failed',
                            );
                          });
                      }}
                      className="px-3 py-1 rounded-lg bg-slate-800 text-amber-200 text-xs font-bold cursor-pointer"
                    >
                      Reprint
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() =>
                    setPrintFailures((prev) => prev.filter((item) => item.jobId !== pf.jobId))
                  }
                  className="text-xs underline cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            </div>
          ))}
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
          <KitchenScreen
            me={me}
            outlet={outlet}
            onSwitchUser={onSwitchUser}
            onExitToPos={perms.has('order.create') ? () => setActiveTab('orders') : undefined}
          />
        )}

        {activeTab === 'day-close' && daySession && (
          <DayCloseScreen
            me={me}
            outlet={outlet}
            daySession={daySession}
            onRefreshDaySession={refreshDaySession}
            onOpenDayClick={() => setOpenDayModalRequested(true)}
            onSettleOrder={(ord) => {
              setActiveOrder(ord);
              setActiveTab('billing');
            }}
            onToast={showToast}
          />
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

      {daySession &&
        daySession.status === 'NOT_OPENED' &&
        perms.has('payment.collect') &&
        (Boolean(daySession.requireDayOpen) || openDayModalRequested) && (
          <DayOpenModal
            outletId={outlet.id}
            outletName={outlet.name}
            businessDate={daySession.businessDate}
            blocking={Boolean(daySession.requireDayOpen)}
            onOpened={() => {
              setOpenDayModalRequested(false);
              void refreshDaySession();
              showToast('Business day opened');
            }}
            onDismiss={() => setOpenDayModalRequested(false)}
          />
        )}
      {printSettingsOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
        >
          <div className="w-full max-w-xl rounded-2xl border border-slate-700 bg-slate-900 p-6 text-white space-y-4 max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold">Device Printing Mode &amp; Setup Guide</h2>
              <button
                type="button"
                onClick={() => setPrintSettingsOpen(false)}
                className="text-sm text-slate-400 hover:text-white cursor-pointer"
              >
                Close
              </button>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase text-slate-400">
                Active Printing Mode
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <button
                  type="button"
                  disabled={!hasDesktopBridge}
                  onClick={() => {
                    setPrintingMode('DESKTOP_APP');
                    setPrintingModeState('DESKTOP_APP');
                  }}
                  className={`rounded-xl border p-3 text-left text-xs ${
                    printingMode === 'DESKTOP_APP'
                      ? 'border-orange-500 bg-orange-500/15 text-orange-200'
                      : 'border-slate-700 bg-slate-950/50 text-slate-300'
                  } disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer`}
                >
                  <p className="font-bold">Desktop App</p>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    {hasDesktopBridge
                      ? 'Silent LAN/USB ESC/POS (works offline)'
                      : 'Install Windows Desktop App'}
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPrintingMode('CLOUD');
                    setPrintingModeState('CLOUD');
                  }}
                  className={`rounded-xl border p-3 text-left text-xs cursor-pointer ${
                    printingMode === 'CLOUD'
                      ? 'border-orange-500 bg-orange-500/15 text-orange-200'
                      : 'border-slate-700 bg-slate-950/50 text-slate-300'
                  }`}
                >
                  <p className="font-bold">Cloud Print Agent</p>
                  <p className="text-[11px] text-amber-300 mt-0.5">
                    Online only (uses outlet print agent)
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPrintingMode('BROWSER');
                    setPrintingModeState('BROWSER');
                  }}
                  className={`rounded-xl border p-3 text-left text-xs cursor-pointer ${
                    printingMode === 'BROWSER'
                      ? 'border-orange-500 bg-orange-500/15 text-orange-200'
                      : 'border-slate-700 bg-slate-950/50 text-slate-300'
                  }`}
                >
                  <p className="font-bold">Browser Print</p>
                  <p className="text-[11px] text-emerald-300 mt-0.5">
                    Works offline via Chrome print
                  </p>
                </button>
              </div>
            </div>

            {printingMode === 'BROWSER' && (
              <div className="flex items-center gap-3 text-xs">
                <span className="text-slate-400 font-semibold">Thermal Paper Width:</span>
                {([80, 58] as const).map((w) => (
                  <button
                    key={w}
                    type="button"
                    onClick={() => {
                      setBrowserPaperWidth(w);
                      setPaperWidthState(w);
                    }}
                    className={`rounded-lg px-3 py-1.5 font-semibold cursor-pointer ${
                      paperWidth === w
                        ? 'bg-orange-500 text-slate-950'
                        : 'bg-slate-800 text-slate-200'
                    }`}
                  >
                    {w}mm
                  </button>
                ))}
              </div>
            )}

            <div className="rounded-xl border border-slate-800 bg-slate-950 p-4 space-y-3 text-xs text-slate-300">
              <p className="font-bold text-white">Browser Thermal Printer Setup Guide</p>
              <div>
                <p className="font-semibold text-orange-300">Chrome on Android</p>
                <ol className="list-decimal ml-4 mt-1 space-y-1 text-slate-400">
                  <li>Install your thermal printer&apos;s Android Print Service app (or Bluetooth/USB print plugin) and enable it in Android Settings &rarr; Printing.</li>
                  <li>Tap Print in the POS to open Android&apos;s print preview, select your thermal printer, and choose 58mm or 80mm paper size with zero margins.</li>
                </ol>
              </div>
              <div>
                <p className="font-semibold text-orange-300">Chrome on Windows (Skip Dialog)</p>
                <ol className="list-decimal ml-4 mt-1 space-y-1 text-slate-400">
                  <li>Install the thermal printer driver (or Generic / Text Only) and set its default paper size to 80mm or 58mm in Windows Printing Preferences.</li>
                  <li>To skip the print dialog completely, launch Chrome with kiosk printing: <code className="text-slate-200">chrome.exe --kiosk-printing</code>.</li>
                </ol>
              </div>
            </div>
          </div>
        </div>
      )}
      {syncModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
        >
          <div className="w-full max-w-xl rounded-2xl border border-slate-700 bg-slate-900 p-6 text-white space-y-4 max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-bold">Offline Sync Panel</h2>
                <p className="text-xs text-slate-400" data-testid="last-successful-sync">
                  Last successful sync:{' '}
                  {lastSyncedAt
                    ? new Date(lastSyncedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })
                    : 'Not yet synced'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={connection === 'offline' || syncBusy}
                  onClick={() => void triggerSync()}
                  className="rounded-lg bg-orange-500 hover:bg-orange-400 disabled:opacity-40 px-3 py-1.5 text-xs font-bold text-slate-950 cursor-pointer"
                >
                  {syncBusy ? 'Syncing...' : connection === 'offline' ? 'Needs internet' : 'Sync Now'}
                </button>
                <button
                  type="button"
                  onClick={() => setSyncModalOpen(false)}
                  className="text-sm text-slate-400 hover:text-white cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>

            {queuedCommands.length === 0 ? (
              <p className="text-sm text-slate-400">All commands synced. Queue is empty.</p>
            ) : (
              <div className="space-y-2">
                {queuedCommands.map((cmd) => (
                  <div
                    key={cmd.clientId}
                    className={`rounded-xl border p-3 text-xs space-y-1.5 ${
                      cmd.status === 'NEEDS_ATTENTION'
                        ? 'border-rose-700 bg-rose-950/40'
                        : 'border-slate-700 bg-slate-950/60'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold">
                        #{cmd.seq} · {cmd.type}
                      </span>
                      <span
                        className={
                          cmd.status === 'NEEDS_ATTENTION' ? 'text-rose-300 font-semibold' : 'text-amber-300'
                        }
                      >
                        {cmd.status}
                      </span>
                    </div>
                    {cmd.lastError && <p className="text-rose-200">{cmd.lastError}</p>}
                    {cmd.status === 'NEEDS_ATTENTION' && (
                      <div className="flex gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            void retryNeedsAttentionCommand(cmd.clientId)
                              .then(() => refreshQueueState())
                              .then(() => triggerSync());
                          }}
                          className="rounded-lg bg-amber-500 px-2.5 py-1 text-slate-950 font-semibold cursor-pointer"
                        >
                          Retry
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            void dismissNeedsAttentionCommand(cmd.clientId).then(() =>
                              refreshQueueState(),
                            );
                          }}
                          className="rounded-lg border border-rose-600 px-2.5 py-1 text-rose-200 font-semibold cursor-pointer"
                        >
                          Dismiss
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {syncLogs.length > 0 && (
              <div className="border-t border-slate-800 pt-3 space-y-1">
                <p className="text-xs font-semibold text-slate-400 uppercase">Recent Sync Log</p>
                {syncLogs.map((log) => (
                  <div key={log.id} className="flex justify-between gap-2 text-xs text-slate-300">
                    <span className="truncate">{log.message}</span>
                    <span className="text-slate-500 shrink-0">{log.outcome}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
      {helpOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
        >
          <div className="w-full max-w-lg rounded-2xl border border-slate-700 bg-slate-900 p-6 text-white space-y-4 max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold">Help &amp; Support</h2>
              <button
                type="button"
                onClick={() => setHelpOpen(false)}
                className="text-sm text-slate-400 hover:text-white cursor-pointer"
              >
                Close
              </button>
            </div>
            <div className="flex gap-2">
              <a
                href={import.meta.env.VITE_HELP_CENTRE_URL || 'https://help.poojapos.in'}
                target="_blank"
                rel="noopener noreferrer"
                className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium hover:bg-slate-800"
              >
                Help Centre
              </a>
              <a
                href={`https://wa.me/${import.meta.env.VITE_SUPPORT_WHATSAPP || '919999999999'}?text=${encodeURIComponent(
                  `Hi Pooja POS Support, need help on POS (Outlet code: ${outlet.code})`,
                )}`}
                target="_blank"
                rel="noopener noreferrer"
                className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500"
              >
                WhatsApp Support
              </a>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setTicketBusy(true);
                void createSupportTicket({
                  subject: ticketSubject.trim(),
                  message: ticketMessage.trim(),
                  category: ticketCategory,
                  outletId: outlet.id,
                })
                  .then(() => {
                    setTicketSubject('');
                    setTicketMessage('');
                    showToast('Support ticket submitted');
                    return listSupportTickets().then(setTickets);
                  })
                  .finally(() => setTicketBusy(false));
              }}
              className="space-y-3"
            >
              <select
                value={ticketCategory}
                onChange={(e) =>
                  setTicketCategory(
                    e.target.value as 'BILLING' | 'PRINTING' | 'MENU' | 'ACCOUNT' | 'OTHER',
                  )
                }
                className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm"
              >
                <option value="BILLING">BILLING</option>
                <option value="PRINTING">PRINTING</option>
                <option value="MENU">MENU</option>
                <option value="ACCOUNT">ACCOUNT</option>
                <option value="OTHER">OTHER</option>
              </select>
              <input
                value={ticketSubject}
                onChange={(e) => setTicketSubject(e.target.value)}
                placeholder="Subject"
                required
                className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm"
              />
              <textarea
                value={ticketMessage}
                onChange={(e) => setTicketMessage(e.target.value)}
                placeholder="Describe the issue..."
                rows={3}
                required
                className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm"
              />
              <button
                type="submit"
                disabled={ticketBusy}
                className="w-full rounded-lg bg-orange-500 py-2 text-sm font-semibold text-slate-950 hover:bg-orange-400 cursor-pointer"
              >
                {ticketBusy ? 'Submitting...' : 'Submit Ticket'}
              </button>
            </form>
            {tickets.length > 0 && (
              <div className="border-t border-slate-800 pt-3 space-y-1.5">
                <p className="text-xs font-semibold text-slate-400 uppercase">Recent Tickets</p>
                {tickets.map((t) => (
                  <div key={t.id} className="flex justify-between text-xs text-slate-200">
                    <span className="truncate">{t.subject}</span>
                    <span className="text-slate-400">{t.status}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
