import { formatRupees, rupeesToPaise } from '@restaurant-saas/pricing';
import type {
  ApplyDiscountRequest,
  CreatePaymentRequest,
  OutletSummary,
  PaymentMethod,
  PosOrderSummary,
} from '@restaurant-saas/shared-types';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ApiError, getConnectionState } from '../data-access/http.ts';
import {
  applyDiscount,
  billOrder,
  fetchOrder,
  fetchOrders,
  printInvoice,
  requestApproval,
  settleOrder,
  updateServiceCharge,
} from '../data-access/pos-api.ts';
import {
  getBrowserPaperWidth,
  printInvoiceDesktopOrFallback,
  printThermalHtmlInBrowser,
} from '../offline/desktop-print.ts';
import { DiscountDialog } from './DiscountDialog.tsx';
import { ManagerApprovalModal } from './ManagerApprovalModal.tsx';

interface BillingScreenProps {
  outlet: OutletSummary;
  permissions: Set<string>;
  order: PosOrderSummary | null;
  onOrderChange: (order: PosOrderSummary | null) => void;
  onNewOrder: () => void;
  onConflictToast: (message: string) => void;
}

interface DraftPaymentLine {
  clientId: string;
  method: PaymentMethod;
  amountText: string;
  tenderedText: string;
  reference: string;
}

function paiseToPlainRupees(paise: number): string {
  const whole = Math.floor(paise / 100);
  const frac = paise % 100;
  return frac === 0 ? String(whole) : `${whole}.${String(frac).padStart(2, '0')}`;
}

function safeParsePaise(text: string): number {
  const clean = text.trim();
  if (!clean) return 0;
  try {
    return rupeesToPaise(clean);
  } catch {
    return -1;
  }
}

function printHtmlInBrowser(html: string): void {
  const popup = window.open('', '_blank', 'width=420,height=700');
  if (!popup) return;
  popup.document.open();
  popup.document.write(html);
  popup.document.close();
  popup.focus();
  popup.print();
}

