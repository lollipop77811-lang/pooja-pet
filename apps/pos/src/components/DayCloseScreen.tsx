import { formatRupees } from '@restaurant-saas/pricing';
import type {
  CashMovementType,
  CurrentDaySessionResponse,
  MeResponse,
  OutletSummary,
  PosOrderSummary,
  PrintDayCloseResponse,
} from '@restaurant-saas/shared-types';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  closeDaySession,
  fetchOrders,
  printDayCloseReport,
  recordCashMovement,
  reopenDaySession,
  requestApproval,
} from '../data-access/pos-api.ts';
import { parseRupeesToPaise } from './DayOpenModal.tsx';
import { ManagerApprovalModal } from './ManagerApprovalModal.tsx';

const DENOMINATIONS: ReadonlyArray<{ key: string; label: string; valuePaise: number }> = [
  { key: '500', label: '₹500', valuePaise: 50_000 },
  { key: '200', label: '₹200', valuePaise: 20_000 },
  { key: '100', label: '₹100', valuePaise: 10_000 },
  { key: '50', label: '₹50', valuePaise: 5_000 },
  { key: '20', label: '₹20', valuePaise: 2_000 },
  { key: '10', label: '₹10', valuePaise: 1_000 },
];

function formatSignedRupees(paise: number): string {
  if (paise === 0) return formatRupees(0);
  if (paise > 0) return `+${formatRupees(paise)}`;
  return `-${formatRupees(-paise)}`;
}

interface DayCloseScreenProps {
  me: MeResponse;
  outlet: OutletSummary;
  daySession: CurrentDaySessionResponse;
  onRefreshDaySession: () => Promise<void>;
  onOpenDayClick: () => void;
  onSettleOrder: (order: PosOrderSummary) => void;
  onToast: (message: string) => void;
}

