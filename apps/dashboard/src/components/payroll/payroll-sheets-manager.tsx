"use client";

import { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  Download,
  FileDown,
  Lock,
  RefreshCw,
  RotateCcw,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { OutletSummary } from "@/lib/types";

interface SalaryLineRow {
  id: string;
  userId: string;
  payableHalfDays: number;
  grossPaise: number;
  overtimePaise: number;
  bonusPaise: number;
  advanceRecoveryPaise: number;
  otherDeductionPaise: number;
  deductionNote: string | null;
  netPaise: number;
  paidAt: string | null;
  paymentMode: string | null;
  paymentRef: string | null;
  user: {
    id: string;
    name: string;
    username: string;
    role: { name: string };
  };
}

interface SalarySheetDetail {
  id: string;
  month: string;
  outletId: string | null;
  status: "DRAFT" | "FINALIZED" | "PAID";
  finalizedAt: string | null;
  outlet: { id: string; name: string; code: string } | null;
  lines: SalaryLineRow[];
}

interface SalarySheetListItem {
  id: string;
  month: string;
  outletId: string | null;
  status: "DRAFT" | "FINALIZED" | "PAID";
  outlet: { id: string; name: string; code: string } | null;
  _count: { lines: number };
}

interface LineDraftEdit {
  bonusRupees: string;
  deductionRupees: string;
  deductionNote: string;
}

function currentIstMonth(): string {
  return new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 7);
}