export function BillingScreen({
  outlet,
  permissions,
  order,
  onOrderChange,
  onNewOrder,
  onConflictToast,
}: BillingScreenProps) {
  const [billableOrders, setBillableOrders] = useState<PosOrderSummary[]>([]);
  const [inFlight, setInFlight] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [printMessage, setPrintMessage] = useState<{
    kind: 'ok' | 'error';
    text: string;
  } | null>(null);

  const [showDiscountDialog, setShowDiscountDialog] = useState(false);
  const [discountError, setDiscountError] = useState<string | null>(null);
  const [pendingDiscountReq, setPendingDiscountReq] = useState<ApplyDiscountRequest | null>(null);
  const [approvalLoading, setApprovalLoading] = useState(false);
  const [approvalError, setApprovalError] = useState<string | null>(null);

  const grandTotalPaise = order?.totals?.grandTotalPaise ?? 0;

  const [paymentLines, setPaymentLines] = useState<DraftPaymentLine[]>(() => [
    {
      clientId: crypto.randomUUID(),
      method: 'CASH',
      amountText: paiseToPlainRupees(grandTotalPaise),
      tenderedText: paiseToPlainRupees(grandTotalPaise),
      reference: '',
    },
  ]);

  // Reset payment draft when switching to a different order or grandTotal changes before settle
  useEffect(() => {
    if (!order || order.status === 'PAID') return;
    setPaymentLines([
      {
        clientId: crypto.randomUUID(),
        method: 'CASH',
        amountText: paiseToPlainRupees(order.totals?.grandTotalPaise ?? 0),
        tenderedText: paiseToPlainRupees(order.totals?.grandTotalPaise ?? 0),
        reference: '',
      },
    ]);
  }, [order?.id, order?.totals?.grandTotalPaise, order?.status]);

  useEffect(() => {
    if (order) return;
    void fetchOrders(outlet.id)
      .then((list) =>
        setBillableOrders(list.filter((o) => o.status === 'OPEN' || o.status === 'BILLED')),
      )
      .catch(() => {});
  }, [order, outlet.id]);

  const handle409 = useCallback(
    async (orderId: string, err: ApiError) => {
      onConflictToast('This order was changed on another device.');
      const body = err.body as { currentOrder?: PosOrderSummary } | undefined;
      if (body?.currentOrder) {
        onOrderChange(body.currentOrder);
        return;
      }
      const fresh = await fetchOrder(orderId);
      onOrderChange(fresh);
    },
    [onConflictToast, onOrderChange],
  );

  const triggerReceiptPrint = async (invoiceId: string, reprint = false) => {
    try {
      if (order) {
        const res = await printInvoiceDesktopOrFallback({
          order,
          outlet,
          isReprint: reprint,
          isOffline: getConnectionState() === 'offline',
          cloudPrint: () => printInvoice(invoiceId, { reprint }),
        });
        if (res.mode === 'BROWSER' && res.html) {
          printThermalHtmlInBrowser(res.html, getBrowserPaperWidth());
        }
        setPrintMessage({ kind: 'ok', text: res.message });
        return;
      }
      const res = await printInvoice(invoiceId, { reprint });
      if (res.mode === 'BROWSER') {
        printHtmlInBrowser(res.html);
        setPrintMessage({ kind: 'ok', text: 'Opened browser print dialog.' });
      } else {
        setPrintMessage({
          kind: 'ok',
          text: `${reprint ? 'Reprint' : 'Receipt'} sent to printer (Job #${res.jobId.slice(0, 8)}, ${res.status}).`,
        });
      }
    } catch (err) {
      setPrintMessage({
        kind: 'error',
        text: `Printing failed: ${err instanceof Error ? err.message : 'Printer unavailable'}`,
      });
    }
  };

  if (!order) {
    return (
      <div className="space-y-4">
        <h2 className="text-xl font-bold text-white">Select Order to Bill / Settle</h2>
        {billableOrders.length === 0 ? (
          <div className="rounded-2xl bg-slate-900 border border-slate-800 p-8 text-center text-slate-400">
            No open or billed orders right now. Start an order from the Orders or Tables tab.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {billableOrders.map((o) => (
              <button
                key={o.id}
                type="button"
                onClick={() => onOrderChange(o)}
                className="rounded-2xl bg-slate-900 border border-slate-800 hover:border-orange-500 p-5 text-left space-y-2 cursor-pointer"
              >
                <div className="flex items-center justify-between">
                  <span className="font-bold text-lg text-white">Order #{o.orderNumber}</span>
                  <span className="text-xs px-2 py-0.5 rounded bg-slate-800 text-slate-300">
                    {o.status}
                  </span>
                </div>
                <p className="text-sm text-slate-400">
                  {o.orderType.replace('_', ' ')}
                  {o.table ? ` · ${o.table.name}` : ''}
                </p>
                <p className="font-mono font-bold text-orange-400">
                  {formatRupees(o.totals?.grandTotalPaise ?? 0)}
                </p>
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  const activeItems = order.items.filter((i) => i.status === 'ACTIVE');
  const totals = order.totals;
  const scRateBp = order.serviceCharge?.rateBp ?? 0;
  const scEnabled = order.serviceCharge?.enabled === true;
  const canToggleServiceCharge = scRateBp > 0 && order.status !== 'PAID';

  const parsedPayments = useMemo(() => {
    let valid = paymentLines.length > 0;
    let sumPaise = 0;
    const items: Array<{ line: DraftPaymentLine; amountPaise: number; tenderedPaise: number }> = [];

    for (const line of paymentLines) {
      const amt = safeParsePaise(line.amountText);
      if (amt <= 0) valid = false;
      const tendered =
        line.method === 'CASH'
          ? line.tenderedText.trim()
            ? safeParsePaise(line.tenderedText)
            : amt
          : amt;
      if (line.method === 'CASH' && (tendered < amt || tendered <= 0)) {
        valid = false;
      }
      if (amt > 0) sumPaise += amt;
      items.push({ line, amountPaise: Math.max(0, amt), tenderedPaise: Math.max(0, tendered) });
    }

    return {
      valid: valid && sumPaise === grandTotalPaise && grandTotalPaise > 0,
      sumPaise,
      remainingPaise: grandTotalPaise - sumPaise,
      items,
    };
  }, [paymentLines, grandTotalPaise]);

  const handleToggleServiceCharge = async () => {
    if (inFlight) return;
    setInFlight(true);
    setError(null);
    try {
      const updated = await updateServiceCharge(order.id, {
        version: order.version,
        enabled: !scEnabled,
      });
      onOrderChange(updated);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        await handle409(order.id, err);
      } else {
        setError(err instanceof Error ? err.message : 'Failed to update service charge');
      }
    } finally {
      setInFlight(false);
    }
  };

  const handlePrintBill = async () => {
    if (inFlight) return;
    setInFlight(true);
    setError(null);
    setPrintMessage(null);
    try {
      const invoice = await billOrder(order.id, order.version);
      const refreshed = await fetchOrder(order.id);
      onOrderChange(refreshed);
      await triggerReceiptPrint(invoice.id, false);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        await handle409(order.id, err);
      } else {
        setError(err instanceof Error ? err.message : 'Failed to issue bill');
      }
    } finally {
      setInFlight(false);
    }
  };

  const handleSettle = async () => {
    if (inFlight || !parsedPayments.valid) return;
    setInFlight(true);
    setError(null);
    setPrintMessage(null);

    const payloadPayments: CreatePaymentRequest[] = parsedPayments.items.map(
      ({ line, amountPaise, tenderedPaise }) => ({
        clientId: line.clientId,
        method: line.method,
        amountPaise,
        ...(line.method === 'CASH' ? { tenderedPaise } : {}),
        ...(line.reference.trim() ? { reference: line.reference.trim() } : {}),
      }),
    );

    try {
      const settled = await settleOrder(order.id, {
        version: order.version,
        payments: payloadPayments,
      });
      onOrderChange(settled);
      if (settled.invoice?.id) {
        await triggerReceiptPrint(settled.invoice.id, false);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        await handle409(order.id, err);
      } else {
        setError(err instanceof Error ? err.message : 'Settlement failed');
      }
    } finally {
      setInFlight(false);
    }
  };

  const addSplitPaymentLine = () => {
    const remaining = Math.max(0, parsedPayments.remainingPaise);
    setPaymentLines((prev) => [
      ...prev,
      {
        clientId: crypto.randomUUID(),
        method: 'CASH',
        amountText: paiseToPlainRupees(remaining),
        tenderedText: paiseToPlainRupees(remaining),
        reference: '',
      },
    ]);
  };

  return (
    <div className="grid grid-cols-12 gap-5">
      {/* Left: Bill Breakdown */}
      <section className="col-span-6 rounded-2xl bg-slate-900 border border-slate-800 p-5 space-y-4">
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <div>
            <h2 className="text-xl font-bold text-white">
              Order #{order.orderNumber} · {order.status}
            </h2>
            {order.invoice && (
              <p data-testid="invoice-number-badge" className="text-sm font-mono text-emerald-400">
                Invoice: {order.invoice.invoiceNumber}
              </p>
            )}
          </div>
          <div className="flex items-center gap-2">
            {permissions.has('discount.apply') && order.status !== 'PAID' && (
              <button
                type="button"
                disabled={inFlight}
                onClick={() => {
                  setDiscountError(null);
                  setShowDiscountDialog(true);
                }}
                className="h-11 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-sm font-semibold text-orange-300 cursor-pointer"
              >
                Discount
              </button>
            )}
            {canToggleServiceCharge && (
              <button
                type="button"
                disabled={inFlight}
                onClick={() => void handleToggleServiceCharge()}
                className={`h-11 px-4 rounded-xl text-sm font-semibold cursor-pointer ${
                  scEnabled
                    ? 'bg-orange-500/20 border border-orange-500 text-orange-200'
                    : 'bg-slate-800 text-slate-300'
                }`}
              >
                Service Charge: {scEnabled ? 'ON' : 'OFF'}
              </button>
            )}
          </div>
        </div>

        {/* Line Items */}
        <div className="space-y-2 max-h-72 overflow-y-auto">
          {activeItems.map((item) => {
            const unitWithAddons =
              item.unitPricePaise +
              item.addons.reduce((sum, a) => sum + a.pricePaise, 0);
            return (
              <div
                key={item.id}
                className="flex items-start justify-between text-sm py-1.5 border-b border-slate-800/60"
              >
                <div>
                  <p className="font-medium text-white">
                    {item.qty}x {item.itemName} ({item.variantName})
                  </p>
                  {item.addons.length > 0 && (
                    <p className="text-xs text-slate-400">
                      + {item.addons.map((a) => a.name).join(', ')}
                    </p>
                  )}
                </div>
                <span className="font-mono text-slate-200">
                  {formatRupees(unitWithAddons * item.qty)}
                </span>
              </div>
            );
          })}
        </div>

        {/* Totals Breakdown from API */}
        <div className="border-t border-slate-800 pt-3 space-y-1.5 text-sm">
          <div className="flex justify-between text-slate-300">
            <span>Subtotal</span>
            <span className="font-mono">{formatRupees(totals?.grossPaise ?? 0)}</span>
          </div>
          {(totals?.discountPaise ?? 0) > 0 && (
            <div className="flex justify-between text-emerald-400">
              <span>Discount</span>
              <span data-testid="bill-discount-amount" className="font-mono">
                -{formatRupees(totals?.discountPaise ?? 0)}
              </span>
            </div>
          )}
          {(totals?.serviceChargePaise ?? 0) > 0 && (
            <div className="flex justify-between text-slate-300">
              <span>Service Charge</span>
              <span className="font-mono">{formatRupees(totals?.serviceChargePaise ?? 0)}</span>
            </div>
          )}
          {totals?.taxSummary?.map((t) => (
            <div key={t.rateBp} className="flex justify-between text-xs text-slate-400">
              <span>
                Taxable {formatRupees(t.taxablePaise)} @ {t.rateBp / 100}% (CGST{' '}
                {formatRupees(t.cgstPaise)} + SGST {formatRupees(t.sgstPaise)})
              </span>
              <span className="font-mono">{formatRupees(t.taxPaise)}</span>
            </div>
          ))}
          <div className="flex justify-between text-slate-300">
            <span>Total GST</span>
            <span className="font-mono">
              {formatRupees((totals?.cgstPaise ?? 0) + (totals?.sgstPaise ?? 0))}
            </span>
          </div>
          {(totals?.roundOffPaise ?? 0) !== 0 && (
            <div className="flex justify-between text-slate-400">
              <span>Round Off</span>
              <span className="font-mono">
                {(totals?.roundOffPaise ?? 0) > 0 ? '+' : '-'}
                {formatRupees(Math.abs(totals?.roundOffPaise ?? 0))}
              </span>
            </div>
          )}
          <div className="flex justify-between text-xl font-bold text-white pt-2 border-t border-slate-800">
            <span>Grand Total</span>
            <span data-testid="bill-grand-total" className="font-mono text-orange-400">
              {formatRupees(grandTotalPaise)}
            </span>
          </div>
        </div>

        {order.orderType === 'DINE_IN' && order.status === 'OPEN' && (
          <button
            type="button"
            disabled={inFlight || activeItems.length === 0}
            onClick={() => void handlePrintBill()}
            className="w-full h-12 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-white font-bold cursor-pointer"
          >
            Print Bill (Mark BILLED)
          </button>
        )}
      </section>

      {/* Right: Payment & Settlement */}
      <section className="col-span-6 rounded-2xl bg-slate-900 border border-slate-800 p-5 space-y-4">
        {error && (
          <div className="rounded-xl bg-rose-950/70 border border-rose-800 p-3 text-sm text-rose-200">
            {error}
          </div>
        )}

        {printMessage && (
          <div
            data-testid="print-status-message"
            className={`rounded-xl border p-3 text-sm ${
              printMessage.kind === 'ok'
                ? 'bg-emerald-950/60 border-emerald-800 text-emerald-200'
                : 'bg-amber-950/60 border-amber-700 text-amber-200'
            }`}
          >
            {printMessage.text}
          </div>
        )}

        {order.status === 'PAID' ? (
          <div className="space-y-5 py-4">
            <div className="rounded-2xl bg-emerald-950/40 border border-emerald-700 p-5 space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-emerald-400">
                Payment Complete
              </p>
              <h3 className="text-2xl font-bold text-white">
                {order.invoice ? order.invoice.invoiceNumber : `Order #${order.orderNumber} Paid`}
              </h3>
              <div className="space-y-1 pt-2 text-sm text-slate-200">
                {order.payments?.map((p) => (
                  <div key={p.id} className="flex justify-between">
                    <span>
                      {p.method}
                      {p.reference ? ` (${p.reference})` : ''}
                    </span>
                    <span className="font-mono">
                      {formatRupees(p.amountPaise)}
                      {p.changePaise && p.changePaise > 0
                        ? ` (Change: ${formatRupees(p.changePaise)})`
                        : ''}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              {order.invoice && (
                <button
                  type="button"
                  onClick={() => void triggerReceiptPrint(order.invoice!.id, true)}
                  className="h-14 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-bold cursor-pointer"
                >
                  Reprint
                </button>
              )}
              <button
                type="button"
                onClick={onNewOrder}
                className="h-14 rounded-xl bg-orange-500 hover:bg-orange-400 text-slate-950 font-bold cursor-pointer"
              >
                New Order
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-xl font-bold text-white">Collect Payment</h2>
              <button
                type="button"
                disabled={inFlight}
                onClick={addSplitPaymentLine}
                className="h-10 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-orange-300 cursor-pointer"
              >
                + Split Payment
              </button>
            </div>

            <div className="space-y-3 max-h-96 overflow-y-auto">
              {paymentLines.map((line, idx) => {
                const amtPaise = safeParsePaise(line.amountText);
                const tenderedPaise =
                  line.method === 'CASH'
                    ? line.tenderedText.trim()
                      ? safeParsePaise(line.tenderedText)
                      : amtPaise
                    : amtPaise;
                const changePaise =
                  line.method === 'CASH' && amtPaise > 0 && tenderedPaise >= amtPaise
                    ? tenderedPaise - amtPaise
                    : 0;

                return (
                  <div
                    key={line.clientId}
                    data-testid={`payment-line-${idx}`}
                    className="rounded-xl bg-slate-950 border border-slate-800 p-4 space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex gap-1.5">
                        {(['CASH', 'UPI', 'CARD', 'OTHER'] as const).map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() =>
                              setPaymentLines((prev) =>
                                prev.map((p) =>
                                  p.clientId === line.clientId ? { ...p, method: m } : p,
                                ),
                              )
                            }
                            className={`h-10 px-3 rounded-lg text-xs font-semibold cursor-pointer ${
                              line.method === m
                                ? 'bg-orange-500 text-slate-950'
                                : 'bg-slate-800 text-slate-300'
                            }`}
                          >
                            {m}
                          </button>
                        ))}
                      </div>

                      {paymentLines.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            setPaymentLines((prev) =>
                              prev.filter((p) => p.clientId !== line.clientId),
                            )
                          }
                          className="text-xs text-rose-400 hover:underline cursor-pointer"
                        >
                          Remove
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <label
                          htmlFor={`pay-amt-${idx}`}
                          className="block text-xs text-slate-400"
                        >
                          Amount (₹)
                        </label>
                        <input
                          id={`pay-amt-${idx}`}
                          type="text"
                          inputMode="decimal"
                          value={line.amountText}
                          onChange={(e) => {
                            const val = e.target.value;
                            setPaymentLines((prev) =>
                              prev.map((p) =>
                                p.clientId === line.clientId ? { ...p, amountText: val } : p,
                              ),
                            );
                          }}
                          className="w-full h-11 px-3 rounded-lg bg-slate-900 border border-slate-700 text-white font-mono"
                        />
                      </div>

                      {line.method === 'CASH' ? (
                        <div className="space-y-1">
                          <label
                            htmlFor={`pay-tendered-${idx}`}
                            className="block text-xs text-slate-400"
                          >
                            Tendered (₹)
                          </label>
                          <input
                            id={`pay-tendered-${idx}`}
                            type="text"
                            inputMode="decimal"
                            value={line.tenderedText}
                            onChange={(e) => {
                              const val = e.target.value;
                              setPaymentLines((prev) =>
                                prev.map((p) =>
                                  p.clientId === line.clientId ? { ...p, tenderedText: val } : p,
                                ),
                              );
                            }}
                            className="w-full h-11 px-3 rounded-lg bg-slate-900 border border-slate-700 text-white font-mono"
                          />
                        </div>
                      ) : (
                        <div className="space-y-1">
                          <label
                            htmlFor={`pay-ref-${idx}`}
                            className="block text-xs text-slate-400"
                          >
                            Reference (optional)
                          </label>
                          <input
                            id={`pay-ref-${idx}`}
                            type="text"
                            value={line.reference}
                            onChange={(e) => {
                              const val = e.target.value;
                              setPaymentLines((prev) =>
                                prev.map((p) =>
                                  p.clientId === line.clientId ? { ...p, reference: val } : p,
                                ),
                              );
                            }}
                            placeholder="Txn / Auth ID"
                            className="w-full h-11 px-3 rounded-lg bg-slate-900 border border-slate-700 text-white text-sm"
                          />
                        </div>
                      )}
                    </div>

                    {line.method === 'CASH' && (
                      <div className="space-y-2">
                        <div className="flex flex-wrap gap-1.5">
                          {[
                            { label: 'Exact', val: paiseToPlainRupees(Math.max(0, amtPaise)) },
                            { label: '₹100', val: '100' },
                            { label: '₹200', val: '200' },
                            { label: '₹500', val: '500' },
                            { label: '₹2000', val: '2000' },
                          ].map((q) => (
                            <button
                              key={q.label}
                              type="button"
                              onClick={() =>
                                setPaymentLines((prev) =>
                                  prev.map((p) =>
                                    p.clientId === line.clientId
                                      ? { ...p, tenderedText: q.val }
                                      : p,
                                  ),
                                )
                              }
                              className="h-9 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 cursor-pointer"
                            >
                              {q.label}
                            </button>
                          ))}
                        </div>
                        <div className="rounded-lg bg-slate-900 px-3 py-2 flex items-center justify-between">
                          <span className="text-xs text-slate-400">Change to Return</span>
                          <span
                            data-testid={`cash-change-${idx}`}
                            className="text-xl font-bold font-mono text-emerald-400"
                          >
                            {formatRupees(changePaise)}
                          </span>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="flex items-center justify-between text-sm pt-2 border-t border-slate-800">
              <span className="text-slate-400">Remaining to Allocate</span>
              <span
                className={`font-mono font-bold ${
                  parsedPayments.remainingPaise === 0 ? 'text-emerald-400' : 'text-amber-400'
                }`}
              >
                {formatRupees(Math.abs(parsedPayments.remainingPaise))}
              </span>
            </div>

            <button
              type="button"
              disabled={inFlight || !parsedPayments.valid}
              onClick={() => void handleSettle()}
              className="w-full h-14 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 disabled:cursor-not-allowed text-slate-950 font-bold text-lg cursor-pointer"
            >
              {inFlight ? 'Settling...' : `Settle ${formatRupees(grandTotalPaise)}`}
            </button>
          </div>
        )}
      </section>

      {showDiscountDialog && (
        <DiscountDialog
          activeItems={activeItems}
          loading={inFlight}
          error={discountError}
          onCancel={() => setShowDiscountDialog(false)}
          onApply={async ({ scope, lineItemId, type, value, reason }) => {
            const payload: ApplyDiscountRequest = {
              version: order.version,
              ...(scope === 'ORDER'
                ? { orderDiscount: { type, value } }
                : {
                    lineDiscounts: [
                      { itemId: lineItemId!, discount: { type, value } },
                    ],
                  }),
              reason,
            };
            setInFlight(true);
            setDiscountError(null);
            try {
              const updated = await applyDiscount(order.id, payload);
              onOrderChange(updated);
              setShowDiscountDialog(false);
            } catch (err) {
              if (err instanceof ApiError && err.status === 403) {
                setShowDiscountDialog(false);
                setPendingDiscountReq(payload);
                setApprovalError(null);
              } else if (err instanceof ApiError && err.status === 409) {
                setShowDiscountDialog(false);
                await handle409(order.id, err);
              } else {
                setDiscountError(
                  err instanceof Error ? err.message : 'Failed to apply discount',
                );
              }
            } finally {
              setInFlight(false);
            }
          }}
        />
      )}

      {pendingDiscountReq && (
        <ManagerApprovalModal
          title="Manager Approval Required for Discount"
          loading={approvalLoading}
          error={approvalError}
          onCancel={() => setPendingDiscountReq(null)}
          onApprove={async ({ username, pin, reason }) => {
            setApprovalLoading(true);
            setApprovalError(null);
            try {
              const { approvalId } = await requestApproval({
                outletId: outlet.id,
                action: 'DISCOUNT',
                orderId: order.id,
                username,
                pin,
              });
              const updated = await applyDiscount(order.id, {
                ...pendingDiscountReq,
                reason,
                approvalId,
              });
              onOrderChange(updated);
              setPendingDiscountReq(null);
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