export function DayCloseScreen({
  me,
  outlet,
  daySession,
  onRefreshDaySession,
  onOpenDayClick,
  onSettleOrder,
  onToast,
}: DayCloseScreenProps) {
  const isManagerOrOwner = me.role.name === 'Manager' || me.role.name === 'Owner';
  const isOwner = me.role.name === 'Owner';

  // Cash movement state
  const [movementType, setMovementType] = useState<CashMovementType>('PAY_IN');
  const [movementAmountRupees, setMovementAmountRupees] = useState('');
  const [movementReason, setMovementReason] = useState('');
  const [movementSubmitting, setMovementSubmitting] = useState(false);
  const [movementError, setMovementError] = useState<string | null>(null);

  // Manager approval for large PAY_OUT
  const [pendingPayOut, setPendingPayOut] = useState<{
    clientId: string;
    amountPaise: number;
    reason: string;
  } | null>(null);
  const [approvalLoading, setApprovalLoading] = useState(false);
  const [approvalError, setApprovalError] = useState<string | null>(null);

  // Denomination counter state
  const [denomCounts, setDenomCounts] = useState<Record<string, number>>({
    '500': 0,
    '200': 0,
    '100': 0,
    '50': 0,
    '20': 0,
    '10': 0,
  });
  const [coinsRupees, setCoinsRupees] = useState('0');
  const [differenceReason, setDifferenceReason] = useState('');
  const [carryForward, setCarryForward] = useState(false);
  const [closeSubmitting, setCloseSubmitting] = useState(false);
  const [closeError, setCloseError] = useState<string | null>(null);

  // Open / unpaid orders
  const [openOrders, setOpenOrders] = useState<PosOrderSummary[]>([]);
  const [ordersLoading, setOrdersLoading] = useState(false);

  // Z-report preview & reopen
  const [zReport, setZReport] = useState<PrintDayCloseResponse | null>(null);
  const [printLoading, setPrintLoading] = useState(false);
  const [reopenReason, setReopenReason] = useState('');
  const [reopenSubmitting, setReopenSubmitting] = useState(false);
  const [reopenError, setReopenError] = useState<string | null>(null);

  const loadOpenOrders = useCallback(async () => {
    setOrdersLoading(true);
    try {
      const orders = await fetchOrders(outlet.id);
      setOpenOrders(
        orders.filter(
          (o) =>
            o.businessDate === daySession.businessDate &&
            (o.status === 'OPEN' || o.status === 'HELD' || o.status === 'BILLED'),
        ),
      );
    } catch {
      // Ignore transient order load failure
    } finally {
      setOrdersLoading(false);
    }
  }, [outlet.id, daySession.businessDate]);

  useEffect(() => {
    if (daySession.status === 'OPEN') {
      void loadOpenOrders();
    }
  }, [daySession.status, loadOpenOrders]);

  useEffect(() => {
    if (daySession.status === 'CLOSED' && daySession.session && !zReport) {
      void printDayCloseReport(daySession.session.id)
        .then((res) => setZReport(res))
        .catch(() => undefined);
    }
  }, [daySession.status, daySession.session, zReport]);

  const coinsPaise = useMemo(() => {
    const parsed = parseRupeesToPaise(coinsRupees);
    return parsed ?? 0;
  }, [coinsRupees]);

  const countedCashPaise = useMemo(() => {
    let total = coinsPaise;
    for (const d of DENOMINATIONS) {
      const count = denomCounts[d.key] ?? 0;
      if (count > 0) {
        total += count * d.valuePaise;
      }
    }
    return total;
  }, [denomCounts, coinsPaise]);

  const differencePaise = countedCashPaise - daySession.expectedCashPaise;
  const diffThreshold = daySession.cashDifferenceThresholdPaise ?? 10_000;
  const payOutThreshold = daySession.payOutApprovalThresholdPaise ?? 100_000;
  const needsDifferenceReason = Math.abs(differencePaise) > diffThreshold;

  const handleCashMovementSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!daySession.session) return;
    const amountPaise = parseRupeesToPaise(movementAmountRupees);
    if (amountPaise === null || amountPaise <= 0) {
      setMovementError('Enter a valid amount greater than 0');
      return;
    }
    if (!movementReason.trim()) {
      setMovementError('Reason is required');
      return;
    }

    const clientId = crypto.randomUUID();
    if (movementType === 'PAY_OUT' && amountPaise > payOutThreshold) {
      setApprovalError(null);
      setPendingPayOut({ clientId, amountPaise, reason: movementReason.trim() });
      return;
    }

    setMovementSubmitting(true);
    setMovementError(null);
    try {
      await recordCashMovement(daySession.session.id, {
        clientId,
        type: movementType,
        amountPaise,
        reason: movementReason.trim(),
      });
      setMovementAmountRupees('');
      setMovementReason('');
      await onRefreshDaySession();
      onToast(`${movementType === 'PAY_IN' ? 'Pay-in' : 'Pay-out'} recorded`);
    } catch (err) {
      setMovementError(err instanceof Error ? err.message : 'Failed to record cash movement');
    } finally {
      setMovementSubmitting(false);
    }
  };

  const handleApprovePayOut = async (params: {
    username: string;
    pin: string;
    reason: string;
  }) => {
    if (!pendingPayOut || !daySession.session) return;
    setApprovalLoading(true);
    setApprovalError(null);
    try {
      const approval = await requestApproval({
        outletId: outlet.id,
        action: 'PAY_OUT',
        username: params.username,
        pin: params.pin,
        metadata: { reason: params.reason },
      });
      await recordCashMovement(daySession.session.id, {
        clientId: pendingPayOut.clientId,
        type: 'PAY_OUT',
        amountPaise: pendingPayOut.amountPaise,
        reason: pendingPayOut.reason,
        approvalId: approval.approvalId,
      });
      setPendingPayOut(null);
      setMovementAmountRupees('');
      setMovementReason('');
      await onRefreshDaySession();
      onToast('Pay-out recorded with manager approval');
    } catch (err) {
      setApprovalError(err instanceof Error ? err.message : 'Approval failed');
    } finally {
      setApprovalLoading(false);
    }
  };

  const handleCloseDay = async (e: FormEvent) => {
    e.preventDefault();
    if (!daySession.session) return;
    if (parseRupeesToPaise(coinsRupees) === null) {
      setCloseError('Enter a valid coins amount');
      return;
    }
    if (needsDifferenceReason && !differenceReason.trim()) {
      setCloseError(
        `Difference exceeds ${formatRupees(diffThreshold)}; please enter a reason`,
      );
      return;
    }

    setCloseSubmitting(true);
    setCloseError(null);
    try {
      const closed = await closeDaySession(daySession.session.id, {
        countedCashPaise,
        denominations: {
          ...denomCounts,
          coinsPaise,
        },
        ...(differenceReason.trim() ? { differenceReason: differenceReason.trim() } : {}),
        ...(carryForward ? { carryForward: true } : {}),
      });
      const printed = await printDayCloseReport(closed.id);
      setZReport(printed);
      await onRefreshDaySession();
      onToast(
        printed.mode === 'AGENT'
          ? 'Day closed & Z-report sent to receipt printer'
          : 'Day closed & Z-report ready',
      );
    } catch (err) {
      setCloseError(err instanceof Error ? err.message : 'Failed to close day');
    } finally {
      setCloseSubmitting(false);
    }
  };

  const handlePrintZReport = async () => {
    if (!daySession.session) return;
    setPrintLoading(true);
    try {
      const res = await printDayCloseReport(daySession.session.id);
      setZReport(res);
      if (res.mode === 'AGENT') {
        onToast('Z-report sent to receipt printer');
      } else {
        onToast('Z-report ready for printing');
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to print Z-report');
    } finally {
      setPrintLoading(false);
    }
  };

  const handleReopen = async (e: FormEvent) => {
    e.preventDefault();
    if (!daySession.session || !reopenReason.trim()) return;
    setReopenSubmitting(true);
    setReopenError(null);
    try {
      await reopenDaySession(daySession.session.id, reopenReason.trim());
      setZReport(null);
      setReopenReason('');
      await onRefreshDaySession();
      onToast('Business day reopened');
    } catch (err) {
      setReopenError(err instanceof Error ? err.message : 'Failed to reopen day');
    } finally {
      setReopenSubmitting(false);
    }
  };

  if (daySession.status === 'NOT_OPENED') {
    return (
      <div className="p-6 max-w-xl mx-auto">
        <div className="rounded-2xl bg-slate-900 border border-slate-800 p-6 space-y-4 text-center">
          <h2 className="text-xl font-bold text-white">Day Not Opened</h2>
          <p className="text-sm text-slate-400">
            Business date <span className="font-mono text-slate-200">{daySession.businessDate}</span>{' '}
            has not been opened yet for {outlet.name}.
          </p>
          <button
            type="button"
            onClick={onOpenDayClick}
            className="h-12 px-6 rounded-xl bg-orange-500 hover:bg-orange-400 text-slate-950 font-bold cursor-pointer"
          >
            Open Day
          </button>
        </div>
      </div>
    );
  }

  const movements = daySession.session?.cashMovements ?? [];

  return (
    <div className="p-4 lg:p-6 max-w-6xl mx-auto space-y-6">
      {/* Header Summary */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-slate-900 border border-slate-800 p-4">
        <div>
          <p className="text-xs uppercase tracking-wider text-slate-400">
            Business Date: <span className="font-mono text-slate-200">{daySession.businessDate}</span>
          </p>
          <h2 className="text-xl font-bold text-white mt-0.5">
            {daySession.status === 'OPEN' ? 'Cash Drawer & Day Close' : 'Day Closed — Z-Report'}
          </h2>
        </div>
        <span
          className={`px-3 py-1 rounded-full text-xs font-bold border ${
            daySession.status === 'OPEN'
              ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
              : 'bg-slate-800 text-slate-300 border-slate-700'
          }`}
        >
          {daySession.status}
        </span>
      </div>

      {/* Cash Figures KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        {[
          { label: 'Opening Cash', val: formatRupees(daySession.openingCashPaise) },
          { label: 'Cash Sales', val: formatRupees(daySession.cashSalesPaise) },
          { label: 'Cash Refunds', val: formatRupees(daySession.cashRefundsPaise) },
          { label: 'Pay-Ins', val: formatRupees(daySession.payInsPaise) },
          { label: 'Pay-Outs', val: formatRupees(daySession.payOutsPaise) },
          {
            label: 'Expected Cash',
            val: formatRupees(daySession.expectedCashPaise),
            highlight: true,
          },
        ].map((card) => (
          <div
            key={card.label}
            className={`rounded-xl border p-3 ${
              card.highlight
                ? 'bg-orange-950/30 border-orange-500/50'
                : 'bg-slate-900 border-slate-800'
            }`}
          >
            <p className="text-xs text-slate-400">{card.label}</p>
            <p className="text-lg font-bold text-white mt-1">{card.val}</p>
          </div>
        ))}
      </div>

      {daySession.status === 'OPEN' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Cash Drawer: Pay-In / Pay-Out + Today's Movements */}
          <div className="rounded-2xl bg-slate-900 border border-slate-800 p-5 space-y-5">
            <h3 className="text-lg font-bold text-white">Cash Drawer</h3>

            <form onSubmit={(e) => void handleCashMovementSubmit(e)} className="space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setMovementType('PAY_IN')}
                  className={`h-11 rounded-xl font-semibold text-sm cursor-pointer ${
                    movementType === 'PAY_IN'
                      ? 'bg-emerald-500 text-slate-950'
                      : 'bg-slate-800 text-slate-300'
                  }`}
                >
                  Pay-In
                </button>
                <button
                  type="button"
                  onClick={() => setMovementType('PAY_OUT')}
                  className={`h-11 rounded-xl font-semibold text-sm cursor-pointer ${
                    movementType === 'PAY_OUT'
                      ? 'bg-amber-500 text-slate-950'
                      : 'bg-slate-800 text-slate-300'
                  }`}
                >
                  Pay-Out
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="cash-move-amount" className="block text-xs text-slate-400 mb-1">
                    Amount (₹)
                  </label>
                  <input
                    id="cash-move-amount"
                    type="text"
                    inputMode="decimal"
                    value={movementAmountRupees}
                    onChange={(e) => setMovementAmountRupees(e.target.value)}
                    placeholder="0.00"
                    className="w-full h-11 px-3 rounded-xl bg-slate-950 border border-slate-700 text-white"
                  />
                </div>
                <div>
                  <label htmlFor="cash-move-reason" className="block text-xs text-slate-400 mb-1">
                    Reason
                  </label>
                  <input
                    id="cash-move-reason"
                    type="text"
                    value={movementReason}
                    onChange={(e) => setMovementReason(e.target.value)}
                    placeholder="e.g. Milk purchase"
                    className="w-full h-11 px-3 rounded-xl bg-slate-950 border border-slate-700 text-white"
                  />
                </div>
              </div>

              {movementType === 'PAY_OUT' && (
                <p className="text-xs text-slate-400">
                  Pay-outs above {formatRupees(payOutThreshold)} require manager PIN approval.
                </p>
              )}

              {movementError && (
                <p className="rounded-lg bg-rose-950/70 border border-rose-700 px-3 py-2 text-xs text-rose-200">
                  {movementError}
                </p>
              )}

              <button
                type="submit"
                disabled={movementSubmitting}
                className="w-full h-11 rounded-xl bg-slate-100 hover:bg-white disabled:opacity-50 text-slate-950 font-bold text-sm cursor-pointer"
              >
                {movementSubmitting
                  ? 'Saving...'
                  : movementType === 'PAY_IN'
                    ? 'Record Pay-In'
                    : 'Record Pay-Out'}
              </button>
            </form>

            <div className="space-y-2 pt-2 border-t border-slate-800">
              <h4 className="text-sm font-semibold text-slate-300">Today&apos;s Movements</h4>
              {movements.length === 0 ? (
                <p className="text-xs text-slate-500">No cash movements recorded today.</p>
              ) : (
                <ul className="divide-y divide-slate-800 max-h-64 overflow-y-auto">
                  {movements.map((m) => (
                    <li key={m.id} className="py-2.5 flex items-center justify-between gap-3 text-sm">
                      <div>
                        <span
                          className={`inline-block px-2 py-0.5 rounded text-[11px] font-bold mr-2 ${
                            m.type === 'PAY_IN'
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : 'bg-amber-500/15 text-amber-300'
                          }`}
                        >
                          {m.type === 'PAY_IN' ? 'PAY IN' : 'PAY OUT'}
                        </span>
                        <span className="text-slate-200">{m.reason}</span>
                      </div>
                      <span className="font-mono font-semibold text-white">
                        {formatRupees(m.amountPaise)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          {/* Day Close Panel (Manager / Owner) */}
          <div className="rounded-2xl bg-slate-900 border border-slate-800 p-5 space-y-5">
            <h3 className="text-lg font-bold text-white">Day Close</h3>

            {!isManagerOrOwner ? (
              <p className="rounded-xl bg-slate-950 border border-slate-800 p-4 text-sm text-slate-400">
                Only a Manager or Owner can close the business day.
              </p>
            ) : (
              <form onSubmit={(e) => void handleCloseDay(e)} className="space-y-4">
                <div className="space-y-2">
                  <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    Denomination Counter
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    {DENOMINATIONS.map((d) => (
                      <div
                        key={d.key}
                        className="rounded-xl bg-slate-950 border border-slate-800 p-2.5 flex items-center justify-between gap-2"
                      >
                        <label
                          htmlFor={`denom-${d.key}`}
                          className="text-sm font-bold text-slate-200"
                        >
                          {d.label}
                        </label>
                        <input
                          id={`denom-${d.key}`}
                          type="number"
                          min={0}
                          step={1}
                          value={denomCounts[d.key] ?? 0}
                          onChange={(e) => {
                            const val = Math.max(0, Number.parseInt(e.target.value || '0', 10) || 0);
                            setDenomCounts((prev) => ({ ...prev, [d.key]: val }));
                          }}
                          className="w-20 h-9 px-2 rounded-lg bg-slate-900 border border-slate-700 text-right text-white font-mono"
                        />
                      </div>
                    ))}
                    <div className="rounded-xl bg-slate-950 border border-slate-800 p-2.5 flex items-center justify-between gap-2 sm:col-span-3">
                      <label htmlFor="denom-coins" className="text-sm font-bold text-slate-200">
                        Coins (₹)
                      </label>
                      <input
                        id="denom-coins"
                        type="text"
                        inputMode="decimal"
                        value={coinsRupees}
                        onChange={(e) => setCoinsRupees(e.target.value)}
                        className="w-28 h-9 px-2 rounded-lg bg-slate-900 border border-slate-700 text-right text-white font-mono"
                      />
                    </div>
                  </div>
                </div>

                {/* Large Expected / Counted / Difference */}
                <div className="grid grid-cols-3 gap-3 rounded-xl bg-slate-950 border border-slate-800 p-4">
                  <div>
                    <p className="text-xs text-slate-400">Expected Cash</p>
                    <p
                      data-testid="day-close-expected"
                      className="text-xl lg:text-2xl font-extrabold text-white mt-0.5"
                    >
                      {formatRupees(daySession.expectedCashPaise)}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-400">Counted Cash</p>
                    <p
                      data-testid="day-close-counted"
                      className="text-xl lg:text-2xl font-extrabold text-orange-300 mt-0.5"
                    >
                      {formatRupees(countedCashPaise)}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-400">Difference</p>
                    <p
                      data-testid="day-close-difference"
                      className={`text-xl lg:text-2xl font-extrabold mt-0.5 ${
                        differencePaise === 0
                          ? 'text-emerald-400'
                          : differencePaise < 0
                            ? 'text-rose-400'
                            : 'text-amber-300'
                      }`}
                    >
                      {formatSignedRupees(differencePaise)}
                    </p>
                  </div>
                </div>

                <div>
                  <label htmlFor="day-close-diff-reason" className="block text-xs text-slate-400 mb-1">
                    Difference Reason {needsDifferenceReason ? '(Required)' : '(Optional)'}
                  </label>
                  <input
                    id="day-close-diff-reason"
                    type="text"
                    value={differenceReason}
                    onChange={(e) => setDifferenceReason(e.target.value)}
                    placeholder="Explain any cash shortage or overage"
                    className="w-full h-11 px-3 rounded-xl bg-slate-950 border border-slate-700 text-white"
                  />
                </div>

                {/* Open Orders List */}
                <div className="rounded-xl bg-slate-950 border border-slate-800 p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <h4 className="text-sm font-semibold text-slate-200">
                      Open / Unpaid Orders ({openOrders.length})
                    </h4>
                    {ordersLoading && <span className="text-xs text-slate-500">Refreshing...</span>}
                  </div>
                  {openOrders.length === 0 ? (
                    <p className="text-xs text-emerald-400">All orders for today are settled.</p>
                  ) : (
                    <>
                      <ul className="divide-y divide-slate-800 max-h-40 overflow-y-auto">
                        {openOrders.map((o) => (
                          <li key={o.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                            <div>
                              <span className="font-bold text-white">Order #{o.orderNumber}</span>
                              <span className="ml-2 px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">
                                {o.status}
                              </span>
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-slate-200">
                                {formatRupees(o.totals.grandTotalPaise ?? 0)}
                              </span>
                              <button
                                type="button"
                                onClick={() => onSettleOrder(o)}
                                className="h-7 px-2.5 rounded-lg bg-orange-500 text-slate-950 font-bold cursor-pointer"
                              >
                                Settle
                              </button>
                            </div>
                          </li>
                        ))}
                      </ul>
                      <label className="flex items-center gap-2 pt-2 text-xs text-amber-200 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={carryForward}
                          onChange={(e) => setCarryForward(e.target.checked)}
                          className="h-4 w-4 rounded"
                        />
                        Carry forward unpaid orders to next business day
                      </label>
                    </>
                  )}
                </div>

                {closeError && (
                  <p className="rounded-lg bg-rose-950/70 border border-rose-700 px-3 py-2 text-xs text-rose-200">
                    {closeError}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={closeSubmitting}
                  className="w-full h-12 rounded-xl bg-orange-500 hover:bg-orange-400 disabled:opacity-50 text-slate-950 font-bold text-base cursor-pointer"
                >
                  {closeSubmitting ? 'Closing Day...' : 'Close Day & Print Z-Report'}
                </button>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Closed Day Z-Report & Reopen */}
      {daySession.status === 'CLOSED' && daySession.session && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="rounded-2xl bg-slate-900 border border-slate-800 p-5 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-lg font-bold text-white">Z-Report</h3>
              <button
                type="button"
                disabled={printLoading}
                onClick={() => void handlePrintZReport()}
                className="h-10 px-4 rounded-xl bg-orange-500 hover:bg-orange-400 text-slate-950 font-bold text-sm cursor-pointer"
              >
                {printLoading ? 'Printing...' : 'Print Z-Report'}
              </button>
            </div>

            {zReport ? (
              <div
                data-testid="z-report-html"
                className="rounded-xl bg-white text-slate-900 p-4 overflow-x-auto max-h-[600px] overflow-y-auto"
                dangerouslySetInnerHTML={{ __html: zReport.html }}
              />
            ) : (
              <p className="text-sm text-slate-400">Loading Z-report...</p>
            )}
          </div>

          <div className="rounded-2xl bg-slate-900 border border-slate-800 p-5 space-y-4">
            <h3 className="text-lg font-bold text-white">Day Closed Summary</h3>
            <div className="space-y-2 text-sm text-slate-300">
              <div className="flex justify-between">
                <span>Counted Cash</span>
                <span className="font-mono font-bold text-white">
                  {formatRupees(daySession.session.countedCashPaise ?? 0)}
                </span>
              </div>
              <div className="flex justify-between">
                <span>Expected Cash</span>
                <span className="font-mono font-bold text-white">
                  {formatRupees(daySession.session.expectedCashPaise ?? 0)}
                </span>
              </div>
              <div className="flex justify-between">
                <span>Difference</span>
                <span className="font-mono font-bold text-white">
                  {formatSignedRupees(daySession.session.differencePaise ?? 0)}
                </span>
              </div>
              {daySession.session.differenceReason && (
                <p className="text-xs text-slate-400 pt-1">
                  Reason: {daySession.session.differenceReason}
                </p>
              )}
            </div>

            {isOwner && (
              <form
                onSubmit={(e) => void handleReopen(e)}
                className="pt-4 border-t border-slate-800 space-y-3"
              >
                <h4 className="text-sm font-semibold text-amber-300">Reopen Day (Owner Only)</h4>
                <input
                  type="text"
                  value={reopenReason}
                  onChange={(e) => setReopenReason(e.target.value)}
                  placeholder="Reason for reopening"
                  className="w-full h-11 px-3 rounded-xl bg-slate-950 border border-slate-700 text-white"
                />
                {reopenError && (
                  <p className="rounded-lg bg-rose-950/70 border border-rose-700 px-3 py-2 text-xs text-rose-200">
                    {reopenError}
                  </p>
                )}
                <button
                  type="submit"
                  disabled={reopenSubmitting || !reopenReason.trim()}
                  className="h-11 px-5 rounded-xl border border-amber-500/60 hover:bg-amber-950/40 disabled:opacity-50 text-amber-300 font-bold text-sm cursor-pointer"
                >
                  {reopenSubmitting ? 'Reopening...' : 'Reopen Day'}
                </button>
              </form>
            )}
          </div>
        </div>
      )}

      {pendingPayOut && (
        <ManagerApprovalModal
          title="Manager Approval for Pay-Out"
          description={`Pay-out of ${formatRupees(pendingPayOut.amountPaise)} exceeds the ${formatRupees(payOutThreshold)} limit.`}
          loading={approvalLoading}
          error={approvalError}
          onApprove={(params) => void handleApprovePayOut(params)}
          onCancel={() => {
            setPendingPayOut(null);
            setApprovalError(null);
          }}
        />
      )}
    </div>
  );
}
