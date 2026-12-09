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
  fetchPosMenu,
  listSupportTickets,
  loadPosMenuWithCache,
  type MyAttendanceResponse,
  type PosSupportTicket,
  reprintKot,
} from '../data-access/pos-api.ts';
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
  const [channelCode, setChannelCode] = useState<string>(
    outlet.businessType === 'CLOUD_KITCHEN' ? 'ONLINE' : 'DINE_IN',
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

  const showToast = useCallback((message: string) => {
    setToastMessage(message);
  }, []);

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
  }, [refreshDaySession]);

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
            onClick={onSwitchUser}
            className="h-11 px-4 rounded-xl border border-slate-700 hover:bg-slate-800 text-sm font-semibold text-orange-300 cursor-pointer"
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

      {connection === 'offline' && (
        <div
          role="status"
          className="bg-rose-950 border-b border-rose-800 px-4 py-3 text-sm font-medium text-rose-100"
        >
          You are offline — new orders are blocked until connection returns (offline ordering arrives in Stage 7).
        </div>
      )}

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
            onExitToPos={() => setActiveTab('orders')}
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