function formatRupees(paise: number): string {
  return `₹${(paise / 100).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function rupeesToPaise(input: string): number {
  const cleaned = input.trim();
  if (!cleaned) return 0;
  const parsed = Number(cleaned);
  if (!Number.isFinite(parsed) || parsed < 0) return 0;
  return Math.round(parsed * 100);
}

const SELECT_CLS =
  "flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";

export function PayrollSheetsManager({ outlets }: { outlets: OutletSummary[] }) {
  const [month, setMonth] = useState(currentIstMonth);
  const [outletId, setOutletId] = useState<string>(outlets[0]?.id ?? "ALL");
  const [sheets, setSheets] = useState<SalarySheetListItem[]>([]);
  const [activeSheet, setActiveSheet] = useState<SalarySheetDetail | null>(null);
  const [lineEdits, setLineEdits] = useState<Record<string, LineDraftEdit>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [finalizeOpen, setFinalizeOpen] = useState(false);
  const [reopenOpen, setReopenOpen] = useState(false);
  const [reopenReason, setReopenReason] = useState("");
  const [payDialogLineId, setPayDialogLineId] = useState<string | "ALL" | null>(null);
  const [payMode, setPayMode] = useState("BANK_TRANSFER");
  const [payRef, setPayRef] = useState("");

  const syncEditsFromSheet = (sheet: SalarySheetDetail | null) => {
    if (!sheet) {
      setLineEdits({});
      return;
    }
    const next: Record<string, LineDraftEdit> = {};
    for (const line of sheet.lines) {
      next[line.id] = {
        bonusRupees: (line.bonusPaise / 100).toString(),
        deductionRupees: (line.otherDeductionPaise / 100).toString(),
        deductionNote: line.deductionNote ?? "",
      };
    }
    setLineEdits(next);
  };

  const loadSheets = useCallback(async (selectId?: string, showSpinner = true) => {
    if (showSpinner) setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/payroll/sheets", { cache: "no-store" });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { message?: string };
        setError(err.message ?? "Failed to load salary sheets");
        return;
      }
      const list = (await res.json()) as SalarySheetListItem[];
      setSheets(Array.isArray(list) ? list : []);

      const targetId = selectId ?? list[0]?.id;
      if (targetId) {
        const detailRes = await fetch(`/api/payroll/sheets/${targetId}`, {
          cache: "no-store",
        });
        if (detailRes.ok) {
          const detail = (await detailRes.json()) as SalarySheetDetail;
          setActiveSheet(detail);
          syncEditsFromSheet(detail);
        }
      } else {
        setActiveSheet(null);
        setLineEdits({});
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadSheets(undefined, false);
    }, 0);
    return () => clearTimeout(timer);
  }, [loadSheets]);

  const handleSelectSheet = async (id: string) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/payroll/sheets/${id}`, { cache: "no-store" });
      if (res.ok) {
        const detail = (await res.json()) as SalarySheetDetail;
        setActiveSheet(detail);
        syncEditsFromSheet(detail);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleGenerateDraft = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/payroll/sheets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          month,
          outletId: outletId === "ALL" ? null : outletId,
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { message?: string };
        setError(err.message ?? "Failed to generate salary sheet");
        return;
      }
      const created = (await res.json()) as SalarySheetDetail;
      setNotice("Draft salary sheet generated.");
      await loadSheets(created.id);
    } finally {
      setBusy(false);
    }
  };

  const handleSaveLine = async (lineId: string) => {
    if (!activeSheet) return;
    const edit = lineEdits[lineId];
    if (!edit) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(
        `/api/payroll/sheets/${activeSheet.id}/lines/${lineId}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            bonusPaise: rupeesToPaise(edit.bonusRupees),
            otherDeductionPaise: rupeesToPaise(edit.deductionRupees),
            deductionNote: edit.deductionNote.trim() || null,
          }),
        },
      );
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { message?: string };
        setError(err.message ?? "Failed to update line");
        return;
      }
      setNotice("Line updated.");
      await handleSelectSheet(activeSheet.id);
    } finally {
      setBusy(false);
    }
  };

  const handleRecalculate = async () => {
    if (!activeSheet) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(
        `/api/payroll/sheets/${activeSheet.id}/recalculate`,
        { method: "POST" },
      );
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { message?: string };
        setError(err.message ?? "Failed to recalculate");
        return;
      }
      const updated = (await res.json()) as SalarySheetDetail;
      setActiveSheet(updated);
      syncEditsFromSheet(updated);
      setNotice("Salary sheet recalculated.");
    } finally {
      setBusy(false);
    }
  };

  const handleFinalize = async () => {
    if (!activeSheet) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(
        `/api/payroll/sheets/${activeSheet.id}/finalize`,
        { method: "POST" },
      );
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { message?: string };
        setError(err.message ?? "Failed to finalize sheet");
        return;
      }
      setNotice("Salary sheet finalized.");
      setFinalizeOpen(false);
      await loadSheets(activeSheet.id);
    } finally {
      setBusy(false);
    }
  };

  const handleReopen = async () => {
    if (!activeSheet || !reopenReason.trim()) {
      setError("Please enter a reason to reopen.");
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/payroll/sheets/${activeSheet.id}/reopen`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: reopenReason.trim() }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { message?: string };
        setError(err.message ?? "Failed to reopen sheet");
        return;
      }
      setNotice("Salary sheet reopened.");
      setReopenOpen(false);
      setReopenReason("");
      await loadSheets(activeSheet.id);
    } finally {
      setBusy(false);
    }
  };

  const handleMarkPaid = async () => {
    if (!activeSheet || !payDialogLineId) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const targetLines =
        payDialogLineId === "ALL"
          ? activeSheet.lines.filter((l) => !l.paidAt)
          : activeSheet.lines.filter((l) => l.id === payDialogLineId);

      for (const line of targetLines) {
        const res = await fetch(
          `/api/payroll/sheets/${activeSheet.id}/lines/${line.id}/mark-paid`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              mode: payMode,
              ref: payRef.trim() || undefined,
            }),
          },
        );
        if (!res.ok) {
          const err = (await res.json().catch(() => ({}))) as { message?: string };
          setError(err.message ?? "Failed to mark line paid");
          return;
        }
      }
      setNotice("Payment recorded.");
      setPayDialogLineId(null);
      setPayRef("");
      await loadSheets(activeSheet.id);
    } finally {
      setBusy(false);
    }
  };

  const isDraft = activeSheet?.status === "DRAFT";
  const hasUnpaidLines =
    activeSheet?.lines.some((l) => !l.paidAt) ?? false;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Salary Sheets</h1>
          <p className="text-sm text-muted-foreground">
            Generate monthly payroll drafts, review deductions, finalize, and download payslips.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Input
            aria-label="Payroll month"
            type="month"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            className="w-40"
          />
          <select
            aria-label="Payroll outlet"
            className="h-9 w-44 rounded-md border border-input bg-background px-3 text-sm"
            value={outletId}
            onChange={(e) => setOutletId(e.target.value)}
          >
            <option value="ALL">All Outlets</option>
            {outlets.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
          <Button onClick={() => void handleGenerateDraft()} disabled={busy}>
            Generate Draft
          </Button>
        </div>
      </div>

      <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-sm font-medium text-amber-900 dark:text-amber-200">
        Statutory deductions not included. (PF, ESI, TDS, and professional tax are not calculated in this version.)
      </div>

      {error && (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 px-4 py-2.5 text-sm text-destructive">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-4 py-2.5 text-sm text-emerald-700">
          {notice}
        </div>
      )}

      {sheets.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium text-muted-foreground">Sheets:</span>
          {sheets.map((s) => (
            <Button
              key={s.id}
              size="sm"
              variant={activeSheet?.id === s.id ? "default" : "outline"}
              onClick={() => void handleSelectSheet(s.id)}
            >
              {s.month} · {s.outlet?.name ?? "All Outlets"} ({s.status})
            </Button>
          ))}
        </div>
      )}

      {loading ? (
        <Card>
          <CardContent className="py-8 text-center text-sm text-muted-foreground">
            Loading salary sheets...
          </CardContent>
        </Card>
      ) : !activeSheet ? (
        <Card>
          <CardContent className="py-8 text-center text-sm text-muted-foreground">
            No salary sheets yet. Pick a month and outlet above and click Generate Draft.
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <CardTitle className="text-base">
                {activeSheet.month} — {activeSheet.outlet?.name ?? "All Outlets"}
              </CardTitle>
              <Badge
                variant={
                  activeSheet.status === "PAID"
                    ? "default"
                    : activeSheet.status === "FINALIZED"
                      ? "secondary"
                      : "outline"
                }
                data-testid="sheet-status-badge"
              >
                {activeSheet.status}
              </Badge>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {isDraft && (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void handleRecalculate()}
                    disabled={busy}
                  >
                    <RefreshCw className="mr-1.5 size-3.5" />
                    Recalculate
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => setFinalizeOpen(true)}
                    disabled={busy}
                  >
                    <Lock className="mr-1.5 size-3.5" />
                    Finalize
                  </Button>
                </>
              )}
              {activeSheet.status === "FINALIZED" && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setReopenOpen(true)}
                  disabled={busy}
                >
                  <RotateCcw className="mr-1.5 size-3.5" />
                  Reopen
                </Button>
              )}
              {activeSheet.status !== "DRAFT" && hasUnpaidLines && (
                <Button
                  size="sm"
                  onClick={() => setPayDialogLineId("ALL")}
                  disabled={busy}
                >
                  <CheckCircle2 className="mr-1.5 size-3.5" />
                  Mark All Paid
                </Button>
              )}
              <a
                className={buttonVariants({ size: "sm", variant: "outline" })}
                href={`/api/payroll/sheets/${activeSheet.id}/export?format=xlsx`}
                download
              >
                <Download className="mr-1.5 size-3.5" />
                Excel
              </a>
              <a
                className={buttonVariants({ size: "sm", variant: "outline" })}
                href={`/api/payroll/sheets/${activeSheet.id}/export?format=pdf`}
                download
              >
                <FileDown className="mr-1.5 size-3.5" />
                PDF
              </a>
            </div>
          </CardHeader>

          <CardContent className="overflow-x-auto">
            {activeSheet.lines.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                No staff with active salary structures found for this month.
              </p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Staff</TableHead>
                    <TableHead>Payable Days</TableHead>
                    <TableHead>Gross</TableHead>
                    <TableHead>Overtime</TableHead>
                    <TableHead>Bonus (₹)</TableHead>
                    <TableHead>Advance Recovery</TableHead>
                    <TableHead>Deductions (₹)</TableHead>
                    <TableHead>Note</TableHead>
                    <TableHead>Net Pay</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {activeSheet.lines.map((line) => {
                    const edit = lineEdits[line.id] ?? {
                      bonusRupees: (line.bonusPaise / 100).toString(),
                      deductionRupees: (line.otherDeductionPaise / 100).toString(),
                      deductionNote: line.deductionNote ?? "",
                    };
                    return (
                      <TableRow key={line.id} data-testid={`salary-line-${line.id}`}>
                        <TableCell>
                          <div className="font-medium">{line.user.name}</div>
                          <div className="text-xs text-muted-foreground">
                            {line.user.role.name}
                          </div>
                        </TableCell>
                        <TableCell>
                          {(line.payableHalfDays / 2).toFixed(1)}
                        </TableCell>
                        <TableCell>{formatRupees(line.grossPaise)}</TableCell>
                        <TableCell>{formatRupees(line.overtimePaise)}</TableCell>
                        <TableCell>
                          {isDraft ? (
                            <Input
                              aria-label={`Bonus for ${line.user.name}`}
                              type="number"
                              step="0.01"
                              min="0"
                              className="h-8 w-24"
                              value={edit.bonusRupees}
                              onChange={(e) =>
                                setLineEdits((prev) => ({
                                  ...prev,
                                  [line.id]: { ...edit, bonusRupees: e.target.value },
                                }))
                              }
                            />
                          ) : (
                            formatRupees(line.bonusPaise)
                          )}
                        </TableCell>
                        <TableCell>
                          {formatRupees(line.advanceRecoveryPaise)}
                        </TableCell>
                        <TableCell>
                          {isDraft ? (
                            <Input
                              aria-label={`Deductions for ${line.user.name}`}
                              type="number"
                              step="0.01"
                              min="0"
                              className="h-8 w-24"
                              value={edit.deductionRupees}
                              onChange={(e) =>
                                setLineEdits((prev) => ({
                                  ...prev,
                                  [line.id]: {
                                    ...edit,
                                    deductionRupees: e.target.value,
                                  },
                                }))
                              }
                            />
                          ) : (
                            formatRupees(line.otherDeductionPaise)
                          )}
                        </TableCell>
                        <TableCell>
                          {isDraft ? (
                            <Input
                              aria-label={`Deduction note for ${line.user.name}`}
                              placeholder="Note"
                              className="h-8 w-32"
                              value={edit.deductionNote}
                              onChange={(e) =>
                                setLineEdits((prev) => ({
                                  ...prev,
                                  [line.id]: {
                                    ...edit,
                                    deductionNote: e.target.value,
                                  },
                                }))
                              }
                            />
                          ) : (
                            <span className="text-muted-foreground">
                              {line.deductionNote ?? "—"}
                            </span>
                          )}
                        </TableCell>
                        <TableCell className="font-semibold">
                          {formatRupees(line.netPaise)}
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            {isDraft && (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => void handleSaveLine(line.id)}
                                disabled={busy}
                              >
                                Save
                              </Button>
                            )}
                            {!isDraft && !line.paidAt && (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => setPayDialogLineId(line.id)}
                                disabled={busy}
                              >
                                Mark Paid
                              </Button>
                            )}
                            {line.paidAt && (
                              <Badge variant="secondary">
                                Paid ({line.paymentMode})
                              </Badge>
                            )}
                            <a
                              className={buttonVariants({ size: "sm", variant: "ghost" })}
                              href={`/api/payroll/sheets/${activeSheet.id}/lines/${line.id}/payslip`}
                              download={`payslip-${activeSheet.month}-${line.user.username}.pdf`}
                            >
                              Payslip PDF
                            </a>
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      )}

      <Dialog open={finalizeOpen} onOpenChange={setFinalizeOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Finalize Salary Sheet?</DialogTitle>
            <DialogDescription>
              Finalizing locks this salary sheet and records all advance recoveries. Only the Owner can reopen it later.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setFinalizeOpen(false)}>
              Cancel
            </Button>
            <Button onClick={() => void handleFinalize()} disabled={busy}>
              Confirm Finalize
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={reopenOpen} onOpenChange={setReopenOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reopen Salary Sheet</DialogTitle>
            <DialogDescription>
              Reopening returns the sheet to DRAFT and reverses recorded advance recoveries for this month. This action is audit-logged.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="reopen-reason">Reason</Label>
            <Input
              id="reopen-reason"
              placeholder="Correction needed..."
              value={reopenReason}
              onChange={(e) => setReopenReason(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setReopenOpen(false)}>
              Cancel
            </Button>
            <Button onClick={() => void handleReopen()} disabled={busy}>
              Confirm Reopen
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={payDialogLineId !== null}
        onOpenChange={(open) => {
          if (!open) setPayDialogLineId(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {payDialogLineId === "ALL" ? "Mark All Lines Paid" : "Mark Salary Paid"}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="pay-mode">Payment Mode</Label>
              <select
                id="pay-mode"
                className={SELECT_CLS}
                value={payMode}
                onChange={(e) => setPayMode(e.target.value)}
              >
                <option value="BANK_TRANSFER">Bank Transfer</option>
                <option value="UPI">UPI</option>
                <option value="CASH">Cash</option>
                <option value="CHEQUE">Cheque</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pay-ref">Reference (optional)</Label>
              <Input
                id="pay-ref"
                placeholder="UTR / transaction ref"
                value={payRef}
                onChange={(e) => setPayRef(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPayDialogLineId(null)}>
              Cancel
            </Button>
            <Button onClick={() => void handleMarkPaid()} disabled={busy}>
              Confirm Paid
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
