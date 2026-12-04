"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Ban,
  Download,
  FileMinus2,
  Printer,
  ShieldCheck,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { readApiClientError } from "@/lib/client-error";
import {
  buildInvoiceReceiptHtml,
  extractInvoiceAmounts,
  formatIstTimestamp,
  formatPaise,
  type InvoiceDetail,
  type PaymentMethod,
  type PrinterRecord,
} from "./billing-types";

interface InvoiceDetailSheetProps {
  invoiceId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  canReprint: boolean;
  canVoid: boolean;
  onMutated: () => void;
}

const AUDIT_ACTION_LABELS: Record<string, string> = {
  ORDER_CREATED: "Order created",
  ORDER_DISCOUNTED: "Discount applied",
  ORDER_ITEM_VOIDED: "Item voided",
  INVOICE_ISSUED: "Bill issued",
  PAYMENT_RECORDED: "Payment recorded",
  APPROVAL_GRANTED: "Manager approval granted",
  INVOICE_REPRINTED: "Bill reprinted (DUPLICATE)",
  INVOICE_CANCELLED: "Bill cancelled",
  CREDIT_NOTE_CREATED: "Credit note issued",
};

export function InvoiceDetailSheet({
  invoiceId,
  open,
  onOpenChange,
  canReprint,
  canVoid,
  onMutated,
}: InvoiceDetailSheetProps) {
  const [detail, setDetail] = useState<InvoiceDetail | null>(null);
  const [printers, setPrinters] = useState<PrinterRecord[]>([]);
  const [selectedPrinterId, setSelectedPrinterId] = useState<string>("");
  const [previewWidth, setPreviewWidth] = useState<80 | "A4">(80);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [isReprinting, setIsReprinting] = useState(false);

  // Cancel bill state
  const [activeDialog, setActiveDialog] = useState<"none" | "cancel" | "credit">("none");
  const [cancelReason, setCancelReason] = useState("");
  const [refundMethod, setRefundMethod] = useState<PaymentMethod>("CASH");
  const [approverUsername, setApproverUsername] = useState("");
  const [approverPin, setApproverPin] = useState("");
  const [isSubmittingVoid, setIsSubmittingVoid] = useState(false);

  // Partial credit note state
  const [creditReason, setCreditReason] = useState("");
  const [creditQuantities, setCreditQuantities] = useState<Record<string, number>>({});

  useEffect(() => {
    if (!open || !invoiceId) {
      return;
    }
    let cancelled = false;

    void (async () => {
      setIsLoading(true);
      setError(null);
      setActionNotice(null);
      setActionError(null);
      setActiveDialog("none");
      try {
        const res = await fetch(`/api/invoices/${invoiceId}`, { cache: "no-store" });
        if (!res.ok) {
          throw new Error(await readApiClientError(res, "Could not load invoice details."));
        }
        const data = (await res.json()) as InvoiceDetail;
        if (cancelled) return;
        setDetail(data);
        const primaryPayment = data.order.payments.find((p) => p.status === "COMPLETED");
        setRefundMethod(primaryPayment?.method ?? "CASH");

        const printersRes = await fetch(`/api/outlets/${data.outletId}/printers`, {
          cache: "no-store",
        });
        if (printersRes.ok && !cancelled) {
          const printerList = (await printersRes.json()) as PrinterRecord[];
          const receiptPrinters = printerList.filter(
            (p) => p.role === "RECEIPT" && !p.archivedAt
          );
          setPrinters(receiptPrinters);
          const defaultPrinter =
            receiptPrinters.find((p) => p.isDefault) ?? receiptPrinters[0];
          setSelectedPrinterId(defaultPrinter?.id ?? "");
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Could not load invoice details.");
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [open, invoiceId]);

  const reloadDetail = async (id: string) => {
    const res = await fetch(`/api/invoices/${id}`, { cache: "no-store" });
    if (res.ok) {
      const data = (await res.json()) as InvoiceDetail;
      setDetail(data);
    }
  };

  const remainingCreditableLines = useMemo(() => {
    if (!detail) return [];
    const creditedQty = new Map<string, number>();
    for (const cn of detail.creditNotes) {
      if (Array.isArray(cn.lines)) {
        for (const line of cn.lines) {
          creditedQty.set(
            line.orderItemId,
            (creditedQty.get(line.orderItemId) ?? 0) + line.qty
          );
        }
      }
    }
    return detail.order.items
      .filter((item) => item.status === "ACTIVE")
      .map((item) => {
        const alreadyCredited = creditedQty.get(item.id) ?? 0;
        const remaining = Math.max(0, item.qty - alreadyCredited);
        return { item, remaining };
      })
      .filter((entry) => entry.remaining > 0);
  }, [detail]);

  const receiptHtml = useMemo(() => {
    if (!detail) return "";
    return buildInvoiceReceiptHtml(detail, previewWidth, false);
  }, [detail, previewWidth]);

  const handleDownloadPdf = () => {
    if (!detail) return;
    const html = buildInvoiceReceiptHtml(detail, "A4", false);
    const win = window.open("", "_blank", "width=900,height=700");
    if (win) {
      win.document.open();
      win.document.write(html);
      win.document.close();
      win.focus();
      win.print();
      return;
    }
    const blob = new Blob([html], { type: "text/html;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${detail.invoiceNumber.replace(/[^a-zA-Z0-9_-]/g, "_")}.html`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleReprint = async () => {
    if (!detail) return;
    setIsReprinting(true);
    setActionError(null);
    setActionNotice(null);
    try {
      const res = await fetch(`/api/invoices/${detail.id}/print`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(selectedPrinterId ? { printerId: selectedPrinterId } : {}),
          reprint: true,
        }),
      });
      if (!res.ok) {
        throw new Error(await readApiClientError(res, "Could not reprint invoice."));
      }
      const result = (await res.json()) as
        | { mode: "BROWSER"; html: string }
        | { mode: "LAN" | "AGENT_USB"; jobId: string; status: string };

      if (result.mode === "BROWSER") {
        const duplicateHtml = buildInvoiceReceiptHtml(detail, 80, true);
        const win = window.open("", "_blank", "width=460,height=700");
        if (win) {
          win.document.open();
          win.document.write(duplicateHtml);
          win.document.close();
          win.focus();
          win.print();
        }
        setActionNotice("Duplicate receipt opened for browser printing.");
      } else {
        setActionNotice(`Duplicate reprint queued (Job ${result.jobId.slice(0, 8)}).`);
      }
      await reloadDetail(detail.id);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Could not reprint invoice.");
    } finally {
      setIsReprinting(false);
    }
  };

  const requestApprovalId = async (
    action: "CANCEL_BILL" | "REFUND"
  ): Promise<string> => {
    if (!detail) {
      throw new Error("Invoice not loaded.");
    }
    if (!approverUsername.trim() || !approverPin.trim()) {
      throw new Error("Manager username and PIN are required.");
    }
    const approvalRes = await fetch("/api/approvals", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        outletId: detail.outletId,
        action,
        orderId: detail.orderId,
        username: approverUsername.trim(),
        pin: approverPin.trim(),
      }),
    });
    if (!approvalRes.ok) {
      throw new Error(
        await readApiClientError(approvalRes, "Manager approval failed.")
      );
    }
    const approvalJson = (await approvalRes.json()) as { approvalId: string };
    return approvalJson.approvalId;
  };

  const handleCancelBill = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    if (!cancelReason.trim()) {
      setActionError("Please enter a cancellation reason.");
      return;
    }

    setIsSubmittingVoid(true);
    setActionError(null);
    setActionNotice(null);
    try {
      const approvalId = await requestApprovalId("CANCEL_BILL");
      const cancelRes = await fetch(`/api/invoices/${detail.id}/cancel`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reason: cancelReason.trim(),
          refundMethod,
          approvalId,
        }),
      });
      if (!cancelRes.ok) {
        throw new Error(
          await readApiClientError(cancelRes, "Could not cancel invoice.")
        );
      }
      const result = (await cancelRes.json()) as {
        creditNote: { number: string };
      };
      setActionNotice(
        `Invoice cancelled and credit note ${result.creditNote.number} issued.`
      );
      setActiveDialog("none");
      setCancelReason("");
      setApproverUsername("");
      setApproverPin("");
      await reloadDetail(detail.id);
      onMutated();
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Could not cancel invoice."
      );
    } finally {
      setIsSubmittingVoid(false);
    }
  };

  const handleCreatePartialCreditNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    const lines = remainingCreditableLines
      .map(({ item }) => ({
        orderItemId: item.id,
        qty: creditQuantities[item.id] ?? 0,
      }))
      .filter((line) => line.qty > 0);

    if (lines.length === 0) {
      setActionError("Select at least one line item quantity to credit.");
      return;
    }
    if (!creditReason.trim()) {
      setActionError("Please enter a reason for the credit note.");
      return;
    }

    setIsSubmittingVoid(true);
    setActionError(null);
    setActionNotice(null);
    try {
      const approvalId = await requestApprovalId("REFUND");
      const cnRes = await fetch(`/api/invoices/${detail.id}/credit-notes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          lines,
          reason: creditReason.trim(),
          refundMethod,
          approvalId,
        }),
      });
      if (!cnRes.ok) {
        throw new Error(
          await readApiClientError(cnRes, "Could not issue credit note.")
        );
      }
      const created = (await cnRes.json()) as { number: string };
      setActionNotice(`Credit note ${created.number} issued.`);
      setActiveDialog("none");
      setCreditReason("");
      setCreditQuantities({});
      setApproverUsername("");
      setApproverPin("");
      await reloadDetail(detail.id);
      onMutated();
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Could not issue credit note."
      );
    } finally {
      setIsSubmittingVoid(false);
    }
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="w-full overflow-y-auto sm:max-w-3xl"
      >
        <SheetHeader>
          <SheetTitle className="flex flex-wrap items-center gap-2">
            <span>{detail ? detail.invoiceNumber : "Invoice detail"}</span>
            {detail && (
              <>
                <Badge
                  variant={detail.status === "ISSUED" ? "default" : "destructive"}
                >
                  {detail.status}
                </Badge>
                <Badge variant="outline">
                  {detail.documentType === "TAX_INVOICE"
                    ? "Tax Invoice"
                    : "Bill of Supply"}
                </Badge>
              </>
            )}
          </SheetTitle>
          <SheetDescription>
            {detail
              ? `Order #${detail.order.orderNumber} · ${formatIstTimestamp(detail.issuedAt)}`
              : "Loading invoice details..."}
          </SheetDescription>
        </SheetHeader>

        <div className="mt-4 space-y-5 pb-6">
          {isLoading && (
            <p className="text-sm text-muted-foreground">Loading invoice...</p>
          )}
          {error && (
            <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
              {error}
            </div>
          )}
          {actionError && (
            <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
              {actionError}
            </div>
          )}
          {actionNotice && (
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm text-emerald-700 dark:text-emerald-300">
              {actionNotice}
            </div>
          )}

          {detail && !isLoading && (
            <>
              {/* Actions */}
              <div className="flex flex-wrap items-center gap-2 rounded-lg border p-3">
                {canReprint && (
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label="Choose printer"
                      value={selectedPrinterId}
                      onChange={(e) => setSelectedPrinterId(e.target.value)}
                      className="h-9 rounded-md border bg-background px-2.5 text-sm"
                    >
                      {printers.length === 0 ? (
                        <option value="">Default printer</option>
                      ) : (
                        printers.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} ({p.connection})
                          </option>
                        ))
                      )}
                    </select>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={isReprinting}
                      onClick={() => void handleReprint()}
                    >
                      <Printer className="mr-1.5 size-4" />
                      {isReprinting ? "Reprinting..." : "Reprint (DUPLICATE)"}
                    </Button>
                  </div>
                )}

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleDownloadPdf}
                >
                  <Download className="mr-1.5 size-4" />
                  Download PDF
                </Button>

                {canVoid && detail.status === "ISSUED" && (
                  <>
                    <Button
                      type="button"
                      variant="destructive"
                      size="sm"
                      onClick={() => {
                        setActionError(null);
                        setActiveDialog(
                          activeDialog === "cancel" ? "none" : "cancel"
                        );
                      }}
                    >
                      <Ban className="mr-1.5 size-4" />
                      Cancel bill
                    </Button>

                    {remainingCreditableLines.length > 0 && (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          setActionError(null);
                          setActiveDialog(
                            activeDialog === "credit" ? "none" : "credit"
                          );
                        }}
                      >
                        <FileMinus2 className="mr-1.5 size-4" />
                        Partial credit note
                      </Button>
                    )}
                  </>
                )}
              </div>

              {/* Cancel bill form */}
              {activeDialog === "cancel" && (
                <Card className="border-destructive/40">
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-base">
                      <ShieldCheck className="size-4 text-destructive" />
                      Cancel Bill &amp; Issue Credit Note
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <form onSubmit={handleCancelBill} className="space-y-3">
                      <div className="space-y-1.5">
                        <Label htmlFor="cancel-reason">Cancellation reason</Label>
                        <Input
                          id="cancel-reason"
                          value={cancelReason}
                          onChange={(e) => setCancelReason(e.target.value)}
                          placeholder="e.g., Customer returned order / duplicate bill"
                          required
                        />
                      </div>
                      <div className="grid gap-3 sm:grid-cols-3">
                        <div className="space-y-1.5">
                          <Label htmlFor="cancel-refund-method">Refund method</Label>
                          <select
                            id="cancel-refund-method"
                            value={refundMethod}
                            onChange={(e) =>
                              setRefundMethod(e.target.value as PaymentMethod)
                            }
                            className="h-9 w-full rounded-md border bg-background px-2.5 text-sm"
                          >
                            <option value="CASH">Cash</option>
                            <option value="UPI">UPI</option>
                            <option value="CARD">Card</option>
                            <option value="OTHER">Other</option>
                          </select>
                        </div>
                        <div className="space-y-1.5">
                          <Label htmlFor="cancel-approver-username">
                            Manager username
                          </Label>
                          <Input
                            id="cancel-approver-username"
                            value={approverUsername}
                            onChange={(e) => setApproverUsername(e.target.value)}
                            placeholder="manager"
                            required
                          />
                        </div>
                        <div className="space-y-1.5">
                          <Label htmlFor="cancel-approver-pin">Manager PIN</Label>
                          <Input
                            id="cancel-approver-pin"
                            type="password"
                            inputMode="numeric"
                            value={approverPin}
                            onChange={(e) => setApproverPin(e.target.value)}
                            placeholder="PIN"
                            required
                          />
                        </div>
                      </div>
                      <div className="flex justify-end gap-2">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => setActiveDialog("none")}
                        >
                          Close
                        </Button>
                        <Button
                          type="submit"
                          variant="destructive"
                          size="sm"
                          disabled={isSubmittingVoid}
                        >
                          {isSubmittingVoid
                            ? "Cancelling..."
                            : "Approve & cancel bill"}
                        </Button>
                      </div>
                    </form>
                  </CardContent>
                </Card>
              )}

              {/* Partial credit note form */}
              {activeDialog === "credit" && (
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-base">
                      <ShieldCheck className="size-4" />
                      Issue Partial Credit Note
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <form
                      onSubmit={handleCreatePartialCreditNote}
                      className="space-y-3"
                    >
                      <div className="space-y-2">
                        <Label>Select items &amp; quantities to credit</Label>
                        <div className="divide-y rounded-md border">
                          {remainingCreditableLines.map(({ item, remaining }) => (
                            <div
                              key={item.id}
                              className="flex items-center justify-between gap-3 px-3 py-2 text-sm"
                            >
                              <div>
                                <p className="font-medium">
                                  {item.itemName}
                                  {item.variantName ? ` (${item.variantName})` : ""}
                                </p>
                                <p className="text-xs text-muted-foreground">
                                  Remaining: {remaining} ·{" "}
                                  {formatPaise(item.unitPricePaise)} each
                                </p>
                              </div>
                              <Input
                                type="number"
                                min={0}
                                max={remaining}
                                aria-label={`Credit qty for ${item.itemName}`}
                                value={creditQuantities[item.id] ?? 0}
                                onChange={(e) => {
                                  const val = Math.max(
                                    0,
                                    Math.min(remaining, Number(e.target.value) || 0)
                                  );
                                  setCreditQuantities((prev) => ({
                                    ...prev,
                                    [item.id]: val,
                                  }));
                                }}
                                className="w-20 text-right"
                              />
                            </div>
                          ))}
                        </div>
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="credit-reason">Credit note reason</Label>
                        <Input
                          id="credit-reason"
                          value={creditReason}
                          onChange={(e) => setCreditReason(e.target.value)}
                          placeholder="e.g., 1 item damaged / returned"
                          required
                        />
                      </div>
                      <div className="grid gap-3 sm:grid-cols-3">
                        <div className="space-y-1.5">
                          <Label htmlFor="credit-refund-method">Refund method</Label>
                          <select
                            id="credit-refund-method"
                            value={refundMethod}
                            onChange={(e) =>
                              setRefundMethod(e.target.value as PaymentMethod)
                            }
                            className="h-9 w-full rounded-md border bg-background px-2.5 text-sm"
                          >
                            <option value="CASH">Cash</option>
                            <option value="UPI">UPI</option>
                            <option value="CARD">Card</option>
                            <option value="OTHER">Other</option>
                          </select>
                        </div>
                        <div className="space-y-1.5">
                          <Label htmlFor="credit-approver-username">
                            Manager username
                          </Label>
                          <Input
                            id="credit-approver-username"
                            value={approverUsername}
                            onChange={(e) => setApproverUsername(e.target.value)}
                            placeholder="manager"
                            required
                          />
                        </div>
                        <div className="space-y-1.5">
                          <Label htmlFor="credit-approver-pin">Manager PIN</Label>
                          <Input
                            id="credit-approver-pin"
                            type="password"
                            inputMode="numeric"
                            value={approverPin}
                            onChange={(e) => setApproverPin(e.target.value)}
                            placeholder="PIN"
                            required
                          />
                        </div>
                      </div>
                      <div className="flex justify-end gap-2">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => setActiveDialog("none")}
                        >
                          Close
                        </Button>
                        <Button
                          type="submit"
                          size="sm"
                          disabled={isSubmittingVoid}
                        >
                          {isSubmittingVoid
                            ? "Issuing..."
                            : "Approve & issue credit note"}
                        </Button>
                      </div>
                    </form>
                  </CardContent>
                </Card>
              )}

              {/* Bill as Printed */}
              <Card>
                <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                  <CardTitle className="text-base">Bill as printed</CardTitle>
                  <div className="flex items-center gap-1">
                    <Button
                      type="button"
                      size="xs"
                      variant={previewWidth === 80 ? "default" : "outline"}
                      onClick={() => setPreviewWidth(80)}
                    >
                      80mm
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant={previewWidth === "A4" ? "default" : "outline"}
                      onClick={() => setPreviewWidth("A4")}
                    >
                      A4
                    </Button>
                  </div>
                </CardHeader>
                <CardContent>
                  <iframe
                    title="Bill receipt preview"
                    srcDoc={receiptHtml}
                    className="h-96 w-full rounded-md border bg-white"
                  />
                </CardContent>
              </Card>

              {/* Payments */}
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-base">Payments</CardTitle>
                </CardHeader>
                <CardContent>
                  {detail.order.payments.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      No payments recorded yet.
                    </p>
                  ) : (
                    <div className="divide-y text-sm">
                      {detail.order.payments.map((p) => (
                        <div
                          key={p.id}
                          className="flex flex-wrap items-center justify-between gap-2 py-2"
                        >
                          <div className="flex items-center gap-2">
                            <Badge variant="outline">{p.method}</Badge>
                            <Badge
                              variant={
                                p.status === "COMPLETED" ? "secondary" : "destructive"
                              }
                            >
                              {p.status}
                            </Badge>
                            {p.reference && (
                              <span className="text-xs text-muted-foreground">
                                Ref: {p.reference}
                              </span>
                            )}
                          </div>
                          <div className="text-right font-medium tabular-nums">
                            <span>{formatPaise(p.amountPaise)}</span>
                            {p.tenderedPaise != null && p.changePaise != null && (
                              <p className="text-xs font-normal text-muted-foreground">
                                Tendered {formatPaise(p.tenderedPaise)} · Change{" "}
                                {formatPaise(p.changePaise)}
                              </p>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>

              {/* Credit Notes */}
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-base">Credit notes</CardTitle>
                </CardHeader>
                <CardContent>
                  {detail.creditNotes.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      No credit notes issued for this invoice.
                    </p>
                  ) : (
                    <div className="space-y-3">
                      {detail.creditNotes.map((cn) => {
                        const amounts = extractInvoiceAmounts(cn.totals);
                        return (
                          <div
                            key={cn.id}
                            className="rounded-md border p-3 text-sm"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="font-semibold">{cn.number}</div>
                              <div className="font-semibold tabular-nums text-destructive">
                                -{formatPaise(amounts.netPaise)}
                              </div>
                            </div>
                            <p className="mt-1 text-xs text-muted-foreground">
                              {formatIstTimestamp(cn.createdAt)} · Refund via{" "}
                              {cn.refundMethod}
                            </p>
                            <p className="mt-1 text-xs">Reason: {cn.reason}</p>
                            {Array.isArray(cn.lines) && cn.lines.length > 0 && (
                              <ul className="mt-2 list-disc pl-5 text-xs text-muted-foreground">
                                {cn.lines.map((line, idx) => (
                                  <li key={`${cn.id}-${idx}`}>
                                    {line.qty} × {line.itemName}
                                    {line.variantName ? ` (${line.variantName})` : ""}
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </CardContent>
              </Card>

              {/* Audit Trail */}
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-base">Audit trail</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3 text-sm">
                  {detail.approvals.length > 0 && (
                    <div className="space-y-1.5">
                      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                        Manager approvals
                      </p>
                      {detail.approvals.map((a) => (
                        <div
                          key={a.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/50 px-3 py-2 text-xs"
                        >
                          <span>
                            <strong>{a.action}</strong> approved by{" "}
                            <strong>{a.approver.name}</strong> (requested by{" "}
                            {a.requester.name})
                          </span>
                          <span className="text-muted-foreground">
                            {formatIstTimestamp(a.createdAt)}
                          </span>
                        </div>
                      ))}
                      <Separator />
                    </div>
                  )}

                  {detail.auditTrail.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      No audit events recorded.
                    </p>
                  ) : (
                    <div className="divide-y">
                      {detail.auditTrail.map((entry) => (
                        <div
                          key={entry.id}
                          className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs"
                        >
                          <div>
                            <span className="font-medium">
                              {AUDIT_ACTION_LABELS[entry.action] ?? entry.action}
                            </span>
                            {entry.user && (
                              <span className="text-muted-foreground">
                                {" "}
                                · by {entry.user.name}
                              </span>
                            )}
                          </div>
                          <span className="text-muted-foreground">
                            {formatIstTimestamp(entry.createdAt)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
